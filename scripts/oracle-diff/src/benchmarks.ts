import { beastCompanionBenchmark } from './poe2/round2Benchmarks.js';
import { POE1_P95_SPELL_BENCHMARKS } from './poe1P95SpellBenchmarks.js';
import { POE2_P95_WARRIOR_BENCHMARKS } from './poe2P95WarriorBenchmarks.js';
import { POE1_P95_MELEE_BENCHMARKS } from './poe1P95MeleeBenchmarks.js';
import type { GameId } from '@webpob/core';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En } from '../../../packages/i18n/src/normalizer.js';
import { POE2_EXPANSION_BENCHMARKS } from './poe2ExpansionBenchmarks.js';
import { POE2_TAIL_BENCHMARKS } from './poe2TailBenchmarks.js';
import { POE2_P95_OTHER_BENCHMARKS } from './poe2P95OtherBenchmarks.js';
import { WAVE2_EXPANSION_BENCHMARKS } from './wave2ExpansionBenchmarks.js';
import { V032_ORACLE_BENCHMARKS } from './v032OracleBenchmarks.js';
import { POE1_TAIL_BENCHMARKS } from './poe1TailBenchmarks.js';
import { acidicConcoctionBenchmarks } from './poe2/acidicConcoctionBenchmarks.js';
import { toxicQuiverBenchmarks } from './poe2/toxicQuiverBenchmarks.js';
import { v1ParityBenchmarks } from './poe2/v1ParityBenchmarks.js';
import { LOCALIZED_ORACLE_BENCHMARKS } from './localizedBenchmarks.js';
import { POE1_ROUND4_BENCHMARKS } from './poe1Round4Benchmarks.js';
import { POE2_ROUND4_BENCHMARKS } from './poe2/round4Benchmarks.js';

// PoB2 f32fc1ec models campaign rewards as disconnected quest passives.
// Include them explicitly to match the WebPoB default character.
import { campaignNodes, migrateBenchmarkXml } from './poe2/legacyMigration.js';

// Replay with f32fc1ec and read build.calcsTab.mainOutput after OnFrame.
// Gas clouds (including Acidic Concoction) use TotalPoisonDPS or PoisonDPS,
// as in CalcOffence.lua. The generic runner reads only TotalPoisonDPS.
// Also capture AftershockEffect, AreaOfEffectRadius, PlagueBearerStored,
// PlagueBearerStorage, CompanionAllyDamageMitigation and TotalCompanionLife
// from the corresponding skills to test values outside the generic DPS gate.
function poe2MechanismBenchmarks(): OracleBenchmarkCase[] {
  const skill = (gems: string, index = 1, full = true) =>
    `<Skill enabled="true" set1="true" set2="true" includeInFullDPS="${full}" mainActiveSkill="${index}" mainActiveSkillCalcs="${index}">${gems}</Skill>`;
  const earthquake = (part: number) => skill(`<Gem gemId="Metadata/Items/Gems/SkillGemEarthquake" skillId="EarthquakePlayer" nameSpec="Earthquake" enabled="true" level="20" quality="0">
    <StatSetIndex grantedEffect="EarthquakePlayer" index="${part}"/></Gem>`);
  const gas = skill(`<Gem gemId="Metadata/Items/Gem/SkillGemGasArrow" skillId="GasArrowPlayer" nameSpec="Gas Arrow" enabled="true" level="20" quality="0">
    <StatSetIndex grantedEffect="GasArrowPlayer" index="2"/></Gem>`);
  const spark = '<Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" enabled="true" level="20" quality="0"/>';
  const bat = 'Metadata/Monsters/ChaosGodTriHeadBat/ChaosGodTri-headBat_';
  const turtle = 'Metadata/Monsters/KaruiSpiritTortoise/SpiritTortoise_';
  const companion = (id: string, loyalty: boolean) => skill(`
    <Gem gemId="Metadata/Items/Gems/SkillGemSummonBeast" skillId="SummonBeastPlayer" nameSpec="Companion: {0}" enabled="true" level="20" quality="0" skillMinion="${id}"/>
    <Gem gemId="Metadata/Items/Gem/SupportGemLoyalty" skillId="SupportLoyaltyPlayer" nameSpec="Loyalty" enabled="${loyalty}" level="1" quality="0"/>`, 1, false);
  function benchmark(id: string, title: string, skills: string, config = '', weapon = '', slot = 1, beasts = '', mainGroup = 1): OracleBenchmarkCase {
    return {
      id: 'poe2_v1_' + id, title: 'PoE 2 1.0 — ' + title, game: 'poe2',
      xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="${mainGroup}" activeWeaponSet="1">${beasts}</Build>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">${skills}</SkillSet></Skills>
  <Items activeItemSet="1">${weapon ? `<Item id="1">
Rarity: NORMAL
${weapon}
  </Item><ItemSet id="1"><Slot name="Weapon ${slot}" itemId="1" active="true"/></ItemSet>` : '<ItemSet id="1"/>'}</Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyArmour" number="0"/><Input name="enemyEvasion" number="0"/><Input name="enemyChaosResist" number="0"/>
    ${config}
  </ConfigSet></Config>
</PathOfBuilding2>`,
    };
  }

  const legacyGiantsBlood = POE2_EXPANSION_BENCHMARKS.find(b => b.id === 'poe2_keystone_giants_blood_2h_shield')!;
  const mace = '<Gem gemId="Metadata/Items/Gem/SkillGemPlayerDefault1HMace" skillId="Melee1HMacePlayer" nameSpec="Mace Strike" enabled="true" level="20" quality="0"/>';
  const stoicism = ['', 'I', 'II'].flatMap(tier => (tier ? [0, 1, 10, 15, 20, 21] : [21]).map(seconds => {
    const suffix = tier === 'II' ? 'Two' : '';
    const support = tier ? `<Gem gemId="Metadata/Items/Gem/SupportGemStoicism${suffix}" skillId="SupportStoicismPlayer${suffix}" nameSpec="Stoicism ${tier}" enabled="true" level="1" quality="0"/>` : '';
    return benchmark(`stoicism_${tier.toLowerCase() || 'unlinked'}_${seconds}`,
      `Mace Strike with ${tier ? 'Stoicism ' + tier : 'no support'} at ${seconds}s`,
      skill(mace + support), `<Input name="stoicismSeconds" number="${seconds}"/>`, 'Bandit Mace');
  }));
  return [
    ...stoicism,
    benchmark('matrix_swarm', 'Ravenous Swarm minion poisons on hit', skill(
      '<Gem gemId="Metadata/Items/Gem/SkillGemRavenousSwarm" skillId="RavenousSwarmPlayer" nameSpec="Ravenous Swarm" enabled="true" level="20" quality="0"/>', 1, false)),
    benchmark('matrix_payload', 'Explosive Grenade with Payload cooldown reduction', skill(`
      <Gem gemId="Metadata/Items/Gem/SkillGemExplosiveGrenade" skillId="ExplosiveGrenadePlayer" nameSpec="Explosive Grenade" enabled="true" level="20" quality="0"/>
      <Gem gemId="Metadata/Items/Gem/SupportGemPayload" skillId="SupportPayloadPlayer" nameSpec="Payload" enabled="true" level="1" quality="0"/>`),
      '', 'Esoteric Crossbow'),
    benchmark('matrix_artillery_placement', 'Artillery Ballista placement before Ballista Bolt', skill(
      '<Gem gemId="Metadata/Items/Gems/SkillGemRipwireBallista" skillId="ArtilleryBallistaPlayer" nameSpec="Artillery Ballista" enabled="true" level="20" quality="0"/>', 1, false),
      '', 'Esoteric Crossbow'),
    benchmark('matrix_forge_placement', 'Forge of the Molten One before a flare', skill(
      '<Gem gemId="Metadata/Items/Gem/SkillGemAscendancyRedbladeForge" skillId="RedbladeForgePlayer" nameSpec="Forge of the Molten One" enabled="true" level="20" quality="0"/>', 1, false),
      '', 'Giant Maul'),
    benchmark('matrix_shrapnel_trap', 'Shrapnel Trap explosion at weapon speed', skill(
      '<Gem gemId="Metadata/Items/Gems/SkillGemShrapnelTrap" skillId="ShrapnelTrapPlayer" nameSpec="Shrapnel Trap" enabled="true" level="20" quality="0"/>'),
      '', 'Refined Trap'),
    benchmark('matrix_hailstorm', 'Apocalypse granted Hailstorm without a trigger source',
      skill('<Gem skillId="ApocalypseColdPlayer" nameSpec="Hailstorm" level="20" quality="0" enabled="true"/>')),
    benchmark('matrix_cast_on_critical', 'Cast on Critical with Spark and Mace Strike',
        skill(spark, 1, false) + skill(`
          <Gem gemId="Metadata/Items/Gems/SkillGemCastOnCritical" skillId="MetaCastOnCritPlayer" nameSpec="Cast on Critical" enabled="true" level="20" quality="0"/>
          <Gem gemId="Metadata/Items/Gem/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" enabled="true" level="20" quality="0"/>`, 2) +
        skill('<Gem gemId="Metadata/Items/Gem/SkillGemPlayerDefault2HMace" skillId="Melee2HMacePlayer" nameSpec="Mace Strike" enabled="true" level="20" quality="0"/>', 1, false),
        '', 'Giant Maul', 1, '', 2),
    {
      ...legacyGiantsBlood, id: 'poe2_v1_keystone_giants_blood_2h_shield',
      title: "PoE 2 1.0 — Giant's Blood with two-handed mace and shield",
      // 26725 is a jewel socket on 1.0. The connected attribute node is 16845.
      xml: legacyGiantsBlood.xml.replace('treeVersion="0_5"', 'treeVersion="1_0"')
        .replace('57703,26725,63114', '57703,16845,63114').replace('3446,32349"', `3446,32349,${campaignNodes}"`),
    },
    benchmark('spark_mana_tempest', 'Spark with Mana Tempest', skill(spark) + skill(
      '<Gem gemId="Metadata/Items/Gems/SkillGemManaTempest" skillId="ManaTempestPlayer" nameSpec="Mana Tempest" enabled="true" level="20" quality="0"/>', 1, false)),
    benchmark('explosive_shot_fresh_clip', 'Explosive Shot with Fresh Clip and an additional bolt', skill(`
      <Gem gemId="Metadata/Items/Gem/SkillGemExplosiveShot" skillId="ExplosiveShotAmmoPlayer" nameSpec="Explosive Shot" enabled="true" level="20" quality="0"/>
      <Gem gemId="Metadata/Items/Gem/SupportGemFreshClip" skillId="SupportFreshClipPlayer" nameSpec="Fresh Clip" enabled="true" level="1" quality="0"/>`),
      '<Input name="customMods" string="Your Hits cannot be Evaded"/>', 'Siege Crossbow\nLoads an additional bolt'),
    benchmark('round2_culmination_combo', 'Ice Strike with Culmination II and 6 Combo', skill(`
      <Gem gemId="Metadata/Items/Gems/SkillGemIceStrike" skillId="IceStrikePlayer" nameSpec="Ice Strike" enabled="true" level="20" quality="0"/>
      <Gem gemId="Metadata/Items/Gem/SupportGemCulminationTwo" skillId="SupportCulminationPlayerTwo" nameSpec="Culmination II" enabled="true" level="1" quality="0"/>`),
      '<Input name="multiplierCombo" number="6"/>', 'Sinister Quarterstaff'),
    benchmark('earthquake_surpassing_aftershock', 'Earthquake with 125% surpassing Aftershock chance', earthquake(2),
      `<Input name="customMods" string="300% increased Attack Speed
125% Surpassing chance for Slam Skills you use yourself to cause an Aftershock"/>`, 'Marauding Mace'),
    benchmark('imminent_doom_expiration', 'Imminent Doom triggered by Temporal Chains expiry', skill(`
    <Gem gemId="Metadata/Items/Gems/SkillGemTemporalChains" skillId="TemporalChainsPlayer" nameSpec="Temporal Chains" enabled="true" level="20" quality="0"/>
    <Gem gemId="Metadata/Items/Gems/SupportGemImpendingDoomTwo" skillId="SupportImpendingDoomTwoPlayer" nameSpec="Imminent Doom" enabled="true" level="1" quality="0"/>`, 2),
      '<Input name="doomBlastSource" string="expiration"/>'),
    benchmark('desert_buckler_parry', 'Parry with 100 additional local Evasion on a Desert Buckler',
      skill('<Gem gemId="Metadata/Items/Gem/SkillGemParry" skillId="ParryPlayer" nameSpec="Parry" enabled="true" level="20" quality="0"/>'),
      '', 'Desert Buckler\n+100 to Evasion Rating', 2),
    benchmark('gas_and_ordinary_poison', 'Gas Arrow with two Poisonburst Arrow instances', gas + skill(`
    <Gem gemId="Metadata/Items/Gem/SkillGemPoisonBurstArrow" skillId="PoisonBurstArrowPlayer" nameSpec="Poisonburst Arrow" enabled="true" level="20" quality="0" count="2">
      <StatSetIndex grantedEffect="PoisonBurstArrowPlayer" index="2"/></Gem>`), '', 'Warmonger Bow'),
    benchmark('plague_bearer_nova', 'Plague Bearer nova charged by Gas Arrow',
      skill('<Gem gemId="Metadata/Items/Gems/SkillGemPlagueBearer" skillId="PlagueBearerPlayer" nameSpec="Plague Bearer" enabled="true" level="20" quality="20"/>', 2) + gas,
      '', 'Warmonger Bow'),
    benchmark('plague_bearer_multi_effect_supports', 'Plague Bearer linked with Astral Projection, Bursting Plague, Execute II, Chaos Mastery, Vitality I and Cannibalism I',
      skill(`<Gem gemId="Metadata/Items/Gems/SkillGemPlagueBearer" skillId="PlagueBearerPlayer" nameSpec="Plague Bearer" enabled="true" level="20" quality="20"/>
    <Gem gemId="Metadata/Items/Gem/SupportGemAstralProjection" skillId="SupportAstralProjectionPlayer" nameSpec="Astral Projection" enabled="true" level="1" quality="0"/>
    <Gem gemId="Metadata/Items/Gems/SupportGemBurstingPlague" skillId="SupportBurstingPlaguePlayer" nameSpec="Bursting Plague" enabled="true" level="1" quality="0"/>
    <Gem gemId="Metadata/Items/Gems/SupportGemExecuteTwo" skillId="SupportExecutePlayerTwo" nameSpec="Execute II" enabled="true" level="1" quality="0"/>
    <Gem gemId="Metadata/Items/Gems/SupportGemChaosMastery" skillId="SupportChaosMasteryPlayer" nameSpec="Chaos Mastery" enabled="true" level="1" quality="0"/>
    <Gem gemId="Metadata/Items/Gems/SupportGemVitality" skillId="SupportVitalityPlayer" nameSpec="Vitality I" enabled="true" level="1" quality="0"/>
    <Gem gemId="Metadata/Items/Gems/SupportGemCannibalism" skillId="SupportCannibalismPlayer" nameSpec="Cannibalism I" enabled="true" level="1" quality="0"/>`, 2) + gas,
      '', 'Warmonger Bow'),
    // Upstream PoB2 1c42e596 does not implement Squire equipment slots or Squire combat calculations yet;
    // this golden locks player defence/Spirit/attribute parity with Summon Squire & an unbound Pillar of the Caged God,
    // the two adjacent goldens lock Crown of Eyes + Irongrasp (Iron Will & Iron Grip), Gain Extra Damage of all Elements,
    // and Falling Thunder Part 1/2 scaling directly against upstream LuaJIT, and packages/calc/src/poe2/poe2SquireRuntime.test.ts
    // locks WebPoB's 6-slot Squire equipment, actor stats, and attack scaling.
    {
      id: 'poe2_v1_knight_squire_player_isolation',
      title: 'PoE 2 1.0 — Knight Summon Squire player Spirit and defence isolation with unbound Pillar of the Caged God',
      game: 'poe2',
      xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="Knight" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="3" ascendClassId="2" nodes="50986,52006,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" enabled="true" level="20" quality="0"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" source="Tree:52006" set1="true" set2="true">
      <Gem skillId="SquireCompanionPlayer" nameSpec="Summon Squire" enabled="true" level="20" quality="0"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemWhirlingAssault" skillId="WhirlingAssaultPlayer" nameSpec="Whirling Assault" enabled="true" level="20" quality="0"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Sceptre
Chronal Sceptre
Implicits: 0
    </Item>
    <Item id="2">
Rarity: UNIQUE
Pillar of the Caged God
Long Quarterstaff
Implicits: 0
16% increased Melee Strike Range with this weapon
1% increased Area of Effect for Attacks per 10 Intelligence
1% increased Attack Speed per 10 Dexterity
12% increased Weapon Damage per 10 Strength
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyLevel" number="82"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
    },
    ...([
      ['melee', 1, 0, 'Melee'],
      ['proj', 2, 20, 'Projectile'],
    ] as const).map(([suffix, part, quality, label]) => ({
      id: `poe2_v1_crown_irongrasp_falling_thunder_${suffix}`,
      title: `PoE 2 1.0 — Falling Thunder ${label} with Crown of Eyes, Irongrasp (Iron Will + Iron Grip), and Extra Damage of all Elements`,
      game: 'poe2' as const,
      xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="10" classInternalId="10" ascendClassId="0" nodes="44683,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" skillPart="${part}" skillPartCalcs="${part}" statSetIndex="${part}" statSetIndexCalcs="${part}">
      <Gem gemId="Metadata/Items/Gems/SkillGemFallingThunder" skillId="FallingThunderPlayer" nameSpec="Falling Thunder" variantId="FallingThunder" level="21" quality="${quality}" enabled="true" statSetIndex="${part}" statSetIndexCalcs="${part}">
        <StatSetIndex grantedEffect="FallingThunderPlayer" index="${part}"/>
        <StatSetCalcsIndex grantedEffect="FallingThunderPlayer" index="${part}"/>
      </Gem>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Synthetic Staff
Gothic Quarterstaff
Quality: 0
Implicits: 0
Gain 5% of Damage as Extra Damage of all Elements
    </Item>
    <Item id="2">
Rarity: UNIQUE
Crown of Eyes
Vermeil Circlet
Implicits: 0
Increases and Reductions to Spell damage also apply to Attacks
    </Item>
    <Item id="3">
Rarity: UNIQUE
Irongrasp
Knight Armour
Implicits: 0
+200 to Strength
Iron Grip
Iron Will
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Helmet" itemId="2"/>
      <Slot name="Body Armour" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyLevel" number="82"/>
    <Input name="usePowerCharges" boolean="true"/>
    <Input name="overridePowerCharges" number="4"/>
    <Input name="customMods" string="+1 to Maximum Power Charges
Your hits can't be Evaded
Never deal Critical Hits"/>
  </ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
    })),
    benchmark('loyalty_two_companions', 'Loyalty on Cerberic Bat alongside an unsupported Guardian Turtle',
      skill(spark) + companion(bat, true) + companion(turtle, false),
      `<Input name="enemyPhysicalDamage" number="100"/><Input name="enemyFireDamage" number="0"/><Input name="enemyColdDamage" number="0"/>
    <Input name="enemyLightningDamage" number="0"/><Input name="enemyChaosDamage" number="0"/>
    <Input name="customMods" string="5% of Damage from Hits is taken from your Damageable Companion's Life before you"/>`,
      '', 1, `<BeastCompanion id="${bat}"/><BeastCompanion id="${turtle}"/>`),
    benchmark('independent_blazing_critical', 'Blazing Critical active without a recent critical hit',
      earthquake(1) + skill(spark + '<Gem gemId="Metadata/Items/Gems/SupportGemBlazingCritical" skillId="SupportBlazingCriticalPlayer" nameSpec="Blazing Critical" enabled="true" level="1" quality="0"/>'),
      '<Input name="conditionBlazingCritical" boolean="true"/><Input name="conditionCritRecently" boolean="false"/>', 'Marauding Mace'),
  ];
}

export interface OracleBenchmarkCase {
  id: string;
  title: string;
  game: GameId;
  /** Official PoB XML compatible with BOTH upstream PathOfBuilding Lua and WebPoB codec. */
  xml: string;
}

const reapBloodCharges: OracleBenchmarkCase = {
  id: 'poe1_reap_three_blood_charges',
  title: 'PoE 1 3.30 — Reap with three Blood Charges',
  game: 'poe1',
  xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1">
    <Gem gemId="Metadata/Items/Gems/SkillGemReap" skillId="Reap" nameSpec="Reap" enabled="true" level="20" quality="0"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="overrideBloodCharges" number="3"/></ConfigSet></Config>
</PathOfBuilding>`,
};

const reapWithVaalReapBuff: OracleBenchmarkCase = {
  id: 'poe1_reap_vaal_reap_nine_blood_charges',
  title: 'PoE 1 3.30 — Reap with separate Vaal Reap primary buff (+4 maximum Blood Charges -> 9 charges)',
  game: 'poe1',
  xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1">
      <Gem gemId="Metadata/Items/Gems/SkillGemReap" skillId="Reap" nameSpec="Reap" enabled="true" level="20" quality="0"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1">
      <Gem gemId="Metadata/Items/Gems/SkillGemVaalReap" skillId="VaalReap" nameSpec="Vaal Reap" enabled="true" enableGlobal1="true" enableGlobal2="false" level="20" quality="0"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding>`,
};

const vaalCleaveBuff: OracleBenchmarkCase = {
  id: 'poe1_vaal_cleave_buff',
  title: 'PoE 1 3.30 — Cleave with Vaal Cleave against an enemy on Low Life',
  game: 'poe1',
  xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Marauder" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1">
      <Gem gemId="Metadata/Items/Gems/SkillGemCleave" skillId="Cleave" nameSpec="Cleave" enabled="true" level="20" quality="0"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1">
      <Gem gemId="Metadata/Items/Gems/SkillGemVaalCleave" skillId="VaalCleave" nameSpec="Vaal Cleave" enabled="true" enableGlobal1="true" enableGlobal2="false" level="20" quality="0"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">Rarity: NORMAL
Corsair Sword</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="conditionEnemyLowLife" boolean="true"/><Input name="enemyEvasion" number="0"/>
  </ConfigSet></Config>
</PathOfBuilding>`,
};

/** Use the public stat-normalization export boundary without requiring a populated gem registry. */
function normalizedModifierGolden(
  id: string,
  game: GameId,
  attack: boolean,
  items: Array<{ slot: string; text: string }>,
  customMods: string,
): OracleBenchmarkCase {
  const poe2 = game === 'poe2';
  const root = poe2 ? 'PathOfBuilding2' : 'PathOfBuilding';
  const skill = attack ? (poe2 ? 'IceStrike' : 'GroundSlam') : (poe2 ? 'Spark' : 'Arc');
  const skillName = attack ? (poe2 ? 'Ice Strike' : 'Ground Slam') : skill;
  const className = attack ? (poe2 ? 'Monk' : 'Marauder') : (poe2 ? 'Sorceress' : 'Witch');
  const classId = attack ? (poe2 ? 10 : 1) : (poe2 ? 7 : 3);
  const startNode = attack ? (poe2 ? 44683 : 47175) : 54447;
  const canonical = (line: string): string => poe2
    ? normalizeStatLineToPoe2En(line, { target: 'export', item: true }) : normalizeStatLineToEn(line);
  // Desktop PoB's XML reader preserves literal newlines but strips numeric newline entities.
  const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const sourceXml = `<${root}>
  <Build level="90" targetVersion="${poe2 ? '0_1' : '3_0'}" className="${className}" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="${poe2 ? '0_5' : '3_30'}" classId="${classId}" ascendClassId="0" nodes="${startNode}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGem${skill}" skillId="${skill}${poe2 ? 'Player' : ''}" nameSpec="${skillName}" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1">${items.map((item, index) => `<Item id="${index + 1}">\n${item.text.split('\n').map(canonical).join('\n')}\n</Item>`).join('\n')}
    <ItemSet id="1">${items.map((item, index) => `<Slot name="${item.slot}" itemId="${index + 1}"/>`).join('')}</ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="${escape(customMods.split('\n').map(canonical).join('\n'))}"/></ConfigSet></Config>
</${root}>`;
  return { id, game, title: `${poe2 ? 'PoE 2' : 'PoE 1'} — Chinese-normalized ${skillName} item and custom modifiers`,
    xml: sourceXml };
}

// Single actions with the same neutral carrier as the skill matrix. Keep the parent gem
// and variant explicit so hidden effects do not get resolved by display name alone.
function round4ActionBenchmarks(): OracleBenchmarkCase[] {
  type Action = [id: string, name: string, effect: string, gem?: string, config?: string, support?: string, weapon?: string];
  const playerBuffs: Record<string, { gems: string; offHand?: string }> = {
    poe1_r4_spectral_wolves: { gems: '<Gem skillId="SummonSpectralWolf" nameSpec="Summon Spectral Wolf" level="20" quality="0" enabled="true"/>' },
    poe1_r4_raised_spiders: { gems: '<Gem skillId="RaiseSpiders" nameSpec="Raise Spiders" level="20" quality="0" enabled="true"/>' },
    poe1_r4_shield_shatter: {
      gems: '<Gem skillId="ShieldShatter" nameSpec="Shield Shatter" level="20" quality="0" enabled="true"/>',
      offHand: 'Splintered Tower Shield\nQuality: +20%',
    },
    poe2_r4_styrns_mountain: {
      gems: '<Gem gemId="Metadata/Items/Gem/SkillGemParry" variantId="Parry" skillId="ParryPlayer" nameSpec="Parry" level="20" quality="0" enabled="true"/>' +
        '<Gem gemId="Metadata/Items/Gem/SupportGemStyrnsMountain" variantId="StyrnsMountainSupport" skillId="SupportStyrnsMountain" nameSpec="Styrn&apos;s Mountain" level="1" quality="0" enabled="true"/>',
      offHand: 'Runemastered Array Buckler',
    },
  };
  const actions: Action[] = [
    ['poe1_r4_bane_alt_x', 'Bane of Condemnation', 'BaneAltX', 'SkillGemDarkRitual'],
    ['poe1_r4_frost_bomb_duration', 'Frost Bomb of Forthcoming', 'FrostBombAltY', 'SkillGemFrostBomb'],
    ['poe1_r4_ice_trap', 'Ice Trap', 'IceTrap', 'SkillGemIceTrap'],
    ['poe1_r4_wintertide_brand', 'Wintertide Brand', 'WintertideBrand', 'SkillGemWintertideBrand'],
    ['poe1_r4_ahuana', 'Summon Spirit of Ahuana', 'TriggerSummonedAncestorAhuana'],
    ['poe1_r4_hive', 'Herald of the Hive', 'HeraldOfTheBreach'],
    ['poe1_r4_hive_pressure', 'Herald of the Hive', 'HeraldOfTheBreach', undefined,
      '<Input name="heraldOfTheHivePressure" number="10"/>'],
    ['poe1_r4_raised_spiders', 'Lightning Arrow', 'LightningArrow', 'SkillGemLightningArrow',
      '<Input name="raiseSpidersSpiderCount" number="20"/>', '', 'Ranger Bow'],
    ['poe1_r4_spectral_wolves', 'Lightning Arrow', 'LightningArrow', 'SkillGemLightningArrow',
      '<Input name="configSpectralWolfCount" number="10"/>', '', 'Ranger Bow'],
    ['poe1_r4_shield_shatter', 'Fireball', 'Fireball', 'SkillGemFireball',
      '<Input name="conditionBlockedRecently" boolean="true"/>'],
    ['poe2_r4_styrns_mountain', 'Spark', 'SparkPlayer', 'SkillGemSpark',
      '<Input name="conditionBlockedRecently" boolean="true"/>', '', 'Gothic Sword'],
    ['poe1_r4_carrion', 'Summon Carrion Golem', 'SummonCarrionGolem', 'SkillGemSummonCarrionGolem',
      '<Input name="carrionGolemNearbyMinion" number="10"/>'],
    ['poe1_r4_blades', 'Animate Weapon', 'AnimateWeapon', 'SkillGemAnimateWeapon',
      '<Input name="animateWeaponLingeringBlade" boolean="true"/>'],
    ['poe2_r4_pursuit', 'Mace Strike', 'Melee1HMacePlayer', 'SkillGemPlayerDefault1HMace',
      '<Input name="conditionHitProjectileRecently" boolean="true"/>',
      '<Gem gemId="Metadata/Items/Gem/SupportGemPursuit" skillId="SupportPursuitPlayer" nameSpec="Pursuit I" level="1" quality="0" enabled="true"/>', 'Bandit Mace'],
    ['poe2_r4_retreat', 'Lightning Arrow', 'LightningArrowPlayer', 'SkillGemLightningArrow',
      '<Input name="conditionHitMeleeRecently" boolean="true"/>',
      '<Gem gemId="Metadata/Items/Gem/SupportGemRetreat" skillId="SupportRetreatPlayer" nameSpec="Retreat I" level="1" quality="0" enabled="true"/>', 'Heavy Bow'],
    ['poe2_r4_stoicism', 'Mace Strike', 'Melee1HMacePlayer', 'SkillGemPlayerDefault1HMace',
      '<Input name="conditionUsedTravelSkillRecently" boolean="true"/>',
      '<Gem gemId="Metadata/Items/Gem/SupportGemStoicism" skillId="SupportStoicismPlayer" nameSpec="Stoicism I" level="1" quality="0" enabled="true"/>', 'Bandit Mace'],
    ...[1, 20, 40].map((level): Action => [`poe2_r4_black_powder_blitz_${level}`, 'Black Powder Blitz',
      'BlackPowderBlitzReservationPlayer', 'SkillGemBlackPowderBlitz']),
  ];
  return actions.map(([id, name, effect, gem, config = '', support = '', weapon]) => {
    const poe2 = id.startsWith('poe2');
    const level = Number(id.match(/_(\d+)$/)?.[1] ?? 20);
    const root = poe2 ? 'PathOfBuilding2' : 'PathOfBuilding';
    const variant = poe2 ? (effect === 'Melee1HMacePlayer' ? 'PlayerDefault1HMace' : effect.replace(/Player$/, '')) : effect;
    const buff = playerBuffs[id];
    const secondary = buff ? `<Skill enabled="true" slot="Body Armour" mainActiveSkill="1" set1="true" set2="true">${buff.gems}</Skill>` : '';
    const offHand = buff?.offHand ? `<Item id="3">\nRarity: NORMAL\n${buff.offHand}\nImplicits: 0\n</Item>` : '';
    const folder = poe2 && !['LightningArrowPlayer', 'SparkPlayer'].includes(effect) ? 'Gem' : 'Gems';
    const gemAttributes = gem ? `gemId="Metadata/Items/${folder}/${gem}" variantId="${variant}" ` : '';
    return {
      id, game: poe2 ? 'poe2' : 'poe1', title: `${name} level ${level} (${id.split('_').slice(2).join(' ')})`,
      xml: `<${root}>
  <Build level="90" targetVersion="${poe2 ? '0_1' : '3_0'}" className="${poe2 ? 'Sorceress' : 'Witch'}" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="${poe2 ? '1_0' : '3_30'}" classId="${poe2 ? 7 : 3}" ${poe2 ? 'classInternalId="7"' : ''} ascendClassId="0" nodes="${poe2 ? '54447,' + campaignNodes : '54447'}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" slot="Body Armour" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
    <Gem ${gemAttributes}skillId="${effect}" nameSpec="${name}" level="${level}" quality="0" enabled="true"/>${support}
  </Skill>${secondary}</SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: NORMAL
${weapon ?? (poe2 ? 'Giant Maul' : 'Kinetic Wand')}
Implicits: 0
</Item><Item id="2">
Rarity: RARE
Test Attributes
${poe2 ? 'Azure' : 'Paua'} Amulet
Implicits: 0
+400 to all Attributes
</Item>${offHand}<ItemSet id="1"><Slot name="Weapon 1" itemId="1"/>${offHand ? '<Slot name="Weapon 2" itemId="3"/>' : ''}<Slot name="Amulet" itemId="2"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">${config}</ConfigSet></Config>
</${root}>`,
    };
  });
}

function round5PhaseDefenceAndPresentationBenchmarks(): OracleBenchmarkCase[] {
  return [
    {
      id: 'poe1_r5_max_power_charges_dual_curse',
      title: 'PoE 1 — Pre-curse charge settlement grants +1 Curse Limit at maximum Power Charges (Flammability + Conductivity)',
      game: 'poe1',
      xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" slot="Body Armour" mainActiveSkill="1" mainActiveSkillCalcs="1">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" slot="Gloves" mainActiveSkill="1">
      <Gem gemId="Metadata/Items/Gems/SkillGemFlammability" skillId="Flammability" nameSpec="Flammability" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" slot="Boots" mainActiveSkill="1">
      <Gem gemId="Metadata/Items/Gems/SkillGemConductivity" skillId="Conductivity" nameSpec="Conductivity" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Curse Amulet
Paua Amulet
Implicits: 0
+400 to all Attributes
You can apply an additional Curse while at maximum Power Charges
</Item><ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="usePowerCharges" boolean="true"/>
    <Input name="enemyFireResist" number="50"/>
    <Input name="enemyLightningResist" number="50"/>
  </ConfigSet></Config>
</PathOfBuilding>`,
    },
    {
      id: 'poe1_r5_zero_power_charges_curse_limit',
      title: 'PoE 1 — Curse Limit equal to 0 Maximum Power Charges blocks all curses',
      game: 'poe1',
      xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" slot="Body Armour" mainActiveSkill="1" mainActiveSkillCalcs="1">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" slot="Gloves" mainActiveSkill="1">
      <Gem gemId="Metadata/Items/Gems/SkillGemFlammability" skillId="Flammability" nameSpec="Flammability" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Zero Charge Amulet
Paua Amulet
Implicits: 0
+400 to all Attributes
Your Curse Limit is equal to your maximum Power Charges
-3 to Maximum Power Charges
</Item><ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="usePowerCharges" boolean="true"/>
    <Input name="enemyFireResist" number="50"/>
  </ConfigSet></Config>
</PathOfBuilding>`,
    },
    {
      id: 'poe1_r5_guard_before_ward_steelskin',
      title: 'PoE 1 — Steelskin Guard absorbs before Ward on 400 Physical hit',
      game: 'poe1',
      xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" slot="Body Armour" mainActiveSkill="1" mainActiveSkillCalcs="1">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" slot="Gloves" mainActiveSkill="1">
      <Gem gemId="Metadata/Items/Gems/SkillGemQuickGuard" skillId="QuickGuard" nameSpec="Steelskin" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Ward Probe
Paua Amulet
Implicits: 0
+400 to all Attributes
+100 to Ward
</Item><ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="conditionUnbrokenWard" boolean="true"/>
    <Input name="enemyDamageType" string="Melee"/>
    <Input name="enemyPhysicalDamage" number="400"/>
    <Input name="enemyFireDamage" number="0"/>
    <Input name="enemyColdDamage" number="0"/>
    <Input name="enemyLightningDamage" number="0"/>
    <Input name="enemyChaosDamage" number="0"/>
  </ConfigSet></Config>
</PathOfBuilding>`,
    },
    {
      id: 'poe1_r5_mom_per_type_ceil',
      title: 'PoE 1 — Mind Over Matter per-type ceil split on 101 Physical hit',
      game: 'poe1',
      xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" slot="Body Armour" mainActiveSkill="1" mainActiveSkillCalcs="1">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
MoM Probe
Paua Amulet
Implicits: 0
+400 to all Attributes
40% of Damage is taken from Mana before Life
</Item><ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyDamageType" string="Melee"/>
    <Input name="enemyPhysicalDamage" number="101"/>
    <Input name="enemyFireDamage" number="0"/>
    <Input name="enemyColdDamage" number="0"/>
    <Input name="enemyLightningDamage" number="0"/>
    <Input name="enemyChaosDamage" number="0"/>
  </ConfigSet></Config>
</PathOfBuilding>`,
    },
    {
      id: 'poe1_r5_inferno_commandment_show_avg',
      title: 'PoE 1 — Commandment of Inferno glove enchantment displays single-hit AverageDamage in CombinedDPS',
      game: 'poe1',
      xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" slot="Gloves" mainActiveSkill="1" mainActiveSkillCalcs="1">
      <Gem skillId="EnchantmentOfInfernoOnKill4" nameSpec="Commandment of Inferno" level="1" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Test Attributes
Paua Amulet
Implicits: 0
+400 to all Attributes
</Item><ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding>`,
    },
    {
      id: 'poe2_r5_storm_caster_limit_0',
      title: 'PoE 2 — Storm Caster baseline (Speed 0, HitSpeed 5, CombinedDPS = AverageDamage, FullDPS = TotalDPS)',
      game: 'poe2',
      xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" slot="Body Armour" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem skillId="ByrnabasTornadoColdPlayer" variantId="ByrnabasTornadoCold" nameSpec="Storm Caster" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Life Amulet
Azure Amulet
Implicits: 0
+100 to maximum Life
</Item><ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`,
    },
    {
      id: 'poe2_r5_storm_caster_limit_1',
      title: 'PoE 2 — Storm Caster with +1 to Limit of Storm Skills keeps single-target HitSpeed 5',
      game: 'poe2',
      xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" slot="Body Armour" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem skillId="ByrnabasTornadoColdPlayer" variantId="ByrnabasTornadoCold" nameSpec="Storm Caster" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Storm Amulet
Azure Amulet
Implicits: 0
+100 to maximum Life
+1 to Limit of Storm Skills
</Item><ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`,
    },
    {
      id: 'poe2_r5_supporting_fire_command_damage',
      title: 'PoE 2 — Supporting Fire action 1 applies 100% increased Minion Command Skill Damage',
      game: 'poe2',
      xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" slot="Body Armour" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemAscendancySupportingFire" variantId="SupportingFire" skillId="SupportingFirePlayer" nameSpec="Supporting Fire" level="20" quality="0" enabled="true" skillMinionSkill="1"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: NORMAL
Gothic Sword
Implicits: 0
</Item><Item id="2">
Rarity: RARE
Command Amulet
Azure Amulet
Implicits: 0
+400 to all Attributes
Minions deal 100% increased Damage with Command Skills
</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Amulet" itemId="2"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`,
    },
    {
      id: 'poe2_r5_toxic_pustules_single_app',
      title: 'PoE 2 — Unsourced Toxic Pustules uses single-application 50% roll average for Poison preview',
      game: 'poe2',
      xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" slot="Body Armour" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemTriggeredToxicPustuleOnPoison" variantId="TriggeredToxicPustuleOnPoison" skillId="TriggeredToxicPustuleOnPoisonPlayer" nameSpec="Toxic Pustules" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: NORMAL
Gothic Sword
Implicits: 0
</Item><Item id="2">
Rarity: RARE
Test Attributes
Azure Amulet
Implicits: 0
+400 to all Attributes
</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Amulet" itemId="2"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`,
    },
  ];
}

export const ORACLE_BENCHMARKS: OracleBenchmarkCase[] = [
  ...round5PhaseDefenceAndPresentationBenchmarks(),
  ...round4ActionBenchmarks(),
  reapBloodCharges,
  reapWithVaalReapBuff,
  vaalCleaveBuff,
  {
    id: 'poe1_round2_badge_overcapped_lightning_mana',
    title: 'PoE 1 — Badge of the Brotherhood with overcapped Lightning Resistance scaling Mana',
    game: 'poe1',
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" mainSocketGroup="1" bandit="None"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes=""/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" includeInFullDPS="true">
    <Gem skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Badge of the Brotherhood
Turquoise Amulet
Implicits: 0
Your Maximum Frenzy Charges is equal to your Maximum Power Charges
    </Item>
    <ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="useFrenzyCharges" boolean="true"/>
    <Input name="customMods" string="+2 to Maximum Power Charges
+175% to Lightning Resistance
Mana is increased by 50% of Overcapped Lightning Resistance"/>
  </ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_arakaali_squire_raise_spiders',
    title: "PoE 1 — Arakaali's Fang and The Squire with six supports for Raise Spiders",
    game: 'poe1',
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" mainSocketGroup="2"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes=""/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" slot="Weapon 2">
      <Gem skillId="SupportWitheringTouch" nameSpec="Withering Touch" level="21" quality="20" enabled="true"/>
      <Gem skillId="SupportUnboundAilments" nameSpec="Unbound Ailments" level="21" quality="20" enabled="true"/>
      <Gem skillId="SupportDamageOnFullLife" nameSpec="Damage on Full Life" level="21" quality="20" enabled="true"/>
      <Gem skillId="SupportGreaterMultistrike" nameSpec="Greater Multistrike" level="4" quality="11" enabled="true"/>
      <Gem skillId="SupportMinionDamage" nameSpec="Minion Damage" level="21" quality="20" enabled="true"/>
      <Gem skillId="SupportPredator" nameSpec="Predator" level="21" quality="20" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" slot="Weapon 1" source="Item:1:Arakaali&apos;s Fang, Fiend Dagger" includeInFullDPS="true" groupCount="20">
      <Gem skillId="RaiseSpiders" nameSpec="Raise Spiders" fromItem="true" level="1" quality="0" enabled="true" count="20" skillMinion="SpiderMinion" skillMinionSkill="1"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Arakaali&apos;s Fang
Fiend Dagger
Sockets: G-B-B
Implicits: 0
Trigger Level 1 Raise Spiders on Kill
    </Item>
    <Item id="2">
Rarity: UNIQUE
The Squire
Elegant Round Shield
Sockets: R-G-B
Implicits: 0
Has 3 Sockets
+8% to Quality of Socketed Support Gems
Socketed Support Gems can also Support Skills from your Main Hand
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Weapon 2" itemId="2"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Pinnacle"/>
    <Input name="enemyLevel" number="84"/>
    <Input name="enemyArmour" number="0"/>
    <Input name="deathmarkDeathmarkActive" boolean="true"/>
    <Input name="minionsConditionFullLife" boolean="true"/>
    <Input name="multiplierWitheredStackCount" number="15"/>
  </ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_legacy_05_reused_node_20677',
    title: 'PoE 2 0.5 — For the Jugular historical anoint attributes and critical bonus',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="10" classInternalId="10" ascendClassId="0" ascendancyInternalId="" nodes="44683"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Synthetic Anoint
Gold Amulet
Implicits: 0
Allocates For the Jugular
    </Item><ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe1_naked_witch_fireball',
    title: 'PoE 1 — Naked Lv.90 Witch (Fireball Lv.20, 0Q)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Naked Witch Fireball"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_tree_witch_arc',
    title: 'PoE 1 — Lv.92 Witch w/ 3.30 Tree + Arc Lv.20',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="Alira" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Witch 3.30 Tree Arc"/>
  <Tree activeSpec="1">
    <Spec title="Arc Tree" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,11420,48362,27203,7938,1031,33755,21958,14021,12379,44183,7555,57226,21678,32210,8948,27929,7503,4432,42795"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="bandit" string="Alira"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_geared_spell_arc',
    title: 'PoE 1 — Geared Lv.92 Witch (Arc + Supports + Wrath + Rare Gear)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="Alira" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Geared Spell Arc"/>
  <Tree activeSpec="1">
    <Spec title="Arc Tree" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,11420,48362,27203,7938,1031,33755,21958,57226,21678,32210,8948"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Main Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemLightningPenetration" skillId="SupportLightningPenetration" nameSpec="Lightning Penetration" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemControlledDestruction" skillId="SupportControlledDestruction" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Auras">
        <Gem gemId="Metadata/Items/Gems/SkillGemWrath" skillId="Wrath" nameSpec="Wrath" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Wand
Prophecy Wand
Quality: 0
Implicits: 1
36% increased Spell Damage
65% increased Spell Damage
18% increased Cast Speed
+48 to maximum Mana
    </Item>
    <Item id="2">
Rarity: RARE
Astral Robe
Vaal Regalia
Quality: 20
Implicits: 0
+88 to maximum Life
+42% to Fire Resistance
+38% to Cold Resistance
+36% to Lightning Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Dread Belt
Leather Belt
Quality: 0
Implicits: 1
+40 to maximum Life
+90 to maximum Life
+40% to Fire Resistance
+40% to Cold Resistance
+40% to Lightning Resistance
+40 to Strength
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
      <Slot name="Belt" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="bandit" string="Alira"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_ci_es_witch',
    title: 'PoE 1 — Chaos Inoculation ES Witch + Discipline',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: CI ES Witch"/>
  <Tree activeSpec="1">
    <Spec title="CI" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57226,21678,32210,8948,27659,37671,27415,32710,49605,60440,11455"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Discipline">
        <Gem gemId="Metadata/Items/Gems/SkillGemDiscipline" skillId="Discipline" nameSpec="Discipline" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Vaal Shell
Vaal Regalia
Quality: 20
Implicits: 0
+16% to all Elemental Resistances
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
    id: 'poe1_armour_rt_marauder',
    title: 'PoE 1 — Resolute Technique Marauder + Determination + Armour',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="Oak" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: RT Armour Marauder"/>
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961,58449,50904,6981,36543,49412,40653,53793,62017,33287"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Cyclone">
        <Gem gemId="Metadata/Items/Gems/SkillGemCyclone" skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemBrutality" skillId="SupportBrutality" nameSpec="Brutality" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Determination">
        <Gem gemId="Metadata/Items/Gems/SkillGemDetermination" skillId="Determination" nameSpec="Determination" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Brutal Cleaver
Vaal Axe
Quality: 20
Implicits: 0
+30 to Strength
    </Item>
    <Item id="2">
Rarity: RARE
Titan Plate
Glorious Plate
Quality: 20
Implicits: 0
+100 to maximum Life
+40% to Fire Resistance
+40% to Cold Resistance
+40% to Lightning Resistance
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="bandit" string="Oak"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_ranger_bow_la',
    title: 'PoE 1 — Lv.90 Ranger Bow Lightning Arrow + Grace',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Ranger Bow LA"/>
  <Tree activeSpec="1">
    <Spec title="Bow" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459,39821,52904,444,61306,54142,45035,59370,63795,38662,50338,60942,41866,9206,19858"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Weapon 1" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrow" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemWeaponElementalDamage" skillId="SupportWeaponElementalDamage" nameSpec="Elemental Damage with Attacks" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Grace">
        <Gem gemId="Metadata/Items/Gems/SkillGemGrace" skillId="Grace" nameSpec="Grace" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Tempest Bow
Spine Bow
Quality: 20
Implicits: 0
+30% to Global Critical Strike Multiplier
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
    id: 'poe2_naked_sorc_spark',
    title: 'PoE 2 — Naked Lv.90 Sorceress (Spark Lv.20)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Naked Sorceress Spark"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_tree_sorc_spark',
    title: 'PoE 2 — Lv.90 Sorceress w/ 0.5 Tree + Spark Lv.20',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Tree Sorc Spark"/>
  <Tree activeSpec="1">
    <Spec title="Tree" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,44871,30346,29695,43736,2254,13769,59636,4739,18845,1755,41965,51184"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe1_elementalist_ascendancy',
    title: 'PoE 1 — Lv.92 Elementalist Ascendancy + Lua-Exported Ice Spear + Elemental Focus',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="Alira" className="Witch" ascendClassName="Elementalist" mainSocketGroup="1" buildName="Oracle: Elementalist Ascendancy Ice Spear"/>
  <Tree activeSpec="1">
    <Spec title="Elementalist" treeVersion="3_30" classId="3" ascendClassId="2" nodes="54447,57264,37569,36542,16023,6052,47873,37114,54279"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Ice Spear">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceSpear" skillId="IceSpear" nameSpec="Ice Spear" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemElementalFocus" skillId="SupportElementalFocus" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="bandit" string="Alira"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_utility_flasks_active',
    title: 'PoE 1 — Active Utility Flasks (Granite + Jade + Diamond) + Frostbolt Lv.20',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Utility Flasks"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Frostbolt">
        <Gem gemId="Metadata/Items/Gems/SkillGemFrostbolt" skillId="Frostbolt" nameSpec="Frostbolt" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: MAGIC
Granite Flask
Quality: 0
Implicits: 0
50% increased Armour during effect
    </Item>
    <Item id="2">
Rarity: MAGIC
Jade Flask
Quality: 0
Implicits: 0
45% increased Evasion Rating during effect
    </Item>
    <Item id="3">
Rarity: MAGIC
Diamond Flask
Quality: 0
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Flask 1" itemId="1" active="true"/>
      <Slot name="Flask 2" itemId="2" active="true"/>
      <Slot name="Flask 3" itemId="3" active="true"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_mom_hierophant_frostbolt',
    title: 'PoE 1 — Mind Over Matter (40% MoM) + Lua-Exported Frostbolt Lv.21',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: MoM Frostbolt Lv.21"/>
  <Tree activeSpec="1">
    <Spec title="MoM" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,34098"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Frostbolt">
        <Gem gemId="Metadata/Items/Gems/SkillGemFrostbolt" skillId="Frostbolt" nameSpec="Frostbolt" level="21" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Mind Crown
Hubris Circlet
Quality: 20
Implicits: 0
+120 to maximum Mana
+90 to maximum Life
    </Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_comet_sorc',
    title: 'PoE 2 — Lv.90 Sorceress w/ Lua-Exported Comet Lv.20 + Tree',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Comet Sorc"/>
  <Tree activeSpec="1">
    <Spec title="Tree" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,44871,30346,29695,43736,2254,13769"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Comet">
        <Gem gemId="Metadata/Items/Gems/SkillGemComet" skillId="CometPlayer" nameSpec="Comet" variantId="Comet" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe1_local_weapon_armour_rare',
    title: 'PoE 1 — Local-Mod Rare Vaal Axe (Phys/AS) + Local-Mod Rare Vaal Regalia (ES)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Local Weapon & Armour"/>
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961"/>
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
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
Adds 25 to 45 Physical Damage
20% increased Attack Speed
    </Item>
    <Item id="2">
Rarity: RARE
Aether Vestment
Vaal Regalia
Quality: 20
Implicits: 0
+120 to maximum Energy Shield
110% increased Energy Shield
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_curses_conductivity_assmark',
    title: "PoE 1 — Arc + Conductivity (-36% Light Res) + Assassin's Mark (+1.5% Crit / +49% Multi)",
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Curses & Marks"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Curse">
        <Gem gemId="Metadata/Items/Gems/SkillGemConductivity" skillId="Conductivity" nameSpec="Conductivity" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_assassins_mark_spell',
    title: "PoE 1 — Arc + Assassin's Mark (+1.5% Base Crit & +49% Crit Multi)",
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Assassins Mark"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Mark">
        <Gem gemId="Metadata/Items/Gems/SkillGemAssassinsMark" skillId="AssassinsMark" nameSpec="Assassin's Mark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_socketed_jewel_uniques',
    title: "PoE 1 — Socketed Cobalt Jewel + Astramentis + Shavronne's Wrappings",
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Jewel & Uniques"/>
  <Tree activeSpec="1">
    <Spec title="Jewel" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,36634">
      <Sockets>
        <Socket nodeId="36634" itemId="1"/>
      </Sockets>
    </Spec>
  </Tree>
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
Mind Eye
Cobalt Jewel
Implicits: 0
7% increased maximum Life
14% increased Spell Damage
+15% to Global Critical Strike Multiplier
    </Item>
    <Item id="2">
Rarity: UNIQUE
Astramentis
Onyx Amulet
Implicits: 1
+13 to all Attributes
+90 to all Attributes
    </Item>
    <Item id="3">
Rarity: UNIQUE
Shavronne's Wrappings
Occultist's Vestment
Quality: 20
Implicits: 1
6% increased Spell Damage
175% increased Energy Shield
+35% to Lightning Resistance
    </Item>
    <ItemSet id="1">
      <Slot name="Amulet" itemId="2"/>
      <Slot name="Body Armour" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_iron_reflexes_grace',
    title: 'PoE 1 — Iron Reflexes Keystone + Grace + Determination + Active Jade Flask',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Iron Reflexes"/>
  <Tree activeSpec="1">
    <Spec title="IR" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459,39821,52904,444,61306,60942,32555,22266,30679,5237,6363,29937,8544,10661"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Auras">
        <Gem gemId="Metadata/Items/Gems/SkillGemGrace" skillId="Grace" nameSpec="Grace" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemDetermination" skillId="Determination" nameSpec="Determination" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: MAGIC
Jade Flask
Quality: 0
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Flask 1" itemId="1" active="true"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_spell_totem_arc',
    title: 'PoE 1 — Spell Totem Support + Arc Lv.20',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Spell Totem Arc"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc Totem">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemSpellTotem" skillId="SupportSpellTotem" nameSpec="Spell Totem" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_avatar_of_fire_frostbolt',
    title: 'PoE 1 — Avatar of Fire Keystone (50% Cold->Fire, Deal no Non-Fire) + Frostbolt',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Avatar of Fire"/>
  <Tree activeSpec="1">
    <Spec title="AoF" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,13009,17735,58402,10575,29199,15064,31931,15631,44967,50422,10221,44941"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Frostbolt">
        <Gem gemId="Metadata/Items/Gems/SkillGemFrostbolt" skillId="Frostbolt" nameSpec="Frostbolt" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_dual_wield_cyclone',
    title: 'PoE 1 — Dual-Wielding 1H Foil + 1H Axe Cyclone (+10% more AS, +20% Block, alternating)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Dual Wield Cyclone"/>
  <Tree activeSpec="1">
    <Spec title="DW" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961"/>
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
Tempest Foil
Jewelled Foil
Quality: 20
Implicits: 1
+25% to Global Critical Strike Multiplier
150% increased Physical Damage
15% increased Attack Speed
    </Item>
    <Item id="2">
Rarity: RARE
Rift Cleaver
Siege Axe
Quality: 20
Implicits: 0
120% increased Physical Damage
10% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_pain_attunement_low_life',
    title: 'PoE 1 — Pain Attunement Keystone (Low Life 30% more Spell Damage) + Arc',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Pain Attunement Low Life"/>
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
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionLowLife" boolean="true"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_wither_despair_soulrend',
    title: 'PoE 1 — Lua-Exported Soulrend Lv.20 + Despair (-30% Chaos Res) + 15x Withered (+90% Taken)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Wither Despair Soulrend"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Soulrend">
        <Gem gemId="Metadata/Items/Gems/SkillGemSoulrend" skillId="Soulrend" nameSpec="Soulrend" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Curse">
        <Gem gemId="Metadata/Items/Gems/SkillGemDespair" skillId="Despair" nameSpec="Despair" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Gloves" label="Wither">
        <Gem gemId="Metadata/Items/Gems/SkillGemWither" skillId="Wither" nameSpec="Wither" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="multiplierWitheredStackCount" number="15"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_exposure_arcane_tailwind_unnerve',
    title: 'PoE 1 — Elementalist Mastermind of Discord (-35% Light Exposure) + Arcane Surge + Tailwind + Unnerve',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="Elementalist" mainSocketGroup="1" buildName="Oracle: Exposure Arcane Tailwind Unnerve"/>
  <Tree activeSpec="1">
    <Spec title="Elem" treeVersion="3_30" classId="3" ascendClassId="2" nodes="54447,16023,37114,61259"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Exposure">
        <Gem gemId="Metadata/Items/Gems/SkillGemHydrosphere" skillId="Hydrosphere" nameSpec="Hydrosphere" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="buffArcaneSurge" boolean="true"/>
      <Input name="buffTailwind" boolean="true"/>
      <Input name="conditionEnemyUnnerved" boolean="true"/>
      <Input name="conditionEnemyLightningExposure" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_cluster_jewel_large',
    title: 'PoE 1 — Large Lightning Cluster Jewel (Storm Drinker + Prismatic Heart + 4x 12% Small)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Large Cluster Jewel"/>
  <Tree activeSpec="1">
    <Spec title="Cluster" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57226,21678,32210,8948,27659,37671,27415,32710,49605,22618,21033,21984,65888,65890,65893,65895,65894,65898,64583,13170">
      <Sockets>
        <Socket nodeId="21984" itemId="1"/>
      </Sockets>
    </Spec>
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
Storm Cluster
Large Cluster Jewel
Implicits: 3
Adds 8 Passive Skills
2 Added Passive Skills are Jewel Sockets
Added Small Passive Skills grant: 12% increased Lightning Damage
1 Added Passive Skill is Storm Drinker
1 Added Passive Skill is Prismatic Heart
    </Item>
    <ItemSet id="1"/>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_monk_quarterstaff_ice_strike',
    title: 'PoE 2 — Lv.90 Monk w/ Local-Mod Gothic Quarterstaff + Ice Strike Lv.20',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Monk Ice Strike"/>
  <Tree activeSpec="1">
    <Spec title="Monk" treeVersion="0_5" classId="10" classInternalId="10" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Ice Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceStrike" skillId="IceStrikePlayer" nameSpec="Ice Strike" variantId="IceStrike" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Frost Pillar
Gothic Quarterstaff
Quality: 20
Implicits: 0
120% increased Physical Damage
Adds 15 to 30 Physical Damage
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
    id: 'poe1_impale_cyclone_marauder',
    title: 'PoE 1 — Impale Support + Brutality Cyclone Marauder (Hit DPS + Impale DPS + Combined DPS)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Impale Cyclone"/>
  <Tree activeSpec="1">
    <Spec title="RT" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,6446,10221,50422,50570,29353,63282,31961"/>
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
Doom Reaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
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
    id: 'poe1_ward_expedition_armour',
    title: 'PoE 1 — Expedition Ward Gear (Runic Crown + Runic Gauntlets + Runic Sabatons)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Expedition Ward"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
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
Rune Crown
Runic Crown
Quality: 20
Implicits: 0
+50 to Ward
80% increased Ward
    </Item>
    <Item id="2">
Rarity: RARE
Rune Grip
Runic Gauntlets
Quality: 20
Implicits: 0
+30 to Ward
60% increased Ward
    </Item>
    <Item id="3">
Rarity: RARE
Rune Stride
Runic Sabatons
Quality: 20
Implicits: 0
+40 to Ward
70% increased Ward
    </Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
      <Slot name="Gloves" itemId="2"/>
      <Slot name="Boots" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_timeless_corrupted_soul_inner_conviction',
    title: 'PoE 1 — Timeless Keystones: Corrupted Soul (Replica Soul Tether) + Inner Conviction (3 Power Charges)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Timeless Keystones"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Replica Soul Tether
Cloth Belt
Implicits: 1
20% increased Stun and Block Recovery
+30 to Strength
Gain 6% of Maximum Life as Extra Maximum Energy Shield
Corrupted Soul
    </Item>
    <Item id="2">
Rarity: UNIQUE
Skin of the Lords
Simple Robe
Implicits: 0
Inner Conviction
    </Item>
    <ItemSet id="1">
      <Slot name="Belt" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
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
    id: 'poe1_coc_trigger_cdr_ice_nova',
    title: 'PoE 1 — Cast On Critical Strike Ice Nova + Cyclone (15% CDR 7.57/s Breakpoint)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: CoC Ice Nova 15% CDR"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="2" mainActiveSkillCalcs="2" slot="Body Armour" label="CoC Ice Nova">
        <Gem gemId="Metadata/Items/Gems/SkillGemCyclone" skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemIceNova" skillId="IceNova" nameSpec="Ice Nova" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemCastOnCrit" skillId="SupportCastOnCrit" nameSpec="Cast On Critical Strike" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
CoC Foil
Jewelled Foil
Quality: 20
Implicits: 0
Your Hits can't be Evaded
25% increased Attack Speed
+100% to Critical Strike Chance
    </Item>
    <Item id="2">
Rarity: RARE
Cooldown Belt
Leather Belt
Implicits: 0
15% increased Cooldown Recovery Rate
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Belt" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_ranger_bow_lightning_arrow',
    title: 'PoE 2 — Lv.90 Ranger w/ 0.5 Tree + Local-Mod Recurve Bow + Lightning Arrow Lv.20',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Ranger LA"/>
  <Tree activeSpec="1">
    <Spec title="Ranger" treeVersion="0_5" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,13828,56651,1140,49691,35234,38143,15507,31409"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrowPlayer" nameSpec="Lightning Arrow" variantId="LightningArrow" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Recurve
Recurve Bow
Quality: 20
Implicits: 0
120% increased Physical Damage
Adds 12 to 24 Physical Damage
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
    id: 'poe1_minion_srs_necromancer',
    title: 'PoE 1 — Minion Summon Raging Spirit Lv.20 + Minion Damage + Lord of the Dead + Anger',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: SRS Minion"/>
  <Tree activeSpec="1">
    <Spec title="Minion" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,11420,60554,27611"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="SRS">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonRagingSpirit" skillId="SummonRagingSpirit" nameSpec="Summon Raging Spirit" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMinionDamage" skillId="SupportMinionDamage" nameSpec="Minion Damage" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Anger">
        <Gem gemId="Metadata/Items/Gems/SkillGemAnger" skillId="Anger" nameSpec="Anger" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_auras_hatred_zealotry_haste',
    title: 'PoE 1 — Ethereal Knives Phys Spell + Hatred (39% Extra Cold) + Zealotry (15% More) + Haste',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: EK Triple Auras"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Ethereal Knives">
        <Gem gemId="Metadata/Items/Gems/SkillGemEtherealKnives" skillId="EtherealKnives" nameSpec="Ethereal Knives" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Auras">
        <Gem gemId="Metadata/Items/Gems/SkillGemHatred" skillId="Hatred" nameSpec="Hatred" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemZealotry" skillId="Zealotry" nameSpec="Zealotry" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemHaste" skillId="Haste" nameSpec="Haste" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_elemental_overload_fireball',
    title: 'PoE 1 — Elemental Overload Keystone (40% more Ele, No Crit Extra) + Fireball Lv.20',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Elemental Overload"/>
  <Tree activeSpec="1">
    <Spec title="EO" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,7938,14021,55332,22088"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_viper_strike_chaos_claw',
    title: 'PoE 1 — Viper Strike (60% Phys->Chaos) + Local-Mod Imperial Claw + Despair',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Viper Strike Chaos"/>
  <Tree activeSpec="1">
    <Spec title="Shadow" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Viper Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemViperStrike" skillId="ViperStrike" nameSpec="Viper Strike" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Curse">
        <Gem gemId="Metadata/Items/Gems/SkillGemDespair" skillId="Despair" nameSpec="Despair" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Venom Talon
Imperial Claw
Quality: 20
Implicits: 0
140% increased Physical Damage
Adds 18 to 34 Physical Damage
20% increased Attack Speed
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
    id: 'poe2_warrior_mace_volcanic_fissure',
    title: 'PoE 2 — Lv.90 Warrior w/ 0.5 Tree + Local-Mod Aberrant Sledge + Volcanic Fissure Lv.20',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Warrior Volcanic Fissure"/>
  <Tree activeSpec="1">
    <Spec title="Warrior" treeVersion="0_5" classId="6" classInternalId="6" ascendClassId="0" nodes="47175,3936,38646,46325,1913,39581,33556"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Volcanic Fissure">
        <Gem gemId="Metadata/Items/Gems/SkillGemVolcanicFissure" skillId="VolcanicFissurePlayer" nameSpec="Volcanic Fissure" variantId="VolcanicFissure" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Magma Crusher
Aberrant Sledge
Quality: 20
Implicits: 0
130% increased Physical Damage
Adds 20 to 40 Physical Damage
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
    id: 'poe1_heralds_determination_precision',
    title: 'PoE 1 — Heavy Strike + Determination + Precision + Herald of Ash & Herald of Ice + Rare Vaal Axe',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Heralds + Determination + Precision"/>
  <Tree activeSpec="1">
    <Spec title="Duelist" treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Heavy Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemHeavyStrike" skillId="HeavyStrike" nameSpec="Heavy Strike" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Auras &amp; Heralds">
        <Gem gemId="Metadata/Items/Gems/SkillGemDetermination" skillId="Determination" nameSpec="Determination" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemPrecision" skillId="Precision" nameSpec="Precision" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemHeraldOfAsh" skillId="HeraldOfAsh" nameSpec="Herald of Ash" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemHeraldOfIce" skillId="HeraldOfIce" nameSpec="Herald of Ice" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Blood Cleaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
Adds 20 to 40 Physical Damage
18% increased Attack Speed
    </Item>
    <Item id="2">
Rarity: RARE
Iron Carapace
Glorious Plate
Quality: 20
Implicits: 0
+80 to maximum Life
80% increased Armour
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_melee_phys_cruelty_lacerate',
    title: 'PoE 1 — Lacerate + Melee Physical Damage + Brutality + Cruelty + Rare Jewelled Foil',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Lacerate Melee Phys Brutality"/>
  <Tree activeSpec="1">
    <Spec title="Duelist" treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Lacerate">
        <Gem gemId="Metadata/Items/Gems/SkillGemLacerate" skillId="Lacerate" nameSpec="Lacerate" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportMeleePhysicalDamage" skillId="SupportMeleePhysicalDamage" nameSpec="Melee Physical Damage" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportBrutality" skillId="SupportBrutality" nameSpec="Brutality" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportCruelty" skillId="SupportCruelty" nameSpec="Cruelty" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Crimson Needle
Jewelled Foil
Quality: 20
Implicits: 1
+25% to Global Critical Strike Multiplier
150% increased Physical Damage
Adds 18 to 36 Physical Damage
20% increased Attack Speed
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
    id: 'poe1_deadly_ailments_combustion_fireball',
    title: 'PoE 1 — Fireball + Combustion + Deadly Ailments (80% less Hit) + Elemental Focus',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Fireball Deadly Ailments"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportCombustion" skillId="SupportCombustion" nameSpec="Combustion" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportDeadlyAilments" skillId="SupportDeadlyAilments" nameSpec="Deadly Ailments" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportElementalFocus" skillId="SupportElementalFocus" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_void_manipulation_chaos_soulrend',
    title: 'PoE 1 — Soulrend + Void Manipulation + Controlled Destruction + Swift Affliction + Despair',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Soulrend Chaos Supports"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Soulrend">
        <Gem gemId="Metadata/Items/Gems/SkillGemSoulrend" skillId="Soulrend" nameSpec="Soulrend" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportVoidManipulation" skillId="SupportVoidManipulation" nameSpec="Void Manipulation" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportControlledDestruction" skillId="SupportControlledDestruction" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportSwiftAffliction" skillId="SupportSwiftAffliction" nameSpec="Swift Affliction" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Curse">
        <Gem gemId="Metadata/Items/Gems/SkillGemDespair" skillId="Despair" nameSpec="Despair" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_evasion_suppression_snipers_mark_bow',
    title: 'PoE 1 — Ranger Lightning Arrow + Vicious Projectiles + Added Cold/Lightning + Sniper\'s Mark + Grace + Suppression',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Ranger Bow Mark &amp; Suppression"/>
  <Tree activeSpec="1">
    <Spec title="Ranger" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrow" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportViciousProjectiles" skillId="SupportViciousProjectiles" nameSpec="Vicious Projectiles" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportAddedColdDamage" skillId="SupportAddedColdDamage" nameSpec="Added Cold Damage" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportAddedLightningDamage" skillId="SupportAddedLightningDamage" nameSpec="Added Lightning Damage" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Aura &amp; Mark">
        <Gem gemId="Metadata/Items/Gems/SkillGemGrace" skillId="Grace" nameSpec="Grace" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSnipersMark" skillId="SnipersMark" nameSpec="Sniper's Mark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Reach
Imperial Bow
Quality: 20
Implicits: 1
24% increased Elemental Damage with Attack Skills
140% increased Physical Damage
16% increased Attack Speed
    </Item>
    <Item id="2">
Rarity: RARE
Gale Grips
Slink Gloves
Quality: 20
Implicits: 0
+70 to maximum Life
+14% chance to Suppress Spell Damage
80% increased Evasion Rating
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Gloves" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_frostbolt_totem_cold_pen',
    title: 'PoE 1 — Templar Frostbolt + Spell Totem + Cold Penetration + Added Cold + Controlled Destruction',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Cold Spell Totem"/>
  <Tree activeSpec="1">
    <Spec title="Templar" treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Frostbolt Totem">
        <Gem gemId="Metadata/Items/Gems/SkillGemFrostbolt" skillId="Frostbolt" nameSpec="Frostbolt" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportSpellTotem" skillId="SupportSpellTotem" nameSpec="Spell Totem" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportColdPenetration" skillId="SupportColdPenetration" nameSpec="Cold Penetration" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportAddedColdDamage" skillId="SupportAddedColdDamage" nameSpec="Added Cold Damage" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportControlledDestruction" skillId="SupportControlledDestruction" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_sorc_archmage_spark_spirit',
    title: 'PoE 2 — Lv.90 Sorceress Spark + Archmage (100 Spirit, 4% Extra Lightning / 100 Mana) + High-Mana Gear',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Archmage Spark"/>
  <Tree activeSpec="1">
    <Spec title="Sorceress" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,4739,18845"/>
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
Mind Band
Sapphire Ring
Implicits: 1
+25% to Cold Resistance
+160 to maximum Mana
+30 to Intelligence
    </Item>
    <Item id="2">
Rarity: RARE
Mana Loop
Ruby Ring
Implicits: 1
+25% to Fire Resistance
+140 to maximum Mana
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
    id: 'poe2_witch_bone_cage_phys_spell',
    title: 'PoE 2 — Lv.90 Witch Bone Cage (Physical Spell, 15% Base Crit) + Spell Crit Rare Gear',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Witch Bone Cage"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="0_5" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,4739,18845"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Bone Cage">
        <Gem gemId="Metadata/Items/Gems/SkillGemBoneCage" skillId="BoneCagePlayer" nameSpec="Bone Cage" variantId="BoneCage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Ossuary Loop
Topaz Ring
Implicits: 1
+25% to Lightning Resistance
+60 to maximum Life
+25 to Intelligence
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_ranger_poisonburst_arrow_bow',
    title: 'PoE 2 — Lv.90 Ranger Poisonburst Arrow (274% AM) + Local-Mod Rare Gemini Bow',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Ranger Poisonburst Arrow"/>
  <Tree activeSpec="1">
    <Spec title="Ranger" treeVersion="0_5" classId="2" classInternalId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Poisonburst Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemPoisonBurstArrow" skillId="PoisonBurstArrowPlayer" nameSpec="Poisonburst Arrow" variantId="PoisonBurstArrow" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Venom Recurve
Gemini Bow
Quality: 20
Implicits: 0
140% increased Physical Damage
Adds 18 to 36 Physical Damage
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
    id: 'poe2_weapon_set2_passives_swap',
    title: 'PoE 2 — Lv.90 Sorceress Weapon Set II Passive Swap (<WeaponSet1> ES vs <WeaponSet2> Spell Dmg)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Weapon Set 2 Passives"/>
  <Tree activeSpec="1">
    <Spec title="WeaponSetSwap" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,44871,30346,4739,18845">
      <WeaponSet1 nodes="44871,30346"/>
      <WeaponSet2 nodes="4739,18845"/>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" variantId="Fireball" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <ItemSet id="1" useSecondWeaponSet="true"/>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe1_full_dps_multi_srs_20x',
    title: 'PoE 1 — Full DPS: 20x Summon Raging Spirit Minions + Minion Damage + Anger',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: 20x SRS Full DPS"/>
  <Tree activeSpec="1">
    <Spec title="Minion" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,11420,60554,27611"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="20x SRS">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonRagingSpirit" skillId="SummonRagingSpirit" nameSpec="Summon Raging Spirit" level="20" quality="0" count="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMinionDamage" skillId="SupportMinionDamage" nameSpec="Minion Damage" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Anger">
        <Gem gemId="Metadata/Items/Gems/SkillGemAnger" skillId="Anger" nameSpec="Anger" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_full_dps_spell_totems_4x',
    title: 'PoE 1 — Full DPS: 4x Arc Spell Totems + Lightning Penetration + Controlled Destruction',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: 4x Arc Spell Totems Full DPS"/>
  <Tree activeSpec="1">
    <Spec title="Templar" treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="4x Arc Totem">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" count="4" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportSpellTotem" skillId="SupportSpellTotem" nameSpec="Spell Totem" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportLightningPenetration" skillId="SupportLightningPenetration" nameSpec="Lightning Penetration" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportControlledDestruction" skillId="SupportControlledDestruction" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_ignite_elementalist_fireball_dot',
    title: 'PoE 1 — Elementalist Shaper of Flames Fireball + Combustion + Deadly Ailments + Swift Affliction (Hit & Ignite DPS)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="Elementalist" mainSocketGroup="1" buildName="Oracle: Elementalist Ignite Fireball"/>
  <Tree activeSpec="1">
    <Spec title="Ignite" treeVersion="3_30" classId="3" ascendClassId="2" nodes="54447,16023,12738,53123"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Ignite Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportCombustion" skillId="SupportCombustion" nameSpec="Combustion" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportDeadlyAilments" skillId="SupportDeadlyAilments" nameSpec="Deadly Ailments" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportSwiftAffliction" skillId="SupportSwiftAffliction" nameSpec="Swift Affliction" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_bleed_lacerate_deadly_ailments',
    title: 'PoE 1 — Duelist Lacerate + Brutality + Deadly Ailments + Chance to Bleed + Rare Jewelled Foil',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Bleed Lacerate"/>
  <Tree activeSpec="1">
    <Spec title="Duelist" treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Lacerate Bleed">
        <Gem gemId="Metadata/Items/Gems/SkillGemLacerate" skillId="Lacerate" nameSpec="Lacerate" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportBrutality" skillId="SupportBrutality" nameSpec="Brutality" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportDeadlyAilments" skillId="SupportDeadlyAilments" nameSpec="Deadly Ailments" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportChancetoBleed" skillId="SupportChanceToBleed" nameSpec="Chance to Bleed" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Blood Edge
Jewelled Foil
Quality: 20
Implicits: 1
+25% to Global Critical Strike Multiplier
150% increased Physical Damage
Adds 18 to 36 Physical Damage
20% increased Attack Speed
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
    id: 'poe1_herald_of_thunder_wrath_spark',
    title: 'PoE 1 — Spark + Spell Echo + Faster Casting + Wrath + Herald of Thunder',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Spark Wrath Herald of Thunder"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="Spark" nameSpec="Spark" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportSpellEcho" skillId="SupportSpellEcho" nameSpec="Spell Echo" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportFasterCasting" skillId="SupportFasterCasting" nameSpec="Faster Casting" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Auras &amp; Herald">
        <Gem gemId="Metadata/Items/Gems/SkillGemWrath" skillId="Wrath" nameSpec="Wrath" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemHeraldOfThunder" skillId="HeraldOfThunder" nameSpec="Herald of Thunder" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_ci_discipline_high_es_gear',
    title: 'PoE 1 — CI Witch + Discipline + Zealotry + Rare Vaal Regalia & Hubris Circlet + Arc Elemental Focus',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: CI Discipline High-ES"/>
  <Tree activeSpec="1">
    <Spec title="CI" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57226,21678,32210,8948,27659,37671,27415,32710,49605,60440,11455"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportElementalFocus" skillId="SupportElementalFocus" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Auras">
        <Gem gemId="Metadata/Items/Gems/SkillGemDiscipline" skillId="Discipline" nameSpec="Discipline" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemZealotry" skillId="Zealotry" nameSpec="Zealotry" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Astral Shroud
Vaal Regalia
Quality: 20
Implicits: 0
+90 to maximum Energy Shield
95% increased Energy Shield
+40 to Intelligence
    </Item>
    <Item id="2">
Rarity: RARE
Mind Crown
Hubris Circlet
Quality: 20
Implicits: 0
+65 to maximum Energy Shield
80% increased Energy Shield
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
    id: 'poe2_huntress_spear_lightning_spear',
    title: 'PoE 2 — Lv.90 Huntress Lightning Spear (343% AM, 80% Phys->Light) + Local-Mod Rare Akoyan Spear',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Huntress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Huntress Lightning Spear"/>
  <Tree activeSpec="1">
    <Spec title="Huntress" treeVersion="0_5" classId="8" classInternalId="8" ascendClassId="0" nodes="50459"/>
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
Tempest Pike
Akoyan Spear
Quality: 20
Implicits: 0
140% increased Physical Damage
Adds 16 to 32 Physical Damage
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
    id: 'poe2_spear_offhand_sacred_flame',
    title: 'PoE 2 1.0 — Lightning Spear with Sacred Flame in the off hand',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Huntress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Huntress Lightning Spear"/>
  <Tree activeSpec="1">
    <Spec title="Huntress" treeVersion="1_0" classId="8" classInternalId="8" ascendClassId="0" nodes="50459"/>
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
Tempest Pike
Akoyan Spear
Quality: 20
Implicits: 0
140% increased Physical Damage
Adds 16 to 32 Physical Damage
15% increased Attack Speed
    </Item>
    <Item id="2">
Rarity: UNIQUE
Sacred Flame
Shrine Sceptre
Implicits: 1
Grants Skill: Level 1 Purity of Fire
50% reduced Spirit
Gain 50% of Damage as Extra Fire Damage
Allies in your Presence Regenerate 2% of their Maximum Life per second
Allies in your Presence Gain 25% of Damage as Extra Fire Damage
Enemies in your Presence Resist Elemental Damage based on their Lowest Resistance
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
    id: 'poe2_staff_offhand_sacred_flame',
    title: 'PoE 2 1.0 — Dusk Vigil (Ashen Staff) suppresses invalid off-hand Sacred Flame Spirit, mods, and Purity of Fire',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Sorceress Dusk Vigil + Invalid Offhand Sacred Flame"/>
  <Tree activeSpec="1">
    <Spec title="Sorceress" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447"/>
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
Rarity: UNIQUE
Dusk Vigil
Ashen Staff
Implicits: 2
Grants Skill: Level 10 Firebolt
Grants Skill: Level 10 Ember Fusillade
Gain 40% of Damage as Extra Fire Damage
55% more Spell Damage
Gain 7 Life per enemy killed
25% increased Mana Regeneration Rate
Trigger Ember Fusillade Skill on casting a Spell
    </Item>
    <Item id="2">
Rarity: UNIQUE
Sacred Flame
Shrine Sceptre
Implicits: 1
Grants Skill: Level 1 Purity of Fire
50% reduced Spirit
Gain 50% of Damage as Extra Fire Damage
Allies in your Presence Regenerate 2% of their Maximum Life per second
Allies in your Presence Gain 25% of Damage as Extra Fire Damage
Enemies in your Presence Resist Elemental Damage based on their Lowest Resistance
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
    id: 'poe2_v027_searing_flame_fireball',
    title: 'PoE 2 1.0 — Lv.20 Fireball linked with Searing Flame III (60% hit damage, 2.5x ignite magnitude, #2946)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Searing Flame III Fireball"/>
  <Tree activeSpec="1">
    <Spec title="Sorceress" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,46213"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" variantId="Fireball" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemSearingFlameIII" skillId="SupportSearingFlamePlayerThree" nameSpec="Searing Flame III" variantId="SupportSearingFlameThree" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v027_ci_lowlife_reservation',
    title: 'PoE 2 1.0 — Chaos Inoculation with 25% life reservation reserves 1/0 life without triggering Low Life (#2960)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 CI Life Reservation"/>
  <Tree activeSpec="1">
    <Spec title="Sorceress" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,46213"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" variantId="Fireball" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="Maximum Life is 1
Immune to Chaos Damage and Bleeding
Reserves 25% of Life
100% increased Damage when on Low Life"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v027_quest_gembloom_charm_empty',
    title: 'PoE 2 1.0 — Gembloom Skull quest node (46213, +30 Spirit) & inactive Ruby Charm occupies 1 of 2 belt slots (+40 Spirit, #2970, #2958)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Quest Gembloom &amp; Charm"/>
  <Tree activeSpec="1">
    <Spec title="Ranger" treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,46213"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Ice Shot">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceShot" skillId="IceShotPlayer" nameSpec="Ice Shot" variantId="IceShot" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Ruby Charm
Implicits: 0
    </Item>
    <Item id="2">
Rarity: RARE
Test Bow
Warmonger Bow
Implicits: 0
    </Item>
    <Item id="3">
Rarity: NORMAL
Rawhide Belt
Implicits: 1
Has 2 Charm Slots
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="2"/>
      <Slot name="Belt" itemId="3"/>
      <Slot name="Charm 1" itemId="1" active="false"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="+40 to Spirit for each of your empty Charm slots"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v027_kurgals_leash_sniper',
    title: 'PoE 2 1.0 — Skeletal Sniper with Kurgal’s Leash grants Unholy Might on ordinary upstream XML (#2888)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Kurgal's Leash Sniper"/>
  <Tree activeSpec="1">
    <Spec title="Sorceress" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,46213,14354,55625"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Skeletal Sniper">
        <Gem gemId="Metadata/Items/Gems/SkillGemSkeletalSniper" skillId="SkeletalSniperPlayer" nameSpec="Skeletal Sniper" variantId="SkeletalSniper" level="10" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemKurgalsLeash" skillId="SupportKurgalsLeashPlayer" nameSpec="Kurgal's Leash" variantId="SupportKurgalsLeash" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_druid_volcano_fire_spell',
    title: 'PoE 2 — Lv.90 Druid Volcano (Fire Spell, 8% Base Crit) + Rare Resistance Ring',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Druid" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Druid Volcano"/>
  <Tree activeSpec="1">
    <Spec title="Druid" treeVersion="0_5" classId="11" classInternalId="11" ascendClassId="0" nodes="61525"/>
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
Ember Band
Ruby Ring
Implicits: 1
+25% to Fire Resistance
+65 to maximum Life
+25 to Strength
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_full_dps_dual_spell_sorc',
    title: 'PoE 2 — Full DPS: Lv.90 Sorceress Dual-Skill Spark + Comet Multi-Skill Aggregation',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Dual Spell Full DPS"/>
  <Tree activeSpec="1">
    <Spec title="Sorceress" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,4739,18845"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" count="1" enabled="true"/>
      </Skill>
      <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Comet">
        <Gem gemId="Metadata/Items/Gems/SkillGemComet" skillId="CometPlayer" nameSpec="Comet" variantId="Comet" level="20" quality="0" count="1" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_witch_chaos_essence_drain',
    title: 'PoE 2 — Lv.90 Witch Chaos Spell Essence Drain (Chaos [138, 257], 7% Base Crit)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Witch Essence Drain"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="0_5" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,4739,18845"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Essence Drain">
        <Gem gemId="Metadata/Items/Gems/SkillGemEssenceDrain" skillId="EssenceDrainPlayer" nameSpec="Essence Drain" variantId="EssenceDrain" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe1_ice_trap_shadow_cold',
    title: 'PoE 1 — Shadow Ice Trap + Cold Penetration + Added Cold + Controlled Destruction',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Ice Trap Cold"/>
  <Tree activeSpec="1">
    <Spec title="Shadow" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Ice Trap">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceTrap" skillId="IceTrap" nameSpec="Ice Trap" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportColdPenetration" skillId="SupportColdPenetration" nameSpec="Cold Penetration" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportAddedColdDamage" skillId="SupportAddedColdDamage" nameSpec="Added Cold Damage" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportControlledDestruction" skillId="SupportControlledDestruction" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_high_impact_mine_arc',
    title: 'PoE 1 — Shadow Arc + High-Impact Mine + Lightning Penetration + Added Lightning',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Arc High-Impact Mine"/>
  <Tree activeSpec="1">
    <Spec title="Shadow" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc Mine">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportHighImpactMine" skillId="SupportHighImpactMine" nameSpec="High-Impact Mine" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportLightningPenetration" skillId="SupportLightningPenetration" nameSpec="Lightning Penetration" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportAddedLightningDamage" skillId="SupportAddedLightningDamage" nameSpec="Added Lightning Damage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_essence_drain_chaos_spell',
    title: 'PoE 1 — Witch Essence Drain + Void Manipulation + Controlled Destruction + Swift Affliction + Despair',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Essence Drain Chaos"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Essence Drain">
        <Gem gemId="Metadata/Items/Gems/SkillGemEssenceDrain" skillId="EssenceDrain" nameSpec="Essence Drain" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportVoidManipulation" skillId="SupportVoidManipulation" nameSpec="Void Manipulation" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportControlledDestruction" skillId="SupportControlledDestruction" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportSwiftAffliction" skillId="SupportSwiftAffliction" nameSpec="Swift Affliction" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Curse">
        <Gem gemId="Metadata/Items/Gems/SkillGemDespair" skillId="Despair" nameSpec="Despair" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_ballista_totem_3x_full_dps',
    title: 'PoE 1 — Full DPS: 3x Ranger Lightning Arrow Ballista Totems + WED + Rare Imperial Bow',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: 3x Ballista Totem Full DPS"/>
  <Tree activeSpec="1">
    <Spec title="Ranger" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="3x LA Ballista">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrow" nameSpec="Lightning Arrow" level="20" quality="0" count="3" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportBallistaTotem" skillId="SupportBallistaTotem" nameSpec="Ballista Totem" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportWeaponElementalDamage" skillId="SupportWeaponElementalDamage" nameSpec="Elemental Damage with Attacks" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Tempest Bow
Imperial Bow
Quality: 20
Implicits: 1
24% increased Elemental Damage with Attack Skills
140% increased Physical Damage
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
    id: 'poe1_exquisite_blade_cyclone_impale',
    title: 'PoE 1 — Marauder 2H Exquisite Blade (+50% Crit Multi) Cyclone + Brutality + Impale + Melee Phys + Determination',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: 2H Sword Cyclone Impale"/>
  <Tree activeSpec="1">
    <Spec title="Marauder" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Cyclone Impale">
        <Gem gemId="Metadata/Items/Gems/SkillGemCyclone" skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportBrutality" skillId="SupportBrutality" nameSpec="Brutality" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportImpale" skillId="SupportImpale" nameSpec="Impale" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportMeleePhysicalDamage" skillId="SupportMeleePhysicalDamage" nameSpec="Melee Physical Damage" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Aura">
        <Gem gemId="Metadata/Items/Gems/SkillGemDetermination" skillId="Determination" nameSpec="Determination" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Starforged Edge
Exquisite Blade
Quality: 20
Implicits: 1
+50% to Global Critical Strike Multiplier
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
    id: 'poe1_alira_bandit_herald_ice_nova',
    title: 'PoE 1 — Shadow Alira Bandit (+15% Ele Res) + Ice Nova + Spell Echo + Inc Crit Dmg + Herald of Ice + Assassin\'s Mark',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="Alira" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Alira Crit Ice Nova"/>
  <Tree activeSpec="1">
    <Spec title="Shadow" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Ice Nova">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceNova" skillId="IceNova" nameSpec="Ice Nova" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportSpellEcho" skillId="SupportSpellEcho" nameSpec="Spell Echo" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportIncreasedCriticalDamage" skillId="SupportIncreasedCriticalDamage" nameSpec="Increased Critical Damage" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Herald &amp; Mark">
        <Gem gemId="Metadata/Items/Gems/SkillGemHeraldOfIce" skillId="HeraldOfIce" nameSpec="Herald of Ice" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemAssassinsMark" skillId="AssassinsMark" nameSpec="Assassin's Mark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="bandit" string="Alira"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_mercenary_crossbow_explosive_grenade',
    title: 'PoE 2 — Lv.90 Mercenary (8/8 Classes) Explosive Grenade (878% AM, 80% Phys->Fire) + Rare Bombard Crossbow',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Mercenary Crossbow Grenade"/>
  <Tree activeSpec="1">
    <Spec title="Mercenary" treeVersion="0_5" classId="9" classInternalId="9" ascendClassId="0" nodes="50986"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Explosive Grenade">
        <Gem gemId="Metadata/Items/Gems/SkillGemExplosiveGrenade" skillId="ExplosiveGrenadePlayer" nameSpec="Explosive Grenade" variantId="ExplosiveGrenade" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Hellfire Launcher
Bombard Crossbow
Quality: 20
Implicits: 0
140% increased Physical Damage
Adds 20 to 40 Physical Damage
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
    id: 'poe2_monk_quarterstaff_storm_wave',
    title: 'PoE 2 — Lv.90 Monk Storm Wave (343% AM, 80% Phys->Light) + Local-Mod Crackling Quarterstaff',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Monk Storm Wave"/>
  <Tree activeSpec="1">
    <Spec title="Monk" treeVersion="0_5" classId="10" classInternalId="10" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Storm Wave">
        <Gem gemId="Metadata/Items/Gems/SkillGemStormWave" skillId="StormWavePlayer" nameSpec="Storm Wave" variantId="StormWave" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Gale Pillar
Crackling Quarterstaff
Quality: 20
Implicits: 0
130% increased Physical Damage
Adds 18 to 34 Physical Damage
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
    id: 'poe2_sorc_arc_spell_crit_rings',
    title: 'PoE 2 — Lv.90 Sorceress Arc (Lightning [20, 386], 9% Base Crit) + Rare Rings & Spell Tree',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Sorc Arc"/>
  <Tree activeSpec="1">
    <Spec title="Sorceress" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,4739,18845"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="ArcPlayer" nameSpec="Arc" variantId="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Loop
Topaz Ring
Implicits: 1
+25% to Lightning Resistance
+80 to maximum Mana
+30 to Intelligence
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_warrior_shield_sunder_block',
    title: 'PoE 2 — Lv.90 Warrior Sunder (653% AM) + Rare Bandit Mace + Ancestor Tower Shield (Armour & Block)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Warrior Sunder &amp; Shield"/>
  <Tree activeSpec="1">
    <Spec title="Warrior" treeVersion="0_5" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Sunder">
        <Gem gemId="Metadata/Items/Gems/SkillGemSunder" skillId="SunderPlayer" nameSpec="Sunder" variantId="Sunder" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Earthbreaker
Bandit Mace
Quality: 20
Implicits: 0
140% increased Physical Damage
Adds 15 to 30 Physical Damage
15% increased Attack Speed
    </Item>
    <Item id="2">
Rarity: RARE
Iron Bastion
Ancestor Tower Shield
Quality: 20
Implicits: 0
+80 to maximum Life
80% increased Armour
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
  // ─── Phase 12 Benchmarks (66..75): +Gem Level / Quality / Empower / Socketed / PoE 2 +Skills ───
  {
    id: 'poe1_ashes_of_stars_arc_gem_level',
    title: 'PoE 1 — Lv.90 Witch Arc + Wrath + Ashes of the Stars (+1 All Skill Gems, +25% Quality)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Ashes of the Stars Arc"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="20" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Wrath">
        <Gem gemId="Metadata/Items/Gems/SkillGemWrath" skillId="Wrath" nameSpec="Wrath" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Ashes of the Stars
Onyx Amulet
Implicits: 1
+16 to all Attributes
+1 to Level of all Skill Gems
+25% to Quality of all Skill Gems
    </Item>
    <ItemSet id="1">
      <Slot name="Amulet" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_plus2_lightning_wand_empower_ball_lightning',
    title: 'PoE 1 — Lv.90 Witch Ball Lightning + Empower Lv.3 + +2 Wand (+1 Spell, +1 Lightning Spell)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: +2 Wand Empower Ball Lightning"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Ball Lightning">
        <Gem gemId="Metadata/Items/Gems/SkillGemBallLightning" skillId="BallLightning" nameSpec="Ball Lightning" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportEmpower" skillId="SupportEmpower" nameSpec="Empower" level="3" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Sceptre
Prophecy Wand
Implicits: 0
+1 to Level of all Spell Skill Gems
+1 to Level of all Lightning Spell Skill Gems
60% increased Spell Damage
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
    id: 'poe1_socketed_gems_chest_empower_spark',
    title: 'PoE 1 — Lv.90 Witch Spark + Empower Lv.3 in +1 Socketed Gems / +2 Socketed Support Chest (Lv.26 Spark)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: +3 Socketed Empower Spark"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="Spark" nameSpec="Spark" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportEmpower" skillId="SupportEmpower" nameSpec="Empower" level="3" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Arcane Shroud
Vaal Regalia
Quality: 20
Implicits: 0
+1 to Level of Socketed Gems
+2 to Level of Socketed Support Gems
+80 to maximum Life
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
    id: 'poe1_socketed_cold_helmet_ice_spear',
    title: 'PoE 1 — Lv.90 Shadow Ice Spear in +2 Socketed Cold Helmet + +1 Cold Spell Amulet (Lv.23)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: +2 Socketed Cold Ice Spear"/>
  <Tree activeSpec="1">
    <Spec title="Shadow" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Ice Spear">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceSpear" skillId="IceSpear" nameSpec="Ice Spear" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Frost Crown
Hubris Circlet
Quality: 20
Implicits: 0
+2 to Level of Socketed Cold Gems
+70 to maximum Life
    </Item>
    <Item id="2">
Rarity: RARE
Winter Pendant
Onyx Amulet
Implicits: 0
+1 to Level of all Cold Spell Skill Gems
    </Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
      <Slot name="Amulet" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_fireball_plus3_staff_ignite',
    title: 'PoE 1 — Lv.90 Witch Fireball + +3 Fire Staff (+2 Fire Spell, +1 All Skill Gems) Hit & Ignite',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: +3 Fireball Staff"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportCombustion" skillId="SupportCombustion" nameSpec="Combustion" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Pyre Spire
Eclipse Staff
Implicits: 0
+2 to Level of all Fire Spell Skill Gems
+1 to Level of all Skill Gems
80% increased Fire Damage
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
    id: 'poe1_aura_empower_plus2_helmet_wrath',
    title: 'PoE 1 — Lv.90 Templar Arc (Body) + Wrath & Empower Lv.3 in +2 Socketed Aura Helmet (Lv.24 Wrath)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: +2 Aura Helmet Empower Wrath"/>
  <Tree activeSpec="1">
    <Spec title="Templar" treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Wrath">
        <Gem gemId="Metadata/Items/Gems/SkillGemWrath" skillId="Wrath" nameSpec="Wrath" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportEmpower" skillId="SupportEmpower" nameSpec="Empower" level="3" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Archon Crown
Mind Cage
Quality: 20
Implicits: 0
+2 to Level of Socketed Aura Gems
+60 to maximum Life
    </Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_sorc_plus4_lightning_wand_spark',
    title: 'PoE 2 — Lv.90 Sorceress Spark Lv.20 + +4 Lightning Spell Skills Attuned Wand (Lv.24 Spark)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 +4 Lightning Wand Spark"/>
  <Tree activeSpec="1">
    <Spec title="Sorceress" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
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
Tempest Rod
Attuned Wand
Implicits: 0
+4 to Level of all Lightning Spell Skills
70% increased Spell Damage
18% increased Cast Speed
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
    id: 'poe2_witch_plus3_chaos_wand_essence_drain',
    title: 'PoE 2 — Lv.90 Witch Essence Drain Lv.20 + +3 Chaos Spell Skills Bone Wand (Lv.23)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 +3 Chaos Wand Essence Drain"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="0_5" classId="1" classInternalId="1" ascendClassId="0" nodes="54447"/>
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
Void Sceptre
Bone Wand
Implicits: 0
+3 to Level of all Chaos Spell Skills
60% increased Spell Damage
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
    id: 'poe2_ranger_plus3_projectile_bow_lightning_arrow',
    title: 'PoE 2 — Lv.90 Ranger Lightning Arrow Lv.20 + +3 Projectile Skills Composite Bow (Lv.23)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 +3 Projectile Bow Lightning Arrow"/>
  <Tree activeSpec="1">
    <Spec title="Ranger" treeVersion="0_5" classId="2" classInternalId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrowPlayer" nameSpec="Lightning Arrow" variantId="LightningArrow" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Stormstring
Composite Bow
Quality: 20
Implicits: 0
+3 to Level of all Projectile Skills
140% increased Physical Damage
18% increased Attack Speed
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
    id: 'poe2_monk_plus2_melee_quarterstaff_tempest_flurry',
    title: 'PoE 2 — Lv.90 Monk Tempest Flurry Lv.20 + +2 Melee Skills Crackling Quarterstaff (Lv.22)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 +2 Melee Quarterstaff Tempest Flurry"/>
  <Tree activeSpec="1">
    <Spec title="Monk" treeVersion="0_5" classId="10" classInternalId="10" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Tempest Flurry">
        <Gem gemId="Metadata/Items/Gems/SkillGemTempestFlurry" skillId="TempestFlurryPlayer" nameSpec="Tempest Flurry" variantId="TempestFlurry" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Thunder Pillar
Crackling Quarterstaff
Quality: 20
Implicits: 0
+2 to Level of all Melee Skills
130% increased Physical Damage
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
  // ─── Phase 13 Benchmarks (76..85): Rage, Enlighten, Tempest Shield Spell Block & PoE 2 0.5 Supports ───
  {
    id: 'poe1_rage_30_marauder_heavy_strike',
    title: 'PoE 1 — Lv.90 Marauder Heavy Strike + Rage Support (30 Rage = 30% more Attack Dmg) + Rare Vaal Axe',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Marauder 30 Rage Heavy Strike"/>
  <Tree activeSpec="1">
    <Spec title="Marauder" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Heavy Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemHeavyStrike" skillId="HeavyStrike" nameSpec="Heavy Strike" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportRage" skillId="SupportRage" nameSpec="Rage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Fury Cleaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
Adds 20 to 40 Physical Damage
18% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="multiplierRage" number="30"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_enlighten4_double_aura_mana',
    title: 'PoE 1 — Lv.90 Templar Arc + Wrath & Discipline linked to Enlighten Lv.4 (88% Mana Multiplier)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Enlighten Lv.4 Auras"/>
  <Tree activeSpec="1">
    <Spec title="Templar" treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Auras + Enlighten">
        <Gem gemId="Metadata/Items/Gems/SkillGemWrath" skillId="Wrath" nameSpec="Wrath" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemDiscipline" skillId="Discipline" nameSpec="Discipline" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportEnlighten" skillId="SupportEnlighten" nameSpec="Enlighten" level="4" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_enlighten_socketed_plus1_plus2_auras',
    title: 'PoE 1 — Lv.90 Witch Spark + Wrath & Zealotry + Enlighten Lv.3 in +1 Gems/+2 Support Chest (Enlighten Lv.6 = 80%)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: +3 Socketed Enlighten Auras"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="Spark" nameSpec="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Auras + Enlighten">
        <Gem gemId="Metadata/Items/Gems/SkillGemWrath" skillId="Wrath" nameSpec="Wrath" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemZealotry" skillId="Zealotry" nameSpec="Zealotry" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportEnlighten" skillId="SupportEnlighten" nameSpec="Enlighten" level="3" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Aura Shroud
Vaal Regalia
Quality: 20
Implicits: 0
+1 to Level of Socketed Gems
+2 to Level of Socketed Support Gems
+80 to maximum Life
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
    id: 'poe1_tempest_shield_spell_block_arc',
    title: 'PoE 1 — Lv.90 Witch Arc + Tempest Shield (+25% Spell Block, 25% Mana Res) + Titanium Spirit Shield',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Tempest Shield Spell Block"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Weapon 2" label="Tempest Shield">
        <Gem gemId="Metadata/Items/Gems/SkillGemTempestShield" skillId="TempestShield" nameSpec="Tempest Shield" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Aegis Shell
Titanium Spirit Shield
Quality: 20
Implicits: 0
+80 to maximum Energy Shield
60% increased Energy Shield
+12% Chance to Block Spell Damage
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
    id: 'poe1_glacial_cascade_hatred_conc_effect',
    title: 'PoE 1 — Lv.90 Shadow Glacial Cascade (100% Phys->Cold) + Concentrated Effect + Controlled Destruction + Hatred',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Glacial Cascade Hatred Conc Effect"/>
  <Tree activeSpec="1">
    <Spec title="Shadow" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Glacial Cascade">
        <Gem gemId="Metadata/Items/Gems/SkillGemGlacialCascade" skillId="GlacialCascade" nameSpec="Glacial Cascade" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportConcentratedEffect" skillId="SupportConcentratedEffect" nameSpec="Concentrated Effect" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportControlledDestruction" skillId="SupportControlledDestruction" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Hatred">
        <Gem gemId="Metadata/Items/Gems/SkillGemHatred" skillId="Hatred" nameSpec="Hatred" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_double_strike_rage20_impale_brutality',
    title: 'PoE 1 — Lv.90 Duelist Double Strike + Rage (20) + Brutality + Melee Phys + Impale + Rare Jewelled Foil',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Double Strike Rage Impale"/>
  <Tree activeSpec="1">
    <Spec title="Duelist" treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Double Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemDoubleStrike" skillId="DoubleStrike" nameSpec="Double Strike" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportRage" skillId="SupportRage" nameSpec="Rage" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportBrutality" skillId="SupportBrutality" nameSpec="Brutality" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportMeleePhysicalDamage" skillId="SupportMeleePhysicalDamage" nameSpec="Melee Physical Damage" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportImpale" skillId="SupportImpale" nameSpec="Impale" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Crimson Spike
Jewelled Foil
Quality: 20
Implicits: 1
+25% to Global Critical Strike Multiplier
150% increased Physical Damage
Adds 18 to 36 Physical Damage
20% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="multiplierRage" number="20"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_sorc_spark_controlled_destruction_rapid_casting',
    title: 'PoE 2 — Lv.90 Sorceress Spark + Controlled Destruction + Rapid Casting I + Elemental Focus',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Spark Multi-Supports"/>
  <Tree activeSpec="1">
    <Spec title="Sorceress" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemControlledDestructionSupport" skillId="SupportControlledDestructionPlayer" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemRapidCastingSupport" skillId="SupportRapidCastingPlayer" nameSpec="Rapid Casting I" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_warrior_rage_30_sunder_brutality_conc_area',
    title: 'PoE 2 — Lv.90 Warrior Sunder + Rage I (30 Rage) + Brutality I + Concentrated Area + Rare Bandit Mace',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Warrior 30 Rage Sunder"/>
  <Tree activeSpec="1">
    <Spec title="Warrior" treeVersion="0_5" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Sunder">
        <Gem gemId="Metadata/Items/Gems/SkillGemSunder" skillId="SunderPlayer" nameSpec="Sunder" variantId="Sunder" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemRageSupport" skillId="SupportRagePlayer" nameSpec="Rage I" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemBrutalitySupport" skillId="SupportBrutalityPlayer" nameSpec="Brutality I" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemConcentratedAreaSupport" skillId="SupportConcentratedAreaPlayer" nameSpec="Concentrated Area" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Rage Crusher
Bandit Mace
Quality: 20
Implicits: 0
140% increased Physical Damage
Adds 15 to 30 Physical Damage
15% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="multiplierRage" number="30"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_ranger_lightning_arrow_elemental_focus_rapid_attacks',
    title: 'PoE 2 — Lv.90 Ranger Lightning Arrow + Elemental Focus + Rapid Attacks I + Rare Composite Bow',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Ranger LA Supports"/>
  <Tree activeSpec="1">
    <Spec title="Ranger" treeVersion="0_5" classId="2" classInternalId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrowPlayer" nameSpec="Lightning Arrow" variantId="LightningArrow" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemRapidAttacksSupport" skillId="SupportRapidAttacksPlayer" nameSpec="Rapid Attacks I" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Gale Bow
Composite Bow
Quality: 20
Implicits: 0
140% increased Physical Damage
18% increased Attack Speed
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
    id: 'poe2_monk_ice_strike_elemental_focus_conc_area',
    title: 'PoE 2 — Lv.90 Monk Ice Strike + Elemental Focus + Concentrated Area + Rapid Attacks I + Crackling Quarterstaff',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Monk Ice Strike Supports"/>
  <Tree activeSpec="1">
    <Spec title="Monk" treeVersion="0_5" classId="10" classInternalId="10" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Ice Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceStrike" skillId="IceStrikePlayer" nameSpec="Ice Strike" variantId="IceStrike" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemConcentratedAreaSupport" skillId="SupportConcentratedAreaPlayer" nameSpec="Concentrated Area" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemRapidAttacksSupport" skillId="SupportRapidAttacksPlayer" nameSpec="Rapid Attacks I" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Frost Pillar
Crackling Quarterstaff
Quality: 20
Implicits: 0
130% increased Physical Damage
Adds 18 to 34 Physical Damage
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
  // ─── Phase 14 Benchmarks (86..100 — 100/100 MILESTONE!): Purity Auras, Fortify, Multi-Spec/ItemSet & PoE 2 Mastery ───
  {
    id: 'poe1_purity_of_elements_fire_max_res',
    title: 'PoE 1 — Lv.90 Marauder Purity of Elements (+34% All Res) + Purity of Fire (+41% Fire, +4% Max Fire = 79%)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Purity Max Fire Res"/>
  <Tree activeSpec="1">
    <Spec title="Marauder" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Heavy Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemHeavyStrike" skillId="HeavyStrike" nameSpec="Heavy Strike" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Purity Auras">
        <Gem gemId="Metadata/Items/Gems/SkillGemPurityOfElements" skillId="PurityOfElements" nameSpec="Purity of Elements" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemPurityOfFire" skillId="PurityOfFire" nameSpec="Purity of Fire" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Ember Mail
Glorious Plate
Quality: 20
Implicits: 0
+90 to maximum Life
+45% to Fire Resistance
+45% to Cold Resistance
+45% to Lightning Resistance
    </Item>
    <Item id="2">
Rarity: RARE
Ruby Loop
Ruby Ring
Implicits: 1
+30% to Fire Resistance
+40% to Fire Resistance
+40% to Cold Resistance
+40% to Lightning Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Iron Cleaver
Vaal Axe
Quality: 20
Implicits: 0
140% increased Physical Damage
15% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Ring 1" itemId="2"/>
      <Slot name="Weapon 1" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_fortify_20_marauder_earthshatter',
    title: 'PoE 1 — Lv.90 Marauder Earthshatter + Brutality + Melee Phys + 20 Fortification + Rare Vaal Axe',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Fortified Earthshatter"/>
  <Tree activeSpec="1">
    <Spec title="Marauder" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Earthshatter">
        <Gem gemId="Metadata/Items/Gems/SkillGemEarthshatter" skillId="Earthshatter" nameSpec="Earthshatter" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportBrutality" skillId="SupportBrutality" nameSpec="Brutality" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportMeleePhysicalDamage" skillId="SupportMeleePhysicalDamage" nameSpec="Melee Physical Damage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Quake Cleaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
Adds 20 to 40 Physical Damage
18% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="buffFortification" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_frost_blades_cold_pen_wed_claw',
    title: 'PoE 1 — Lv.90 Shadow Frost Blades (60% Phys->Cold) + WED + Cold Penetration + Added Cold + Imperial Claw',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Frost Blades Claw"/>
  <Tree activeSpec="1">
    <Spec title="Shadow" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Frost Blades">
        <Gem gemId="Metadata/Items/Gems/SkillGemFrostBlades" skillId="FrostBlades" nameSpec="Frost Blades" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportElementalDamageWithAttacks" skillId="SupportElementalDamageWithAttacks" nameSpec="Elemental Damage with Attacks" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportColdPenetration" skillId="SupportColdPenetration" nameSpec="Cold Penetration" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportAddedColdDamage" skillId="SupportAddedColdDamage" nameSpec="Added Cold Damage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Glacier Fang
Imperial Claw
Quality: 20
Implicits: 0
140% increased Physical Damage
Adds 18 to 34 Physical Damage
20% increased Attack Speed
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
    id: 'poe1_ethereal_knives_hatred_herald_ash_phys_spell',
    title: 'PoE 1 — Lv.90 Shadow Ethereal Knives (Pure Phys Spell) + Added Fire + Controlled Destruction + Hatred + Herald of Ash',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: EK Hatred Herald of Ash"/>
  <Tree activeSpec="1">
    <Spec title="Shadow" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Ethereal Knives">
        <Gem gemId="Metadata/Items/Gems/SkillGemEtherealKnives" skillId="EtherealKnives" nameSpec="Ethereal Knives" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportAddedFireDamage" skillId="SupportAddedFireDamage" nameSpec="Added Fire Damage" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportControlledDestruction" skillId="SupportControlledDestruction" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Auras">
        <Gem gemId="Metadata/Items/Gems/SkillGemHatred" skillId="Hatred" nameSpec="Hatred" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemHeraldOfAsh" skillId="HeraldOfAsh" nameSpec="Herald of Ash" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_split_arrow_brutality_vicious_impale_bow',
    title: 'PoE 1 — Lv.90 Ranger Split Arrow + Brutality + Vicious Projectiles + Impale + Rare Imperial Bow',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Split Arrow Impale Bow"/>
  <Tree activeSpec="1">
    <Spec title="Ranger" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Split Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemSplitArrow" skillId="SplitArrow" nameSpec="Split Arrow" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportBrutality" skillId="SupportBrutality" nameSpec="Brutality" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportViciousProjectiles" skillId="SupportViciousProjectiles" nameSpec="Vicious Projectiles" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportImpale" skillId="SupportImpale" nameSpec="Impale" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Steelstring
Imperial Bow
Quality: 20
Implicits: 0
150% increased Physical Damage
Adds 20 to 40 Physical Damage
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
    id: 'poe1_ground_slam_conc_brutality_melee_phys_mace',
    title: 'PoE 1 — Lv.90 Marauder Ground Slam + Concentrated Effect + Brutality + Melee Phys + Karui Maul',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Ground Slam Karui Maul"/>
  <Tree activeSpec="1">
    <Spec title="Marauder" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Ground Slam">
        <Gem gemId="Metadata/Items/Gems/SkillGemGroundSlam" skillId="GroundSlam" nameSpec="Ground Slam" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportConcentratedEffect" skillId="SupportConcentratedEffect" nameSpec="Concentrated Effect" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportBrutality" skillId="SupportBrutality" nameSpec="Brutality" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportMeleePhysicalDamage" skillId="SupportMeleePhysicalDamage" nameSpec="Melee Physical Damage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Titan Hammer
Karui Maul
Quality: 20
Implicits: 0
140% increased Physical Damage
Adds 20 to 40 Physical Damage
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
    id: 'poe1_bladefall_phys_to_light_wrath',
    title: 'PoE 1 — Lv.90 Witch Bladefall + Physical to Lightning + Lightning Penetration + Controlled Destruction + Wrath',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Bladefall Phys-to-Light"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Bladefall">
        <Gem gemId="Metadata/Items/Gems/SkillGemBladefall" skillId="Bladefall" nameSpec="Bladefall" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportPhysicalToLightning" skillId="SupportPhysicalToLightning" nameSpec="Physical to Lightning" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportLightningPenetration" skillId="SupportLightningPenetration" nameSpec="Lightning Penetration" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportControlledDestruction" skillId="SupportControlledDestruction" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Wrath">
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
    id: 'poe1_purity_of_ice_lightning_max_res_templar',
    title: 'PoE 1 — Lv.90 Templar Arc + Purity of Ice (+4% Max Cold) + Purity of Lightning (+4% Max Light) -> 79%/79% Res',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Purity Ice &amp; Lightning Max Res"/>
  <Tree activeSpec="1">
    <Spec title="Templar" treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Purities">
        <Gem gemId="Metadata/Items/Gems/SkillGemPurityOfIce" skillId="PurityOfIce" nameSpec="Purity of Ice" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemPurityOfLightning" skillId="PurityOfLightning" nameSpec="Purity of Lightning" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Band
Two-Stone Ring
Implicits: 1
+16% to Cold and Lightning Resistances
+45% to Cold Resistance
+45% to Lightning Resistance
    </Item>
    <Item id="2">
Rarity: RARE
Frost Belt
Leather Belt
Implicits: 1
+40 to maximum Life
+45% to Cold Resistance
+45% to Lightning Resistance
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
      <Slot name="Belt" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_multi_spec_multi_itemset_arc_empower',
    title: 'PoE 1 — Multi-Spec (<Tree activeSpec="2">) + Multi-ItemSet (<Items activeItemSet="2">) Arc + Empower Lv.4 + +1 Wand',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Multi-Spec &amp; Multi-ItemSet"/>
  <Tree activeSpec="2">
    <Spec title="Leveling" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
    <Spec title="Endgame" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,11420"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportEmpower" skillId="SupportEmpower" nameSpec="Empower" level="4" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="2">
    <Item id="1">
Rarity: RARE
Starter Twig
Driftwood Wand
Implicits: 0
20% increased Spell Damage
    </Item>
    <Item id="2">
Rarity: RARE
Endgame Rod
Prophecy Wand
Implicits: 0
+1 to Level of all Spell Skill Gems
70% increased Spell Damage
18% increased Cast Speed
    </Item>
    <ItemSet id="1" title="Leveling Gear">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
    <ItemSet id="2" title="Endgame Gear">
      <Slot name="Weapon 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_sorc_fireball_plus3_wand_supports',
    title: 'PoE 2 — Lv.90 Sorceress Fireball + Elemental Focus + Rapid Casting I + Controlled Destruction + +3 Fire Wand',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Fireball +3 Wand"/>
  <Tree activeSpec="1">
    <Spec title="Sorceress" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" variantId="Fireball" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemRapidCastingSupport" skillId="SupportRapidCastingPlayer" nameSpec="Rapid Casting I" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemControlledDestructionSupport" skillId="SupportControlledDestructionPlayer" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Cinder Rod
Attuned Wand
Implicits: 0
+3 to Level of all Fire Spell Skills
65% increased Spell Damage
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
    id: 'poe2_witch_ice_nova_plus3_cold_wand',
    title: 'PoE 2 — Lv.90 Witch Ice Nova + Controlled Destruction + Concentrated Area + Elemental Focus + +3 Cold Wand',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Ice Nova +3 Cold Wand"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="0_5" classId="1" classInternalId="1" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Ice Nova">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceNova" skillId="IceNovaPlayer" nameSpec="Ice Nova" variantId="IceNova" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemControlledDestructionSupport" skillId="SupportControlledDestructionPlayer" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemConcentratedAreaSupport" skillId="SupportConcentratedAreaPlayer" nameSpec="Concentrated Area" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Frost Sceptre
Bone Wand
Implicits: 0
+3 to Level of all Cold Spell Skills
55% increased Spell Damage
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
    id: 'poe2_huntress_lightning_spear_plus2_proj_supports',
    title: 'PoE 2 — Lv.90 Huntress Lightning Spear + Elemental Focus + Rapid Attacks I + +2 Projectile Akoyan Spear',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Huntress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Huntress +2 Lightning Spear"/>
  <Tree activeSpec="1">
    <Spec title="Huntress" treeVersion="0_5" classId="8" classInternalId="8" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Lightning Spear">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningSpear" skillId="LightningSpearPlayer" nameSpec="Lightning Spear" variantId="LightningSpear" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemRapidAttacksSupport" skillId="SupportRapidAttacksPlayer" nameSpec="Rapid Attacks I" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Lance
Akoyan Spear
Quality: 20
Implicits: 0
+2 to Level of all Projectile Skills
130% increased Physical Damage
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
    id: 'poe2_mercenary_explosive_grenade_conc_ele_focus',
    title: 'PoE 2 — Lv.90 Mercenary Explosive Grenade + Concentrated Area + Elemental Focus + Rare Bombard Crossbow',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Mercenary Grenade Supports"/>
  <Tree activeSpec="1">
    <Spec title="Mercenary" treeVersion="0_5" classId="9" classInternalId="9" ascendClassId="0" nodes="50986"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Explosive Grenade">
        <Gem gemId="Metadata/Items/Gems/SkillGemExplosiveGrenade" skillId="ExplosiveGrenadePlayer" nameSpec="Explosive Grenade" variantId="ExplosiveGrenade" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemConcentratedAreaSupport" skillId="SupportConcentratedAreaPlayer" nameSpec="Concentrated Area" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Siege Repeater
Bombard Crossbow
Quality: 20
Implicits: 0
140% increased Physical Damage
Adds 15 to 30 Physical Damage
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
    id: 'poe2_druid_volcano_plus3_fire_wand_supports',
    title: 'PoE 2 — Lv.90 Druid Volcano + Elemental Focus + Concentrated Area + Controlled Destruction + +3 Fire Wand',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Druid" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Druid Volcano +3 Wand"/>
  <Tree activeSpec="1">
    <Spec title="Druid" treeVersion="0_5" classId="11" classInternalId="11" ascendClassId="0" nodes="61525"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Volcano">
        <Gem gemId="Metadata/Items/Gems/SkillGemVolcano" skillId="VolcanoPlayer" nameSpec="Volcano" variantId="Volcano" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemConcentratedAreaSupport" skillId="SupportConcentratedAreaPlayer" nameSpec="Concentrated Area" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemControlledDestructionSupport" skillId="SupportControlledDestructionPlayer" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Magma Wand
Attuned Wand
Implicits: 0
+3 to Level of all Fire Spell Skills
60% increased Spell Damage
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
    id: 'poe2_warrior_volcanic_fissure_rage30_plus2_melee',
    title: 'PoE 2 — #100 Milestone: Lv.90 Warrior Volcanic Fissure + 30 Rage + Conc Area + Rapid Attacks I + +2 Melee Sledge',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle #100: PoE2 Warrior Volcanic Fissure"/>
  <Tree activeSpec="1">
    <Spec title="Warrior" treeVersion="0_5" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Volcanic Fissure">
        <Gem gemId="Metadata/Items/Gems/SkillGemVolcanicFissure" skillId="VolcanicFissurePlayer" nameSpec="Volcanic Fissure" variantId="VolcanicFissure" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemRageSupport" skillId="SupportRagePlayer" nameSpec="Rage I" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemConcentratedAreaSupport" skillId="SupportConcentratedAreaPlayer" nameSpec="Concentrated Area" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemRapidAttacksSupport" skillId="SupportRapidAttacksPlayer" nameSpec="Rapid Attacks I" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Volcanic Crusher
Aberrant Sledge
Quality: 20
Implicits: 0
+2 to Level of all Melee Skills
130% increased Physical Damage
Adds 20 to 40 Physical Damage
15% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="multiplierRage" number="30"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  // ─── Phase 15 Benchmarks (101..105): Inquisitor Inevitable Judgement, +All Max Res, Multi-SkillSet, Eldritch Battery & PoE 2 Archmage +4 Wand ───
  {
    id: 'poe1_inquisitor_inevitable_judgement_crit_arc',
    title: 'PoE 1 — Lv.90 Templar Inquisitor (Righteous Providence + Inevitable Judgement) Crit Arc vs Pinnacle Boss',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="Inquisitor" mainSocketGroup="1" buildName="Oracle: Inquisitor Inevitable Judgement"/>
  <Tree activeSpec="1">
    <Spec title="Inquisitor" treeVersion="3_30" classId="5" ascendClassId="1" nodes="61525,61871,662,53884,37486,48214"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportIncreasedCriticalDamage" skillId="SupportIncreasedCriticalDamage" nameSpec="Increased Critical Damage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Judgement Rod
Prophecy Wand
Implicits: 0
100% increased Critical Strike Chance for Spells
+35% to Global Critical Strike Multiplier
60% increased Spell Damage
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
    id: 'poe1_all_max_ele_res_brass_dome_marauder',
    title: 'PoE 1 — Lv.90 Marauder +5% to all maximum Elemental Resistances (80%/80%/80% Capped Ele Res)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: +5% All Max Ele Res"/>
  <Tree activeSpec="1">
    <Spec title="Marauder" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Heavy Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemHeavyStrike" skillId="HeavyStrike" nameSpec="Heavy Strike" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Bastion Plate
Glorious Plate
Quality: 20
Implicits: 0
+5% to all maximum Elemental Resistances
+100 to maximum Life
+45% to Fire Resistance
+45% to Cold Resistance
+45% to Lightning Resistance
    </Item>
    <Item id="2">
Rarity: RARE
Prism Loop
Prismatic Ring
Implicits: 0
+45% to Fire Resistance
+45% to Cold Resistance
+45% to Lightning Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Bastion Ring
Prismatic Ring
Implicits: 0
+50% to Fire Resistance
+50% to Cold Resistance
+50% to Lightning Resistance
    </Item>
    <Item id="4">
Rarity: RARE
Iron Cleaver
Vaal Axe
Quality: 20
Implicits: 0
140% increased Physical Damage
15% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Ring 1" itemId="2"/>
      <Slot name="Ring 2" itemId="3"/>
      <Slot name="Weapon 1" itemId="4"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_multi_skillset_arc_fireball_xml',
    title: 'PoE 1 — Lv.90 Witch Multi-SkillSet XML (<Skills activeSkillSet="2">: Set 1 Arc -> Active Set 2 Fireball)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Multi-SkillSet XML"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="2" defaultGemQuality="0">
    <SkillSet id="1" title="Clear">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
    <SkillSet id="2" title="Boss">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportCombustion" skillId="SupportCombustion" nameSpec="Combustion" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_eldritch_battery_mom_witch_es',
    title: 'PoE 1 — Lv.90 Witch Eldritch Battery Keystone + High-ES Vaal Regalia + Arc',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Eldritch Battery Witch"/>
  <Tree activeSpec="1">
    <Spec title="Witch EB" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57226,21678,32210,8948,38176,49651,5296,33310,56075"/>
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
Eldritch Shroud
Vaal Regalia
Quality: 20
Implicits: 0
+120 to maximum Energy Shield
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
    id: 'poe2_sorc_archmage_spark_plus4_wand_rapid_casting',
    title: 'PoE 2 — Lv.90 Sorceress Archmage (100 Spirit) Spark + Elemental Focus + Rapid Casting I + +4 Lightning Wand',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Archmage +4 Wand Spark"/>
  <Tree activeSpec="1">
    <Spec title="Sorceress" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemRapidCastingSupport" skillId="SupportRapidCastingPlayer" nameSpec="Rapid Casting I" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Archmage">
        <Gem gemId="Metadata/Items/Gems/SkillGemArchmage" skillId="ArchmagePlayer" nameSpec="Archmage" variantId="Archmage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Stormcaller
Attuned Wand
Implicits: 0
+4 to Level of all Lightning Spell Skills
80% increased Spell Damage
+150 to maximum Mana
    </Item>
    <Item id="2">
Rarity: RARE
Mind Vestment
Hexer's Robe
Implicits: 0
+200 to maximum Mana
+100 to Spirit
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  // ─── Phase 16 Benchmarks (106..110): Berserker, Slayer Overwhelm, Iron Will, Necromancer SRS & PoE 2 Frenzy Bow ───
  {
    id: 'poe1_berserker_aspect_of_carnage_crave_the_slaughter_rage30',
    title: 'PoE 1 — Lv.90 Marauder Berserker (Aspect of Carnage + Crave the Slaughter + 30 Rage) Heavy Strike',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="Berserker" mainSocketGroup="1" buildName="Oracle: Berserker Carnage + Crave"/>
  <Tree activeSpec="1">
    <Spec title="Berserker" treeVersion="3_30" classId="1" ascendClassId="2" nodes="47175,29294,63673,59920,63583,24528"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Heavy Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemHeavyStrike" skillId="HeavyStrike" nameSpec="Heavy Strike" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportRage" skillId="SupportRage" nameSpec="Rage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Carnage Cleaver
Vaal Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
Adds 20 to 40 Physical Damage
18% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="multiplierRage" number="30"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_slayer_overwhelm_8pct_base_crit_cyclone',
    title: 'PoE 1 — Lv.90 Duelist Slayer (Overwhelm 8% Base Weapon Crit) Crit Cyclone + Vaal Axe',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="Slayer" mainSocketGroup="1" buildName="Oracle: Slayer Overwhelm 8% Base Crit"/>
  <Tree activeSpec="1">
    <Spec title="Slayer" treeVersion="3_30" classId="4" ascendClassId="1" nodes="50986,33795,61393,17315"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Cyclone">
        <Gem gemId="Metadata/Items/Gems/SkillGemCyclone" skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportBrutality" skillId="SupportBrutality" nameSpec="Brutality" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportIncreasedCriticalDamage" skillId="SupportIncreasedCriticalDamage" nameSpec="Increased Critical Damage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Slayer Chopper
Vaal Axe
Quality: 20
Implicits: 0
160% increased Physical Damage
Adds 20 to 40 Physical Damage
18% increased Attack Speed
    </Item>
    <Item id="2">
Rarity: RARE
Precision Loop
Diamond Ring
Implicits: 1
25% increased Global Critical Strike Chance
+400 to Accuracy Rating
+30% to Global Critical Strike Multiplier
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Ring 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_iron_will_strength_stacking_marauder_arc',
    title: 'PoE 1 — Lv.90 Marauder Iron Will Keystone (Strength-Stacking Spell Damage) + Arc',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Iron Will Strength Stacker"/>
  <Tree activeSpec="1">
    <Spec title="Iron Will" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175,31628,9511,23881,26523,44606,50862,15405,33740,46910,50288"/>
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
Titan Sash
Heavy Belt
Implicits: 1
+35 to Strength
+55 to Strength
+80 to maximum Life
    </Item>
    <Item id="2">
Rarity: RARE
Brute Amulet
Amber Amulet
Implicits: 1
+30 to Strength
+55 to Strength
+30 to all Attributes
    </Item>
    <Item id="3">
Rarity: RARE
Titan Ring
Ruby Ring
Implicits: 0
+55 to Strength
+30 to all Attributes
    </Item>
    <ItemSet id="1">
      <Slot name="Belt" itemId="1"/>
      <Slot name="Amulet" itemId="2"/>
      <Slot name="Ring 1" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_necromancer_mindless_aggression_srs_20',
    title: 'PoE 1 — Lv.90 Witch Necromancer (Mindless Aggression 10% More Minion Dmg) + 20x SRS Full DPS + Wrath',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="Necromancer" mainSocketGroup="1" buildName="Oracle: Necromancer Mindless Aggression SRS"/>
  <Tree activeSpec="1">
    <Spec title="Necromancer" treeVersion="3_30" classId="3" ascendClassId="3" nodes="54447,60791,26298,54159"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" includeInFullDPS="true" slot="Body Armour" label="SRS">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonRagingSpirit" skillId="SummonRagingSpirit" nameSpec="Summon Raging Spirit" level="20" quality="0" enabled="true" count="20"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportMinionDamage" skillId="SupportMinionDamage" nameSpec="Minion Damage" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Wrath">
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
    id: 'poe2_ranger_lightning_arrow_frenzy3_plus3_bow_supports',
    title: 'PoE 2 — Lv.90 Ranger Lightning Arrow + Elemental Focus + Rapid Attacks I + +3 Projectile Bow + Onslaught',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Ranger LA +3 Bow Onslaught"/>
  <Tree activeSpec="1">
    <Spec title="Ranger" treeVersion="0_5" classId="2" classInternalId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrowPlayer" nameSpec="Lightning Arrow" variantId="LightningArrow" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemRapidAttacksSupport" skillId="SupportRapidAttacksPlayer" nameSpec="Rapid Attacks I" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Tempest Arc
Composite Bow
Quality: 20
Implicits: 0
+3 to Level of all Projectile Skills
150% increased Physical Damage
Adds 20 to 40 Physical Damage
20% increased Attack Speed
    </Item>
    <Item id="2">
Rarity: RARE
Hawk Eye
Emerald Ring
Implicits: 0
+300 to Accuracy Rating
25% increased Lightning Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Ring 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="buffOnslaught" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  // ─── Phase 17 Benchmarks (111..115 — 3 codex-ais Orchestrated Workers): Juggernaut Unbreakable, Trickster Escape Artist/Polymath, Flat Base Crit & PoE 2 Monk Onslaught ───
  {
    id: 'poe1_juggernaut_unbreakable_double_body_armour',
    title: 'PoE 1 — Lv.90 Marauder Juggernaut (Unbreakable: Body Armour Doubled) + Glorious Plate + Heavy Strike',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="Juggernaut" mainSocketGroup="1" buildName="Oracle: Juggernaut Unbreakable"/>
  <Tree activeSpec="1">
    <Spec title="Juggernaut" treeVersion="3_30" classId="1" ascendClassId="1" nodes="47175,17765,51998,53816"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Heavy Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemHeavyStrike" skillId="HeavyStrike" nameSpec="Heavy Strike" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Titan Plate
Glorious Plate
Quality: 20
Implicits: 0
+400 to Armour
100% increased Armour
+100 to maximum Life
    </Item>
    <Item id="2">
Rarity: RARE
Jugg Axe
Vaal Axe
Quality: 20
Implicits: 0
140% increased Physical Damage
15% increased Attack Speed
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
    id: 'poe1_trickster_escape_artist_evasion_es',
    title: 'PoE 1 — Lv.90 Shadow Trickster (Escape Artist: Body Evasion -> ES & Helmet ES -> Evasion) + Ice Spear',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="Trickster" mainSocketGroup="1" buildName="Oracle: Trickster Escape Artist"/>
  <Tree activeSpec="1">
    <Spec title="Trickster" treeVersion="3_30" classId="6" ascendClassId="2" nodes="44683,55236,19587,29825"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Ice Spear">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceSpear" skillId="IceSpear" nameSpec="Ice Spear" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Shadow Garb
Assassin's Garb
Quality: 20
Implicits: 0
+400 to Evasion Rating
100% increased Evasion Rating
+90 to maximum Life
    </Item>
    <Item id="2">
Rarity: RARE
Phantom Circlet
Hubris Circlet
Quality: 20
Implicits: 0
+80 to maximum Energy Shield
80% increased Energy Shield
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
    id: 'poe1_flat_base_crit_body_armour_arc',
    title: 'PoE 1 — Lv.90 Witch Arc + Flat +2% Base Crit Chance + Spell Crit Wand',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Flat +2% Base Crit Arc"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportIncreasedCriticalDamage" skillId="SupportIncreasedCriticalDamage" nameSpec="Increased Critical Damage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Crit Shroud
Vaal Regalia
Quality: 20
Implicits: 0
+2% to Critical Strike Chance
+90 to maximum Life
    </Item>
    <Item id="2">
Rarity: RARE
Spark Rod
Prophecy Wand
Implicits: 0
100% increased Critical Strike Chance for Spells
+30% to Global Critical Strike Multiplier
50% increased Spell Damage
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
    id: 'poe1_trickster_polymath_spark_wand',
    title: 'PoE 1 — Lv.90 Shadow Trickster (Polymath Ascendancy) Spark + Elemental Focus + Controlled Destruction',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="Trickster" mainSocketGroup="1" buildName="Oracle: Trickster Polymath Spark"/>
  <Tree activeSpec="1">
    <Spec title="Trickster" treeVersion="3_30" classId="6" ascendClassId="2" nodes="44683,55236,13219,55867"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="Spark" nameSpec="Spark" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportElementalFocus" skillId="SupportElementalFocus" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportControlledDestruction" skillId="SupportControlledDestruction" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Wand
Prophecy Wand
Implicits: 0
+1 to Level of all Lightning Spell Skill Gems
70% increased Spell Damage
16% increased Cast Speed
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
    id: 'poe2_monk_tempest_flurry_onslaught_plus2_quarterstaff',
    title: 'PoE 2 — Lv.90 Monk Tempest Flurry + Elemental Focus + Rapid Attacks I + +2 Melee Quarterstaff + Onslaught',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Monk Tempest Flurry Onslaught"/>
  <Tree activeSpec="1">
    <Spec title="Monk" treeVersion="0_5" classId="10" classInternalId="10" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Tempest Flurry">
        <Gem gemId="Metadata/Items/Gems/SkillGemTempestFlurry" skillId="TempestFlurryPlayer" nameSpec="Tempest Flurry" variantId="TempestFlurry" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemRapidAttacksSupport" skillId="SupportRapidAttacksPlayer" nameSpec="Rapid Attacks I" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Gale Pillar
Crackling Quarterstaff
Quality: 20
Implicits: 0
+2 to Level of all Melee Skills
140% increased Physical Damage
Adds 18 to 34 Physical Damage
18% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="buffOnslaught" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  // ─── Phase 18 Benchmarks (116..120 — 120/120 MILESTONE!): Aura Effect, Curse Effect, Ele Conversion Chain & PoE 2 Comet Archmage ───
  {
    id: 'poe1_aura_effect_50_wrath_discipline_arc',
    title: 'PoE 1 — Lv.90 Witch Arc + Wrath & Discipline + 50% increased Non-Curse Aura Effect',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: 50% Aura Effect Wrath Discipline"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Gloves" label="Auras">
        <Gem gemId="Metadata/Items/Gems/SkillGemWrath" skillId="Wrath" nameSpec="Wrath" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemDiscipline" skillId="Discipline" nameSpec="Discipline" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Aura Vestment
Vaal Regalia
Quality: 20
Implicits: 0
50% increased effect of Non-Curse Auras from your Skills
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
    id: 'poe1_curse_effect_50_conductivity_arc',
    title: 'PoE 1 — Lv.90 Witch Arc + Conductivity + 50% increased Curse Effect (-54% Enemy Light Res)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: 50% Curse Effect Conductivity"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Gloves" label="Conductivity">
        <Gem gemId="Metadata/Items/Gems/SkillGemConductivity" skillId="Conductivity" nameSpec="Conductivity" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Hex Talisman
Onyx Amulet
Implicits: 0
50% increased Effect of your Curses
    </Item>
    <ItemSet id="1">
      <Slot name="Amulet" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_lightning_to_cold_to_fire_conversion_arc',
    title: 'PoE 1 — Lv.90 Witch Arc + 40% Lightning->Cold + 50% Cold->Fire Conversion Chain',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Light to Cold to Fire Conversion"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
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
Brotherhood Band
Two-Stone Ring
Implicits: 0
40% of Lightning Damage Converted to Cold Damage
40% increased Cold Damage
    </Item>
    <Item id="2">
Rarity: RARE
Pyre Band
Two-Stone Ring
Implicits: 0
50% of Cold Damage Converted to Fire Damage
40% increased Fire Damage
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
    id: 'poe1_aura_effect_40_determination_armour_marauder',
    title: 'PoE 1 — Lv.90 Marauder Determination + 40% Non-Curse Aura Effect + Glorious Plate Armour Scaling',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: 40% Aura Effect Determination"/>
  <Tree activeSpec="1">
    <Spec title="Marauder" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Heavy Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemHeavyStrike" skillId="HeavyStrike" nameSpec="Heavy Strike" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Gloves" label="Determination">
        <Gem gemId="Metadata/Items/Gems/SkillGemDetermination" skillId="Determination" nameSpec="Determination" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Fortress Plate
Glorious Plate
Quality: 20
Implicits: 0
40% increased effect of Non-Curse Auras from your Skills
+300 to Armour
+90 to maximum Life
    </Item>
    <Item id="2">
Rarity: RARE
Iron Axe
Vaal Axe
Quality: 20
Implicits: 0
140% increased Physical Damage
15% increased Attack Speed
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
    id: 'poe2_sorc_comet_plus4_cold_wand_archmage',
    title: 'PoE 2 — #120 Milestone: Lv.90 Sorceress Comet + Archmage + Conc Area + Controlled Destruction + +4 Cold Wand',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle #120: PoE2 Archmage Comet +4 Wand"/>
  <Tree activeSpec="1">
    <Spec title="Sorceress" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Comet">
        <Gem gemId="Metadata/Items/Gems/SkillGemComet" skillId="CometPlayer" nameSpec="Comet" variantId="Comet" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemConcentratedAreaSupport" skillId="SupportConcentratedAreaPlayer" nameSpec="Concentrated Area" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemControlledDestructionSupport" skillId="SupportControlledDestructionPlayer" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Archmage">
        <Gem gemId="Metadata/Items/Gems/SkillGemArchmage" skillId="ArchmagePlayer" nameSpec="Archmage" variantId="Archmage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Glacier Rod
Attuned Wand
Implicits: 0
+4 to Level of all Cold Spell Skills
80% increased Spell Damage
+150 to maximum Mana
    </Item>
    <Item id="2">
Rarity: RARE
Archmage Garb
Hexer's Robe
Implicits: 0
+200 to maximum Mana
+100 to Spirit
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  // ─── Phase 19 Benchmarks (121..125 — 125/125 MILESTONE!): Charge Scaling, Attribute Stacking, Flat PDR & PoE 2 Essence Drain ───
  {
    id: 'poe1_power_charge_scaling_void_battery_arc',
    title: 'PoE 1 — Lv.90 Witch Arc + 6 Power Charges + 25% Spell Dmg & +10% Crit Multi per Power Charge',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: 6 Power Charge Scaling Arc"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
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
Charge Sceptre
Prophecy Wand
Implicits: 0
+3 to Maximum Power Charges
25% increased Spell Damage per Power Charge
+10% to Critical Strike Multiplier per Power Charge
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="usePowerCharges" boolean="true"/>
      <Input name="powerCharges" number="6"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_int_stacking_spell_damage_witch_arc',
    title: 'PoE 1 — Lv.90 Witch Arc + 1% increased Spell Damage per 10 Intelligence + High-Int Gear',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Int Stacking Spell Damage Arc"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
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
Mind Rod
Prophecy Wand
Implicits: 0
1% increased Spell Damage per 10 Intelligence
+50 to Intelligence
    </Item>
    <Item id="2">
Rarity: RARE
Savants Talisman
Lapis Amulet
Implicits: 1
+30 to Intelligence
+80 to Intelligence
+60 to maximum Energy Shield
    </Item>
    <Item id="3">
Rarity: RARE
Scholar Garb
Vaal Regalia
Quality: 20
Implicits: 0
+80 to Intelligence
+90 to maximum Energy Shield
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Amulet" itemId="2"/>
      <Slot name="Body Armour" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_additional_pdr_chest_marauder',
    title: 'PoE 1 — Lv.90 Marauder Heavy Strike + +8% additional Physical Damage Reduction Glorious Plate',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Additional PDR Glorious Plate"/>
  <Tree activeSpec="1">
    <Spec title="Marauder" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Heavy Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemHeavyStrike" skillId="HeavyStrike" nameSpec="Heavy Strike" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Bulwark Plate
Glorious Plate
Quality: 20
Implicits: 0
+8% additional Physical Damage Reduction
+100 to maximum Life
    </Item>
    <Item id="2">
Rarity: RARE
Iron Axe
Vaal Axe
Quality: 20
Implicits: 0
140% increased Physical Damage
15% increased Attack Speed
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
    id: 'poe1_frenzy_charge_scaling_ranger_la',
    title: 'PoE 1 — Lv.90 Ranger Lightning Arrow + 5 Frenzy Charges + 10% increased Damage per Frenzy Charge',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: 5 Frenzy Charge Scaling LA"/>
  <Tree activeSpec="1">
    <Spec title="Ranger" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrow" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportElementalDamageWithAttacks" skillId="SupportElementalDamageWithAttacks" nameSpec="Elemental Damage with Attacks" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Gale Bow
Imperial Bow
Quality: 20
Implicits: 0
140% increased Physical Damage
16% increased Attack Speed
+2 to Maximum Frenzy Charges
10% increased Damage per Frenzy Charge
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="useFrenzyCharges" boolean="true"/>
      <Input name="frenzyCharges" number="5"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_witch_essence_drain_plus4_chaos_wand_supports',
    title: 'PoE 2 — #125 Milestone: Lv.90 Witch Essence Drain + Controlled Destruction + Rapid Casting I + +4 Chaos Wand',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle #125: PoE2 Essence Drain +4 Chaos Wand"/>
  <Tree activeSpec="1">
    <Spec title="Witch" treeVersion="0_5" classId="1" classInternalId="1" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Essence Drain">
        <Gem gemId="Metadata/Items/Gems/SkillGemEssenceDrain" skillId="EssenceDrainPlayer" nameSpec="Essence Drain" variantId="EssenceDrain" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemControlledDestructionSupport" skillId="SupportControlledDestructionPlayer" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemRapidCastingSupport" skillId="SupportRapidCastingPlayer" nameSpec="Rapid Casting I" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Blight Rod
Bone Wand
Implicits: 0
+4 to Level of all Chaos Spell Skills
70% increased Spell Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  // ─── Phase 20 Benchmarks (126..130 — 130/130 MILESTONE!): Hierophant, Occultist, Champion & PoE 2 Archmage Volcano ───
  {
    id: 'poe1_hierophant_sanctuary_of_thought_mana_es',
    title: 'PoE 1 — Lv.90 Hierophant Sanctuary of Thought (20% Max Mana as Extra ES) + Divine Guidance (Transfiguration of Mind)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="Hierophant" mainSocketGroup="1" buildName="Oracle: Hierophant Sanctuary of Thought"/>
  <Tree activeSpec="1">
    <Spec title="Hierophant" treeVersion="3_30" classId="5" ascendClassId="2" nodes="61525,30940,11046,922,29994,29026"/>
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
Archon Robe
Vaal Regalia
Quality: 20
Implicits: 0
+160 to maximum Mana
+80 to maximum Energy Shield
    </Item>
    <Item id="2">
Rarity: RARE
Mind Pendant
Lapis Amulet
Implicits: 1
+30 to Intelligence
+120 to maximum Mana
+50 to Intelligence
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Amulet" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_hierophant_conviction_of_power_min_charges',
    title: 'PoE 1 — Lv.90 Hierophant Conviction of Power (+4 Min Power & Endurance Charges Active Without Config Toggle)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="Hierophant" mainSocketGroup="1" buildName="Oracle: Hierophant Conviction of Power"/>
  <Tree activeSpec="1">
    <Spec title="Hierophant" treeVersion="3_30" classId="5" ascendClassId="2" nodes="61525,30940,22637,25651"/>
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
    id: 'poe1_occultist_void_beacon_profane_bloom_ice_nova',
    title: 'PoE 1 — Lv.90 Witch Occultist Void Beacon (-20% Cold/Chaos Res) + Profane Bloom + Ice Nova + Frostbite',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="Occultist" mainSocketGroup="1" buildName="Oracle: Occultist Void Beacon Frostbite"/>
  <Tree activeSpec="1">
    <Spec title="Occultist" treeVersion="3_30" classId="3" ascendClassId="1" nodes="54447,18378,32417,27096,31984,37127"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Ice Nova">
        <Gem gemId="Metadata/Items/Gems/SkillGemIceNova" skillId="IceNova" nameSpec="Ice Nova" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Gloves" label="Frostbite">
        <Gem gemId="Metadata/Items/Gems/SkillGemFrostbite" skillId="Frostbite" nameSpec="Frostbite" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_champion_inspirational_worthy_foe_determination',
    title: 'PoE 1 — Lv.90 Duelist Champion Inspirational (35% Aura Effect) + Worthy Foe (Taunt +15% Dmg Taken & Cannot Evade) + Determination',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="Champion" mainSocketGroup="1" buildName="Oracle: Champion Inspirational Worthy Foe"/>
  <Tree activeSpec="1">
    <Spec title="Champion" treeVersion="3_30" classId="4" ascendClassId="3" nodes="50986,24984,25111,11412,6982,56967"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Heavy Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemHeavyStrike" skillId="HeavyStrike" nameSpec="Heavy Strike" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Gloves" label="Determination">
        <Gem gemId="Metadata/Items/Gems/SkillGemDetermination" skillId="Determination" nameSpec="Determination" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Vanguard Plate
Glorious Plate
Quality: 20
Implicits: 0
+90 to maximum Life
    </Item>
    <Item id="2">
Rarity: RARE
Steel Cleaver
Vaal Axe
Quality: 20
Implicits: 0
140% increased Physical Damage
15% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="conditionEnemyTaunted" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_milestone_130_druid_volcano_archmage_plus4_fire_wand',
    title: 'PoE 2 — #130 Milestone: Lv.90 Druid Volcano + Archmage + Elemental Focus + Conc Area + Controlled Destruction + +4 Fire Wand',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Druid" ascendClassName="None" mainSocketGroup="1" buildName="Oracle #130: PoE2 Druid Archmage Volcano"/>
  <Tree activeSpec="1">
    <Spec title="Druid" treeVersion="0_5" classId="11" classInternalId="11" ascendClassId="0" nodes="61525"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Volcano">
        <Gem gemId="Metadata/Items/Gems/SkillGemVolcano" skillId="VolcanoPlayer" nameSpec="Volcano" variantId="Volcano" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemConcentratedAreaSupport" skillId="SupportConcentratedAreaPlayer" nameSpec="Concentrated Area" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemControlledDestructionSupport" skillId="SupportControlledDestructionPlayer" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Archmage">
        <Gem gemId="Metadata/Items/Gems/SkillGemArchmage" skillId="ArchmagePlayer" nameSpec="Archmage" variantId="Archmage" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Magma Rod
Attuned Wand
Implicits: 0
+4 to Level of all Fire Spell Skills
80% increased Spell Damage
+150 to maximum Mana
    </Item>
    <Item id="2">
Rarity: RARE
Archmage Vestment
Hexer's Robe
Implicits: 0
+200 to maximum Mana
+100 to Spirit
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_warrior_bringer_of_rain_dual_2h_mace',
    title: 'PoE 2 — Regression: Lv.90 Warrior The Bringer of Rain (祭礼之雨) Dual-Wield 2H Maces + Disabled Body Armour',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Regression: PoE2 The Bringer of Rain Dual-Wield 2H Maces"/>
  <Tree activeSpec="1">
    <Spec title="Warrior" treeVersion="0_5" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Volcanic Fissure">
        <Gem gemId="Metadata/Items/Gems/SkillGemVolcanicFissure" skillId="VolcanicFissurePlayer" nameSpec="Volcanic Fissure" variantId="VolcanicFissure" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
The Bringer of Rain
Decorated Helm
Quality: 20
Implicits: 0
700% increased Armour and Evasion
+250 to Accuracy Rating
100% increased Critical Hit Chance
45 Life Regeneration per second
Can't use Body Armour
You can wield Two-Handed Axes, Maces and Swords in one hand
This item gains bonuses from Socketed Items as though it was a Body Armour
    </Item>
    <Item id="2">
Rarity: RARE
Titan Maul Alpha
Aberrant Sledge
Quality: 20
Implicits: 0
120% increased Physical Damage
15% increased Attack Speed
    </Item>
    <Item id="3">
Rarity: RARE
Titan Maul Beta
Cultist Greathammer
Quality: 20
Implicits: 0
140% increased Physical Damage
20% increased Attack Speed
    </Item>
    <Item id="4">
Rarity: RARE
Disabled Chest
Iron Cuirass
Quality: 20
Implicits: 0
+200 to maximum Life
+40% to Fire Resistance
    </Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
      <Slot name="Weapon 2" itemId="3"/>
      <Slot name="Body Armour" itemId="4"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  // Wave 6H Layer-2 Golden Snapshots (8 new mechanism benchmarks verified against upstream PoB1/PoB2 LuaJIT)
  {
    id: 'poe2_titan_hulking_form_small_str',
    title: 'PoE 2 — Titan Hulking Form scaling dedicated small Strength (+8/+12) passives',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="Titan" mainSocketGroup="1" buildName="Oracle: PoE2 Titan Hulking Form Small Str"/>
  <Tree activeSpec="1">
    <Spec title="Titan" treeVersion="0_5" classId="6" classInternalId="6" ascendClassId="1" nodes="47175,32534,19424,60634,27418,30115,38646,23570,41031,54232,16168,25374,45969,28510,10247,28370,63526,48635,21755,54127,54282,52125,2847,34813,7218"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Volcanic Fissure">
        <Gem gemId="Metadata/Items/Gems/SkillGemVolcanicFissure" skillId="VolcanicFissurePlayer" nameSpec="Volcanic Fissure" variantId="VolcanicFissure" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Titan Maul
Cultist Greathammer
Quality: 20
Implicits: 0
120% increased Physical Damage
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
    id: 'poe2_crossbow_additional_bolt_instant_reload',
    title: 'PoE 2 — Mercenary Crossbow Loads an additional bolt + 20% chance not to consume bolt',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Crossbow Additional Bolt"/>
  <Tree activeSpec="1">
    <Spec title="Merc" treeVersion="0_5" classId="9" classInternalId="9" ascendClassId="0" nodes="50986"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Explosive Shot">
        <Gem gemId="Metadata/Items/Gem/SkillGemExplosiveShot" skillId="ExplosiveShotAmmoPlayer" nameSpec="Explosive Shot" variantId="ExplosiveShot" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Bolt Striker
Siege Crossbow
Quality: 20
Implicits: 0
100% increased Physical Damage
Loads an additional bolt
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="20% chance for Crossbow Attacks to not consume a bolt"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_grenade_repeating_explosives',
    title: 'PoE 2 — Mercenary Explosive Grenade + Repeating Explosives (15% activate twice)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Repeating Explosives"/>
  <Tree activeSpec="1">
    <Spec title="Merc" treeVersion="0_5" classId="9" classInternalId="9" ascendClassId="0" nodes="50986,59915,7741,42500,59881,54417,49657,63526,48635,21755,54127,54282,52125,2847,55802,3717,35653,65468"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Explosive Grenade">
        <Gem gemId="Metadata/Items/Gem/SkillGemExplosiveGrenade" skillId="ExplosiveGrenadePlayer" nameSpec="Explosive Grenade" variantId="ExplosiveGrenade" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Grenade Launcher
Siege Crossbow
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
  {
    id: 'poe1_lacerate_haemorrhage_q20_bleed',
    title: 'PoE 1 — Lacerate of Haemorrhage Lv.20 Q20 Additive MORE Bleeding Damage',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Lacerate Haemorrhage Q20"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Lacerate">
        <Gem gemId="Metadata/Items/Gems/SkillGemLacerate" skillId="LacerateAltY" variantId="LacerateAltY" nameSpec="Lacerate of Haemorrhage" level="20" quality="20" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Blood Cleaver
Siege Axe
Quality: 20
Implicits: 0
150% increased Physical Damage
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
    id: 'poe1_dual_wield_per_hand_crit',
    title: 'PoE 1 — Dual-Wielding Different Local Crit Bases (Ambusher Dagger + Siege Axe)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Dual Wield Per-Hand Crit"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/>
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
Crit Fang
Ambusher
Quality: 20
Implicits: 1
30% increased Global Critical Strike Chance
120% increased Physical Damage
30% increased Critical Strike Chance
    </Item>
    <Item id="2">
Rarity: RARE
Heavy Foil
Jewelled Foil
Quality: 20
Implicits: 1
+25% to Global Critical Strike Multiplier
120% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_additional_poison_chance',
    title: 'PoE 1 — Viper Strike + 40% Additional Poison Chance (Poison Mastery / Graft)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Additional Poison Chance"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Viper Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemViperStrike" skillId="ViperStrike" nameSpec="Viper Strike" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Venom Fang
Imperial Claw
Quality: 20
Implicits: 0
120% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="40% chance to inflict an additional Poison on the same Target when you inflict Poison"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_punishment_curse_low_life',
    title: 'PoE 1 — Punishment Curse Lv.20 on Low Life Enemy + Arc Lv.20',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Punishment Low Life"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Punishment">
        <Gem gemId="Metadata/Items/Gems/SkillGemPunishment" skillId="Punishment" variantId="Punishment" nameSpec="Punishment" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="conditionEnemyLowLife" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_focused_channelling_cyclone',
    title: 'PoE 1 — Cyclone + Focused Channelling Support Lv.20 (3s ChannellingTime)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Focused Channelling Cyclone"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Cyclone">
        <Gem gemId="Metadata/Items/Gems/SkillGemCyclone" skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemFocusedChannelling" skillId="SupportFocusedChannelling" variantId="SupportFocusedChannelling" nameSpec="Focused Channelling" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Channelling Axe
Vaal Axe
Quality: 20
Implicits: 0
120% increased Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="multiplierChannelling" number="3"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  ...POE2_EXPANSION_BENCHMARKS,
  ...WAVE2_EXPANSION_BENCHMARKS,
  ...V032_ORACLE_BENCHMARKS,
  beastCompanionBenchmark(V032_ORACLE_BENCHMARKS.find(b =>
    b.id === 'poe2_v034_spirit_companion_ancestral_bond')!.xml, campaignNodes),
  ...POE1_TAIL_BENCHMARKS,
  normalizedModifierGolden('poe1_trilingual_arc_armour_more_less', 'poe1', false, [{ slot: 'Body Armour', text: `Rarity: RARE
Test Guard
Plate Vest
Quality: 0
Implicits: 0
增加 85% 該裝備的護甲
+100 最大生命
+35% 火焰抗性` }], '法术伤害总增 40%\n20% 更少閃電傷害'),
  normalizedModifierGolden('poe1_trilingual_ground_slam_more_less', 'poe1', true, [{ slot: 'Weapon 1', text: `Rarity: RARE
Test Axe
Vaal Axe
Quality: 0
Implicits: 0
物理伤害提高 100%` }], "近战伤害总增 100%\n20% 更少範圍傷害\nYour Hits can't be Evaded\nNever deal Critical Strikes"),
  normalizedModifierGolden('poe2_trilingual_spell_levels_critical_extra_rune', 'poe2', false, [
    { slot: 'Weapon 1', text: `Rarity: RARE
Test Wand
Attuned Wand
Quality: 0
Implicits: 0
所有法術技能等級 +3
增加 40% 法術暴擊傷害加成
获得相当于伤害 15% 的所有元素额外伤害` },
    { slot: 'Gloves', text: `Rarity: RARE
Test Wraps
Linen Wraps
Quality: 0
Sockets: S
Implicits: 1
{rune}8% increased Cast Speed
镶嵌的物品效果提高 100%` },
  ], '法术伤害总增 30%\n20% 更少投射物傷害'),
  normalizedModifierGolden('poe2_trilingual_attack_critical_more_less', 'poe2', true, [{ slot: 'Weapon 1', text: `Rarity: RARE
Test Staff
Gothic Quarterstaff
Quality: 0
Implicits: 0
增加 120% 該裝備的物理傷害
攻击伤害的暴击伤害加成提高 40%` }], '近战伤害总增 100%\n20% 更少冰冷傷害'),
];

// Connected passive allocations exercise upstream Timeless LUTs without custom stat overrides.
ORACLE_BENCHMARKS.push(
  {
    id: "poe1-timeless-militant-faith-devotion-lut",
    title: "PoE 1 — Militant Faith: classic LUT, Dominus and two Devotion modifiers",
    game: 'poe1',
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Templar" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="5" ascendClassId="0" nodes="61525,26196,10575,15064,494,6712,11730,13164,19732,37999,29199,31931,44908,35556,39916,20228,58402,17735,27564,14151,63965,63306,15631,36949,10031,40766,41251,55993,29061,60472,23027,26270,46897,35958,40508"><Sockets><Socket nodeId="26196" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Militant Faith
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Carved to glorify 4096 new faithful converted by High Templar Dominus
+1% to all Elemental Resistances per 10 Devotion
4% increased Elemental Damage per 10 Devotion
Passives in radius are Conquered by the Templars
Historic
</Item><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding>`,
  },
  {
    id: "poe1-timeless-glorious-vanity-r2-lut",
    title: "PoE 1 — Glorious Vanity: variable rolls, Might of the Vaal and Corrupted Soul",
    game: 'poe1',
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,36634,4397,7388,651,739,4854,7688,34098,60398,31875,36542,37569,57264,13009,1957,33296,23215,54954,46340,15081,22062"><Sockets><Socket nodeId="36634" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Glorious Vanity
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Bathed in the blood of 1337 sacrificed in the name of Doryani
Passives in radius are Conquered by the Vaal
Historic
</Item><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding>`,
  },
  {
    id: "poe1-timeless-abyss-tecrod-r2-lut",
    title: "PoE 1 — Festering Vengeance: Tecrod socket replacements and additions",
    game: 'poe1',
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,26725,5233,6446,864,2219,861,4918,62429,63723,59928,63282,29353,44202,23027,60472,26270,64210,7444,36678,42760,55332,14021,7938,4397,36542,37569,57264,10221,50422,44967,15631,31931,15064,29199,10575,58402,17735,13009,60398,31875,61388,44922,10851,64238,44268"><Sockets><Socket nodeId="26725" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Festering Vengeance
Murderous Eye Jewel
Limited to: 1 Historic
Implicits: 0
Subjugating 1337 souls in the thrall of Tecrod
Passives affected are Conquered by the Abyssal
Historic
</Item><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding>`,
  },
  {
    id: "poe1-timeless-abyss-zorath-r2-lut",
    title: "PoE 1 — Reclaimed Malevolence: Zorath path and Elementalist ascendancy",
    game: 'poe1',
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="Elementalist" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="2" nodes="54447,26725,57264,37569,36542,4397,7938,14021,55332,42760,36678,7444,64210,26270,60472,23027,44202,29353,63282,59928,63723,62429,61259,37114,16023"><Sockets><Socket nodeId="26725" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Reclaimed Malevolence
Assembled Eye Jewel
Limited to: 1 Historic
Implicits: 0
Binding 1337 souls to phylacteries to sustain Zorath
Passives affected are Conquered by the Abyssal
Historic
</Item><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding>`,
  },
);

// Focused kernel benchmarks: capture with the live upstream LuaJIT runner.
function kernelMechanismGolden(
  id: string, game: GameId, title: string, className: string, classId: number,
  nodes: string, skill: string, skillId: string, customMods: string,
  items: Array<{ slot: string; text: string }> = [], ascendancy = 'None', configInputs = '',
): OracleBenchmarkCase {
  const poe2 = game === 'poe2';
  const root = poe2 ? 'PathOfBuilding2' : 'PathOfBuilding';
  const gemId = skillId === 'SummonSkeletalWarriors' ? 'SkeletalWarrior' : skillId;
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return { id, game, title, xml: `<${root}>
<Build level="90" targetVersion="${poe2 ? '0_1' : '3_0'}" className="${className}" ascendClassName="${ascendancy}" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="${poe2 ? '0_5' : '3_30'}" classId="${classId}" ascendClassId="${ascendancy === 'None' ? 0 : 1}" nodes="${nodes}"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour" set1="true" set2="true">
<Gem gemId="Metadata/Items/Gems/SkillGem${gemId}" skillId="${skillId}${poe2 ? 'Player' : ''}" nameSpec="${skill}" level="20" quality="0" enabled="true"/>
</Skill></SkillSet></Skills>
<Items activeItemSet="1">${items.map((item, index) => `<Item id="${index + 1}">
${item.text}
</Item>`).join('\n')}
<ItemSet id="1">${items.map((item, index) => `<Slot name="${item.slot}" itemId="${index + 1}"/>`).join('')}</ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="${escape(customMods)}"/>${configInputs}</ConfigSet></Config>
</${root}>` };
}
const KERNEL_BOW = { slot: 'Weapon 1', text: 'Rarity: RARE\nConversion Probe\nRecurve Bow\nImplicits: 0' };
const KERNEL_MAUL = { slot: 'Weapon 1', text: 'Rarity: RARE\nStrength Probe\nDriftwood Maul\nImplicits: 0' };
const PHYSICAL_EHP_PROBE = '<Input name="enemyIsBoss" string="None"/><Input name="enemyPhysicalDamage" number="1000"/>' +
  '<Input name="enemyLightningDamage" number="0"/><Input name="enemyColdDamage" number="0"/>' +
  '<Input name="enemyFireDamage" number="0"/><Input name="enemyChaosDamage" number="0"/>' +
  '<Input name="enemyCritChance" number="0"/><Input name="enemyDamageType" string="Spell"/>';
ORACLE_BENCHMARKS.push(
  kernelMechanismGolden('poe1_ehp_consumed_ward_block_recovery', 'poe1',
    'PoE 1 — Consumed Ward with finite life recovery on block', 'Witch', 3, '54447', 'Fireball', 'Fireball',
    '+2000 to maximum Life\n+1200 to Ward\n+40% Chance to Block Spell Damage\nRecover 30 Life when you Block',
    [], 'None', PHYSICAL_EHP_PROBE),
  kernelMechanismGolden('poe1_ehp_lucky_block_recovery', 'poe1',
    'PoE 1 — Lucky block with finite life recovery', 'Witch', 3, '54447', 'Fireball', 'Fireball',
    '+2000 to maximum Life\n+40% Chance to Block Spell Damage\nChance to Block is Lucky\nRecover 30 Life when you Block',
    [], 'None', PHYSICAL_EHP_PROBE),
  kernelMechanismGolden('poe2_ehp_spell_evasion', 'poe2',
    'PoE 2 — Spell hits use evasion', 'Witch', 1, '54447', 'Bone Cage', 'BoneCage',
    '+2000 to maximum Life\n+10000 to Evasion Rating', [], 'None', PHYSICAL_EHP_PROBE),
  kernelMechanismGolden('poe1_kernel_f1_cross_attribute_per_stat', 'poe1',
    'PoE 1 — Cross-attribute Intelligence to Strength two-pass evaluation',
    'Witch', 3, '54447', 'Fireball', 'Fireball',
    '+100 to Intelligence\n+1 to Strength per 10 Intelligence'),
  kernelMechanismGolden('poe2_kernel_f3a_global_conversion_single_pass', 'poe2',
    'PoE 2 — Global Physical to Lightning does not chain into global Cold conversion',
    'Witch', 1, '54447', 'Bone Cage', 'BoneCage',
    '50% of Physical Damage Converted to Lightning Damage\n100% of Lightning Damage Converted to Cold Damage\n100% increased Cold Damage'),
  kernelMechanismGolden('poe2_kernel_f3b_skill_then_global_conversion', 'poe2',
    'PoE 2 — Innate Lightning Arrow conversion followed by global Lightning to Cold',
    'Ranger', 2, '50459', 'Lightning Arrow', 'LightningArrow',
    '100% of Lightning Damage Converted to Cold Damage\n100% increased Cold Damage', [KERNEL_BOW]),
  kernelMechanismGolden('poe2_kernel_f4_incoming_evade_deflection', 'poe2',
    'PoE 2 — Incoming evasion and evasion-derived Deflection Rating',
    'Ranger', 2, '50459', 'Lightning Arrow', 'LightningArrow',
    '+10000 to Evasion Rating\nGain Deflection Rating equal to 50% of Evasion Rating\n100% increased Deflection Rating', [KERNEL_BOW]),
  kernelMechanismGolden('poe1_kernel_f6_undeniable_iron_fortress', 'poe1',
    'PoE 1 — Undeniable Strength/Accuracy cadence with The Iron Fortress',
    'Marauder', 1, '47175,17765,32115,44297', 'Heavy Strike', 'HeavyStrike', '+1000 to Strength',
    [KERNEL_MAUL, { slot: 'Body Armour', text: `Rarity: UNIQUE
The Iron Fortress
Crusader Plate
Implicits: 0
+1% Chance to Block Attack Damage per 50 Strength
Chance to Block Spell Damage is Unlucky
+120 to Strength
90% increased Armour
10% reduced Movement Speed
Strength's Damage Bonus instead grants 3% increased Melee Physical Damage per 10 Strength` }], 'Juggernaut'),
  kernelMechanismGolden('poe1_kernel_f3_directional_conversion_history', 'poe1',
    'PoE 1 — Directional conversion retains Physical and Lightning history',
    'Marauder', 1, '47175', 'Heavy Strike', 'HeavyStrike',
    '50% of Physical Damage Converted to Lightning Damage\n100% of Lightning Damage Converted to Cold Damage\n100% increased Lightning Damage', [KERNEL_MAUL]),
  kernelMechanismGolden('poe2_kernel_minion_global_conversion_single_pass', 'poe2',
    'PoE 2 — Skeletal Warrior global conversion is simultaneous and non-chaining',
    'Witch', 1, '54447', 'Skeletal Warrior', 'SummonSkeletalWarriors',
    // Even endpoints isolate conversion from unrelated final-hit rounding.
    'Minions deal 1 to 1 additional Physical Damage\nMinions have 50% of Physical Damage Converted to Lightning Damage\nMinions have 100% of Lightning Damage Converted to Cold Damage'),
  kernelMechanismGolden('poe1_kernel_elemental_extra_fire_nonchaos_extra_chaos', 'poe1',
    'PoE 1 — Arc elemental extra Fire never sources itself and non-chaos extra Chaos is unconditional',
    'Witch', 3, '54447', 'Arc', 'Arc',
    'Gain 50% of Elemental Damage as Extra Fire Damage\nGain 20% of Non-Chaos Damage as Extra Chaos Damage'),
  kernelMechanismGolden('poe1_kernel_ambidexterity_alternating_dual_wield', 'poe1',
    'PoE 1 — Alternating dual-wield MainHandDamage and OffHandSpeed (Ambidexterity)',
    'Ranger', 2, '50459', 'Frost Blades', 'FrostBlades',
    "60% increased Attack Damage with Main Hand\n30% increased Attack Speed with Off Hand\nYour Hits can't be Evaded",
    [
      { slot: 'Weapon 1', text: 'Rarity: RARE\nMain Claw\nImperial Claw\nImplicits: 0' },
      { slot: 'Weapon 2', text: 'Rarity: RARE\nOff Claw\nImperial Claw\nImplicits: 0' },
    ]),
  kernelMechanismGolden('poe2_kernel_feathered_fletching_arrow_speed', 'poe2',
    'PoE 2 — Feathered Fletching applies Projectile Speed to Bow Hit Damage while excluding Arrow Speed',
    'Ranger', 2, '50459', 'Lightning Arrow', 'LightningArrow',
    'Increases and Reductions to Projectile Speed also apply to Damage with Bows\n50% increased Projectile Speed\n40% increased Arrow Speed',
    [KERNEL_BOW]),
  {
    id: 'poe1_nested_large_medium_small_cluster_sockets',
    title: 'PoE 1 — 3-Tier Nested Cluster Jewels (Large 32763 -> Medium 6910 -> Small 18436 + Sub-Socket Cobalt 33753)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Nested Large-Medium-Small Cluster"/>
  <Tree activeSpec="1">
    <Spec title="Nested Cluster" treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683,45272,8640,45838,4011,28012,59252,59606,1461,6797,23334,32763,65824,65826,6910,65829,65830,65831,33753,65834,65808,65811,18436,65817,65792,65796">
      <Sockets>
        <Socket nodeId="32763" itemId="1"/>
        <Socket nodeId="6910" itemId="2"/>
        <Socket nodeId="18436" itemId="3"/>
        <Socket nodeId="33753" itemId="4"/>
      </Sockets>
    </Spec>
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
Storm Large
Large Cluster Jewel
Cluster Jewel Skill: affliction_lightning_damage
Cluster Jewel Node Count: 8
Implicits: 3
{crafted}Adds 8 Passive Skills
{crafted}2 Added Passive Skills are Jewel Sockets
{crafted}Added Small Passive Skills grant: 12% increased Lightning Damage
1 Added Passive Skill is Storm Drinker
1 Added Passive Skill is Prismatic Heart
    </Item>
    <Item id="2">
Rarity: RARE
Pain Medium
Medium Cluster Jewel
Cluster Jewel Skill: affliction_critical_chance
Cluster Jewel Node Count: 4
Implicits: 3
{crafted}Adds 4 Passive Skills
{crafted}1 Added Passive Skill is a Jewel Socket
{crafted}Added Small Passive Skills grant: 15% increased Critical Strike Chance
1 Added Passive Skill is Basics of Pain
    </Item>
    <Item id="3">
Rarity: RARE
Vital Small
Small Cluster Jewel
Cluster Jewel Skill: affliction_maximum_life
Cluster Jewel Node Count: 2
Implicits: 2
{crafted}Adds 2 Passive Skills
{crafted}Added Small Passive Skills grant: 4% increased maximum Life
1 Added Passive Skill is Fettle
    </Item>
    <Item id="4">
Rarity: RARE
Spark Eye
Cobalt Jewel
Implicits: 0
+30 to maximum Life
16% increased Spell Damage
+12% to Fire Resistance
    </Item>
    <ItemSet id="1"/>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_decree_of_loyalty_life_to_armour',
    title: 'PoE 2 — Decree of Loyalty (Life->2x Armour per Chaos Res above 0% + Defend with 175% Armour while Have ES)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Decree of Loyalty"/>
  <Tree activeSpec="1">
    <Spec title="Tree" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Comet">
        <Gem gemId="Metadata/Items/Gems/SkillGemComet" skillId="CometPlayer" nameSpec="Comet" variantId="Comet" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Decree of Loyalty
Ancient Mail
Quality: 0
Armour: 420
Energy Shield: 160
Implicits: 0
+5% to Maximum Chaos Resistance
Convert 1% of maximum Life to twice as much Armour per 1% Chaos Resistance above 0%
Defend with 175% of Armour while you have Energy Shield
Damage over Time cannot bypass your Energy Shield
    </Item>
    <Item id="2">
Rarity: RARE
Chaos Signet
Amethyst Ring
Implicits: 0
+60% to Chaos Resistance
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Ring 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionHaveEnergyShield" boolean="true"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_cross_weapon_set_sigil_of_power',
    title: 'PoE 2 — Cross-Weapon-Set Sigil of Power (WS2 Chiming Staff +6 Spell Levels buffing WS1 Comet at 4 Stages)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Cross-Weapon-Set Sigil of Power"/>
  <Tree activeSpec="1">
    <Spec title="Tree" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="false" label="Comet WS1">
        <Gem gemId="Metadata/Items/Gems/SkillGemComet" skillId="CometPlayer" nameSpec="Comet" variantId="Comet" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" slot="Weapon 1 Swap" source="Item:2:WS2 Chiming Staff, Chiming Staff" set1="false" set2="true" label="Sigil of Power WS2">
        <Gem skillId="SigilOfPowerPlayer" nameSpec="Sigil of Power" level="18" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
WS1 Wand
Siphoning Wand
ItemLevel: 81
Quality: 0
Implicits: 0
+2 to Level of all Spell Skills
    </Item>
    <Item id="2">
Rarity: RARE
WS2 Chiming Staff
Chiming Staff
ItemLevel: 81
Quality: 0
Implicits: 1
Grants Skill: Level 18 Sigil of Power
+6 to Level of all Spell Skills
    </Item>
    <Item id="3">
Rarity: RARE
Scholar Band
Sapphire Ring
ItemLevel: 81
Quality: 0
Implicits: 0
+200 to Intelligence
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 1 Swap" itemId="2"/>
      <Slot name="Ring 1" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="sigilOfPowerStages" number="4"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe1_winterweave_self_chill',
    title: 'PoE 1 — Winterweave Reverse-Chill (conditionChilled +30% Action Speed)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Winterweave Self-Chill"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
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
Winterweave
Coral Ring
Implicits: 0
The Effect of Chill on you is reversed
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionChilled" boolean="true"/><Input name="conditionChilledEffect" number="30"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_multilink_gloves_essence',
    title: 'PoE 1 — Multi-Link Shaper/Essence Gloves (Faster Attacks + Horror Crit + Attack/Cast Speed + Proj Damage)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Multi-Link Gloves"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Gloves" label="Tornado Shot">
        <Gem gemId="Metadata/Items/Gems/SkillGemTornadoShot" skillId="TornadoShot" nameSpec="Tornado Shot" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Bow
Spine Bow
Quality: 0
Implicits: 0
Adds 80 to 160 Physical Damage
    </Item>
    <Item id="2">
Rarity: RARE
Horror Shaper Gloves
Slink Gloves
Quality: 0
Implicits: 0
Socketed Gems are Supported by Level 20 Faster Attacks
Socketed Gems have +3.5% Critical Strike Chance
Socketed Gems have 16% increased Attack and Cast Speed
Socketed Gems deal 20% increased Projectile Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Gloves" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_omniscience_reduced_attrs',
    title: 'PoE 1 — Crystallised Omniscience w/ Multi-Attributes & 10% reduced Attributes (Single Penalty)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Omniscience Reduced Attrs"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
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
Crystallised Omniscience
Onyx Amulet
Implicits: 1
+16 to all Attributes
Modifiers to Attributes instead apply to Omniscience
+1% to all Elemental Resistances per 15 Omniscience
Penetrate 1% Elemental Resistances per 15 Omniscience
    </Item>
    <Item id="2">
Rarity: RARE
Omni Chest
Astral Plate
Implicits: 0
+600 to Dexterity
+20 to Strength and Intelligence
10% reduced Attributes
    </Item>
    <ItemSet id="1">
      <Slot name="Amulet" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_sierran_self_chill',
    title: 'PoE 2 — Sierran Inheritance Reverse-Chill (conditionChilled +30% Action Speed)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Sierran Self-Chill"/>
  <Tree activeSpec="1">
    <Spec title="Tree" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="false" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Sierran Inheritance
Marabout Garb
Implicits: 0
The Effect of Chill on you is reversed
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionChilled" boolean="true"/><Input name="conditionChilledEffect" number="30"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_fox_idol_bonded_quality',
    title: 'PoE 2 — Fox Idol Bonded (+5% to Quality of all Skills) on Non-Shaman Flameblast',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Fox Idol Bonded Quality"/>
  <Tree activeSpec="1">
    <Spec title="Tree" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="false" label="Flameblast">
        <Gem gemId="Metadata/Items/Gems/SkillGemFlameblast" skillId="FlameblastPlayer" nameSpec="Flameblast" variantId="Flameblast" level="20" quality="20" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Idol Robe
Silk Robe
Sockets: S
Rune: Fox Idol
Implicits: 2
{rune}Idols socketed in this item gain the benefits of their Bonded modifiers
{rune}Bonded: +5% to Quality of all Skills
    </Item>
    <Item id="2">
Rarity: RARE
Quality Amulet
Gold Amulet
Implicits: 0
+5% to Quality of all Skills
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Amulet" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_panther_idol_vs_non_idol_bonded',
    title: 'PoE 2 — Panther Idol (+8% Chaos Res) vs Non-Idol Emergent Possibility (+13% Chaos Res Stays Locked)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Panther Idol Bonded Provenance"/>
  <Tree activeSpec="1">
    <Spec title="Tree" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="false" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Mixed Augment Robe
Silk Robe
Sockets: S S
Rune: Panther Idol
Rune: Emergent Possibility
Implicits: 2
{rune}Bonded: +8% to Chaos Resistance
{rune}Bonded: +13% to Chaos Resistance
Idols socketed in this item gain the benefits of their Bonded modifiers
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
    id: 'poe2_self_chill_move_speed',
    title: 'PoE 2 — Reverse-Chill Action Speed on Cast Speed & Movement Speed (+30% ActionSpeed, No Armour Penalty)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 Self-Chill Movement Speed"/>
  <Tree activeSpec="1">
    <Spec title="Tree" treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="false" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Reverse Chill Ring
Gold Ring
Implicits: 0
The Effect of Chill on you is reversed
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionChilled" boolean="true"/><Input name="conditionChilledEffect" number="30"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe1_intrinsic_catalyst_attributes',
    title: 'PoE 1 — Intrinsic Catalyst 20% Scales Tagged Attribute Mods Only (Untagged & Unscalable Unchanged)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Intrinsic Catalyst"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Intrinsic Band
Amethyst Ring
Catalyst: Intrinsic
CatalystQuality: 20
Implicits: 0
{tags:attribute}+20 to Strength
{tags:attribute}{unscalable}+10 to Dexterity
+20 to Intelligence
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_omniscience_rounding_boundary',
    title: 'PoE 1 — Crystallised Omniscience Nearest Rounding Boundary (27 * 1.1 = 29.7 -> 30 Omni -> +2% Res)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Omni Rounding Boundary"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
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
Crystallised Omniscience
Onyx Amulet
Implicits: 0
Modifiers to Attributes instead apply to Omniscience
+1% to all Elemental Resistances per 15 Omniscience
Penetrate 1% Elemental Resistances per 15 Omniscience
    </Item>
    <Item id="2">
Rarity: RARE
Rounding Vest
Astral Plate
Implicits: 0
+27 to Dexterity
10% increased Dexterity
    </Item>
    <ItemSet id="1">
      <Slot name="Amulet" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_multilink_gloves_best_support',
    title: 'PoE 1 — Multi-Link Gloves addBestSupport (Item Lv20 Q0 Beats Socketed Lv10 Q20 Even w/ +2 Support Level)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Gloves addBestSupport"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Gloves" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemFasterCasting" skillId="SupportFasterCasting" nameSpec="Faster Casting" level="10" quality="20" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Caster Link Gloves
Sorcerer Gloves
Quality: 0
Implicits: 0
+2 to Level of Socketed Support Gems
Socketed Gems are Supported by Level 20 Faster Casting
    </Item>
    <ItemSet id="1">
      <Slot name="Gloves" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_overcapped_suppression_chill_avoid',
    title: 'PoE 1 — Overcapped 200% Spell Suppression -> 100% Elemental Ailment Avoidance Negates 30% Self-Chill',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Suppression Chill Avoid"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Avoidance Vest
Assassin's Garb
Quality: 0
Implicits: 0
200% chance to Suppress Spell Damage
Modifiers to Chance to Suppress Spell Damage also apply to Chance to Avoid Elemental Ailments at 50% of their Value
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionChilled" boolean="true"/><Input name="conditionChilledEffect" number="30"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_tornado_shot_gloves_secondary_proj',
    title: 'PoE 1 — Tornado Shot Part 2 + 8-Link Gloves Pseudo-Links + Helmet/Gloves Secondary Projectiles',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Tornado Shot 8L Gloves + Secondary Projectiles"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Gloves" label="Tornado Shot">
        <Gem gemId="Metadata/Items/Gems/SkillGemTornadoShot" skillId="TornadoShot" nameSpec="Tornado Shot" level="20" quality="20" skillPart="2" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemIncreasedCriticalDamage" skillId="SupportIncreasedCriticalDamage" nameSpec="Increased Critical Damage" level="20" quality="20" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Gale Spine
Spine Bow
Quality: 20
Implicits: 0
150% increased Physical Damage
Adds 20 to 40 Physical Damage
25% increased Critical Strike Chance
Bow Attacks fire 2 additional Arrows
+230 to Accuracy Rating
    </Item>
    <Item id="2">
Rarity: RARE
Gale Crown
Hubris Circlet
Quality: 0
Implicits: 1
Tornado Shot fires 2 additional secondary Projectiles
    </Item>
    <Item id="3">
Rarity: RARE
Tempest Grip
Gripped Gloves
Quality: 0
Implicits: 1
Tornado Shot fires an additional secondary Projectile
Socketed Gems are Supported by Level 25 Faster Attacks Support
Socketed Gems are Supported by Level 25 Slower Projectiles Support
Socketed Gems are Supported by Level 25 Faster Projectiles Support
Socketed Attacks have +90% to Critical Strike Multiplier
Socketed Gems have 16% more Attack and Cast Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Helmet" itemId="2"/>
      <Slot name="Gloves" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_spectre_naval_officer_warlord',
    title: 'PoE 1 — Perfect Naval Officer (Precision + Watcher Eye + -5% Cold Taken) + Perfect Warlord (Vitality)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Perfect Naval Officer + Perfect Warlord">
    <Spectre id="Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AdmiralHigh_"/>
    <Spectre id="Metadata/Monsters/LeagueAzmeri/SpecialCorpses/OakHigh"/>
  </Build>
  <Tree activeSpec="1">
    <Spec title="Spectre Buffs" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,36634">
      <Sockets>
        <Socket nodeId="36634" itemId="2"/>
      </Sockets>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Weapon 1" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrow" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" slot="Boots" label="Spectre Naval Officer">
        <Gem gemId="Metadata/Items/Gems/SkillGemRaiseSpectre" skillId="RaiseSpectre" nameSpec="Raise Spectre" level="20" quality="0" enabled="true" skillMinion="Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AdmiralHigh_" enableGlobal1="true" enableGlobal2="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" slot="Helmet" label="Spectre Warlord">
        <Gem gemId="Metadata/Items/Gems/SkillGemRaiseSpectre" skillId="RaiseSpectre" nameSpec="Raise Spectre" level="20" quality="0" enabled="true" skillMinion="Metadata/Monsters/LeagueAzmeri/SpecialCorpses/OakHigh" enableGlobal1="true" enableGlobal2="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Gale Spine
Spine Bow
Quality: 20
Implicits: 0
150% increased Physical Damage
Adds 20 to 40 Physical Damage
+230 to Accuracy Rating
    </Item>
    <Item id="2">
Rarity: UNIQUE
Watcher's Eye
Prismatic Jewel
Implicits: 0
4% increased maximum Energy Shield
4% increased maximum Life
4% increased maximum Mana
15% increased Attack Speed while affected by Precision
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
    id: 'poe1_animate_guardian_kingmaker_tyrant',
    title: 'PoE 1 — Animate Guardian (ItemSet 2: Kingmaker + Green Crown of the Tyrant + Garb of the Ephemeral + Legacy of Fury)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE1 Animate Guardian Kingmaker + Crown of the Tyrant"/>
  <Tree activeSpec="1">
    <Spec title="AG Buffs" treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Weapon 1" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrow" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" slot="Boots" label="Animate Guardian">
        <Gem gemId="Metadata/Items/Gems/SkillGemAnimateArmour" skillId="AnimateArmour" nameSpec="Animate Guardian" level="20" quality="0" enabled="true" skillMinion="AnimatedArmour" skillMinionItemSet="2"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Gale Spine
Spine Bow
Quality: 20
Implicits: 0
150% increased Physical Damage
Adds 20 to 40 Physical Damage
+230 to Accuracy Rating
    </Item>
    <Item id="2">
Rarity: UNIQUE
Kingmaker
Despot Axe
Implicits: 0
300% increased Physical Damage
10% increased Attack Speed
35% increased Critical Strike Chance
Allies within 3 metres have 30% increased Item Rarity
Allies within 3 metres have Culling Strike
Insufficient Mana doesn't prevent your Melee Attacks
Allies within 3 metres have +50% to Critical Strike Multiplier
Allies within 3 metres have +10 Fortification
    </Item>
    <Item id="3">
Rarity: UNIQUE
Crown of the Tyrant
Magistrate Crown
Sockets: G
Implicits: 0
Has 1 Socket
+100 to maximum Life
Enemies within 6 metres have -10% to all Resistances
You and Allies within 6 metres have 64 to 96 added Fire Damage per Red Socket
You and Allies within 6 metres have 56 to 88 added Cold Damage per Green Socket
You and Allies within 6 metres have 16 to 144 added Lightning Damage per Blue Socket
You and Allies within 6 metres have 47 to 61 added Chaos Damage per White Socket
    </Item>
    <Item id="4">
Rarity: UNIQUE
Garb of the Ephemeral
Savant's Robe
Implicits: 0
Allies within 5 metres cannot have their Action Speed modified to below Base Value
Enemies within 6 metres cannot deal Critical Strikes
    </Item>
    <Item id="5">
Rarity: UNIQUE
Legacy of Fury
Wyrmscale Boots
Implicits: 0
Enemies within 3 metres are Scorched
40% increased Effect of Scorch
    </Item>
    <ItemSet id="1" title="Default">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
    <ItemSet id="2" title="Animate Guardian">
      <Slot name="Weapon 1" itemId="2"/>
      <Slot name="Helmet" itemId="3"/>
      <Slot name="Body Armour" itemId="4"/>
      <Slot name="Boots" itemId="5"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_tornadoshot_80pct_asm_boots_tailwind',
    title: 'PoE 1: Tornado Shot (80% Base Attack Speed) + 2.20 APS Bow + 8L Gloves + Boots 6% & Tailwind 8% Action Speed',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="95" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="Deadeye" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="2" ascendClassId="2" nodes=""/></Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" slot="Gloves" label="Tornado Shot">
        <Gem gemId="Metadata/Items/Gems/SkillGemTornadoShot" skillId="TornadoShot" nameSpec="Tornado Shot" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemViciousProjectilesPlus" skillId="SupportAwakenedViciousProjectiles" nameSpec="Awakened Vicious Projectiles" level="6" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemOnslaught" skillId="SupportMomentum" nameSpec="Momentum" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Gale Spine
Spine Bow
Quality: 30
Implicits: 1
8% increased Attack Speed
200% increased Physical Damage
Adds 40 to 80 Physical Damage
19% increased Attack Speed
30% increased Attack Speed
+230 to Accuracy Rating
    </Item>
    <Item id="2">
Rarity: RARE
Storm Grip
Gripped Gloves
Quality: 20
Implicits: 0
Socketed Gems are Supported by Level 25 Faster Attacks Support
Socketed Gems have 16% more Attack and Cast Speed
14% increased Attack Speed
    </Item>
    <Item id="3">
Rarity: RARE
Phantom Stride
Phantom Boots
Quality: 20
Implicits: 1
6% increased Action Speed
    </Item>
    <ItemSet id="1" title="Default">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Gloves" itemId="2"/>
      <Slot name="Boots" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="buffTailwind" boolean="true"/>
      <Input name="buffOnslaught" boolean="true"/>
      <Input name="useFrenzyCharges" boolean="true"/>
      <Input name="frenzyCharges" number="3"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_glacial_hammer_trauma_100pct_asm',
    title: 'PoE 1: Glacial Hammer (100% Base Attack Speed) + Trauma Support Sustainable Stacks Parity',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="Juggernaut" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" classId="1" ascendClassId="1" nodes=""/></Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" label="Glacial Hammer">
        <Gem gemId="Metadata/Items/Gems/SkillGemGlacialHammer" skillId="GlacialHammer" nameSpec="Glacial Hammer" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemTrauma" skillId="SupportTrauma" nameSpec="Trauma" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Iron Breaker
Behemoth Mace
Quality: 20
Implicits: 0
150% increased Physical Damage
20% increased Attack Speed
Hits can't be Evaded
    </Item>
    <ItemSet id="1" title="Default">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
);

ORACLE_BENCHMARKS.push(...POE2_TAIL_BENCHMARKS, ...POE1_P95_SPELL_BENCHMARKS, ...POE2_P95_WARRIOR_BENCHMARKS, ...POE2_P95_OTHER_BENCHMARKS, ...POE1_P95_MELEE_BENCHMARKS);

type Poe2AuditGem = [name: string, gem: string, effect: string, level?: number];

const auditSpark: Poe2AuditGem = ['Spark', 'SkillGemSpark', 'SparkPlayer'];
const auditShield = 'Rarity: NORMAL\nSplintered Tower Shield\nImplicits: 0';
const auditShieldOptions = {
  shield: auditShield,
  inputs: '<Input name="customMods" string="100% reduced Block Chance"/>',
};
const auditFlatDamage = 'Rarity: RARE\nSynthetic Ring\nRuby Ring\nImplicits: 0\nAdds 20 to 30 Fire Damage to Spells\nAdds 20 to 30 Lightning Damage to Attacks';

function poe2AuditBenchmark(
  key: string,
  title: string,
  groups: Poe2AuditGem[][],
  options: { ring?: string; shield?: string; weapon?: string; inputs?: string } = {},
): OracleBenchmarkCase {
  const skillGroups = groups.map((gems) => {
    const gemXml = gems.map(([name, gem, effect, level = 20]) =>
      `<Gem ${gem ? `gemId="Metadata/Items/Gems/${gem}" ` : ''}skillId="${effect}" nameSpec="${name}" level="${level}" quality="0" enabled="true"/>`,
    ).join('\n        ');
    return `<Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
        ${gemXml}
      </Skill>`;
  });
  const items = [
    ...(options.ring ? [[1, 'Ring 1', options.ring]] : []),
    ...(options.shield ? [[2, 'Weapon 2', options.shield]] : []),
    ...(options.weapon ? [[3, 'Weapon 1', options.weapon]] : []),
  ];
  return {
    id: `poe2_audit_${key}`,
    title: `PoE 2 — ${title}`,
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
      ${skillGroups.join('\n      ')}
  </SkillSet></Skills>
  <Items activeItemSet="1">
    ${items.map(([id, , item]) => `<Item id="${id}">\n${item}\n</Item>`).join('\n    ')}
    <ItemSet id="1">${items.map(([id, slot]) => `<Slot name="${slot}" itemId="${id}"/>`).join('')}</ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">${options.inputs ?? ''}</ConfigSet></Config>
</PathOfBuilding2>`,
  };
}

const auditMinionPact: Poe2AuditGem = ['Minion Pact I', '', 'SupportMinionPactPlayer', 1];
const auditSkeletalWarrior: Poe2AuditGem = ['Skeletal Warrior', 'SkillGemSkeletalWarriorWeaponSkill', 'SummonSkeletalWarriorsPlayer'];
const auditSkeletalSniper: Poe2AuditGem = ['Skeletal Sniper', 'SkillGemSkeletalSniper', 'SummonSkeletalSnipersPlayer'];
const auditSpiritRing = 'Rarity: RARE\nSynthetic Spirit\nRuby Ring\nImplicits: 0\n+100 to Spirit';

ORACLE_BENCHMARKS.push(
  poe2AuditBenchmark('barrage', 'Barrage cannot hit with flat damage on gear', [
    [['Barrage', 'SkillGemBarrage', 'BarragePlayer']],
  ], { ring: auditFlatDamage, weapon: 'Rarity: NORMAL\nCrude Bow\nImplicits: 0' }),
  poe2AuditBenchmark('bone_offering', 'Bone Offering cannot hit with flat damage on gear', [
    [['Bone Offering', 'SkillGemBoneOffering', 'BoneOfferingPlayer']],
  ], { ring: auditFlatDamage }),
  poe2AuditBenchmark('demon_form', 'Demon Form cannot hit with flat damage on gear', [
    [['Demon Form', 'SkillGemAscendancyDemonForm', 'DemonFormPlayer']],
  ], { ring: auditFlatDamage }),
  poe2AuditBenchmark('contagion', 'Contagion preserves its Chaos DoT with flat damage on gear', [
    [['Contagion', 'SkillGemContagion', 'ContagionPlayer']],
  ], { ring: auditFlatDamage }),
  poe2AuditBenchmark('shield_charge', 'Shield Charge uses the equipped shield armour', [
    [['Shield Charge', 'SkillGemShieldCharge', 'ShieldChargePlayer']],
  ], auditShieldOptions),
  poe2AuditBenchmark('resonating_shield', 'Resonating Shield uses the equipped shield armour', [
    [['Resonating Shield', 'SkillGemResonatingShield', 'ResonatingShieldPlayer']],
  ], auditShieldOptions),
  poe2AuditBenchmark('brutality', 'Brutality III can bypass enemy armour', [
    [['Bone Cage', 'SkillGemBoneCage', 'BoneCagePlayer'],
      ['Brutality III', 'SupportGemBrutalityThree', 'SupportBrutalityPlayerThree', 1]],
  ], { inputs: '<Input name="enemyArmour" number="800"/>' }),
  poe2AuditBenchmark('spell_echo', 'Spell Echo applies its mana multiplier once', [
    [['Bone Cage', 'SkillGemBoneCage', 'BoneCagePlayer'], ['Spell Echo', '', 'SupportSpellEchoPlayer', 1]],
  ]),
  poe2AuditBenchmark('archmage', 'Archmage adds a percentage of maximum Mana to Spark cost', [
    [auditSpark],
    [['Archmage', 'SkillGemArchmage', 'ArchmagePlayer']],
  ], { ring: auditSpiritRing }),
  poe2AuditBenchmark('minion_pact_absent', 'Minion Pact I has no bonus without the minion’s granting weapon', [
    [auditSpark, auditMinionPact],
    [auditSkeletalWarrior],
  ]),
  poe2AuditBenchmark('minion_pact_present', 'Minion Pact I gains damage with a summonable minion', [
    [auditSpark, auditMinionPact],
    [auditSkeletalSniper],
  ], { ring: auditSpiritRing, inputs: '<Input name="multiplierMinionsInPresence" number="1"/>' }),
);

ORACLE_BENCHMARKS.push(
  {
    id: "poe1_audit_cwc_fireball",
    title: "PoE 1 CwC Cyclone Fireball",
    game: "poe1",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: CwC Fireball"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="2" mainActiveSkillCalcs="2" slot="Body Armour" label="CwC Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemCyclone" skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemCastWhileChannelling" skillId="SupportCastWhileChannelling" nameSpec="Cast while Channelling" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
CoC Foil
Jewelled Foil
Quality: 20
Implicits: 0
Your Hits can't be Evaded
25% increased Attack Speed
+100% to Critical Strike Chance
    </Item>
    <Item id="2">
Rarity: RARE
Cooldown Belt
Leather Belt
Implicits: 0
15% increased Cooldown Recovery Rate
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Belt" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: "poe1_audit_armour_movement",
    title: "PoE 1 Body Armour Movement Penalty",
    game: "poe1",
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: Armour movement"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Fireball">
        <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Test Chest
Vaal Regalia
Implicits: 0
</Item><ItemSet id="1"><Slot name="Body Armour" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding>`,
  },
  {
    id: "poe1_timeless_elegant_hubris_might_of_the_meek",
    title: "PoE 1 — Elegant Hubris × Might of the Meek overlapping small passive suppression",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,37690,2151,58833,48828,33508,36881,31683"><Sockets><Socket nodeId="6230" itemId="1"/><Socket nodeId="31683" itemId="2"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Elegant Hubris
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Commissioned 12000 coins to commemorate Cadiro
Passives in radius are Conquered by the Eternal Empire
Historic
</Item><Item id="2">
Rarity: UNIQUE
Might of the Meek
Crimson Jewel
Radius: Large
Implicits: 0
50% increased Effect of non-Keystone Passive Skills in Radius
Notable Passive Skills in Radius grant nothing
</Item><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding>`,
  },
  {
    id: "poe1_timeless_heroic_tragedy_uhtred_celestial_mathematics",
    title: "PoE 1 — Heroic Tragedy Uhtred Celestial Mathematics added cold damage from unbroken Ward",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175"><Sockets><Socket nodeId="6230" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Weapon 1"><Gem gemId="Metadata/Items/Gems/SkillGemFrenzy" skillId="Frenzy" nameSpec="Frenzy" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Heroic Tragedy
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Remembrancing 1337 songworthy deeds by the line of Uhtred
Passives in radius are Conquered by the Kalguur
Historic
</Item><Item id="2">
Rarity: RARE
Ward Probe
Runic Crest
Quality: 0
Implicits: 0
+200 to Ward
</Item><Item id="3">
Rarity: RARE
Attack Wand
Imbued Wand
Quality: 0
Implicits: 0
Your Hits can't be Evaded
</Item><ItemSet id="1"><Slot name="Helmet" itemId="2"/><Slot name="Weapon 1" itemId="3"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionUnbrokenWard" boolean="true"/></ConfigSet></Config></PathOfBuilding>`,
  },
  {
    id: "poe2_timeless_undying_hate_amanamu_sacrifice_of_flesh",
    title: "PoE 2 — Undying Hate Amanamu Sacrifice of Flesh mitigation and Tribute conquest",
    game: "poe2",
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="0_5" classId="1" ascendClassId="0" nodes="54447,4739,22419,18407,47555,53697,3041,19240,46358,30979,44733,1433,31238,48552,7960,50104,46742"><Sockets><Socket nodeId="7960" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemBoneCage" skillId="BoneCagePlayer" nameSpec="Bone Cage" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Undying Hate
Timeless Jewel
Limited to: 1 Historic
Radius: Very Large
Implicits: 0
Glorifying the defilement of 712 souls in tribute to Amanamu
Conquered Attribute Passive Skills also grant +5 to Tribute
Passives in radius are Conquered by the Abyssals
Historic
</Item><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding2>`,
  },
  {
    id: "poe2_timeless_heroic_tragedy_vorana_two_historic",
    title: "PoE 2 — Heroic Tragedy Vorana Very Large radius and Limited to: 1 Historic enforcement",
    game: "poe2",
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="0_5" classId="1" ascendClassId="0" nodes="54447,4739,22419,18407,47555,53697,3041,19240,46358,30979,44733,1433,31238,48552,7960,50104,46742,44871,56216,9485,60685,1826,39037,57710,8616,46819,61419"><Sockets><Socket nodeId="7960" itemId="1"/><Socket nodeId="61419" itemId="2"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemBoneCage" skillId="BoneCagePlayer" nameSpec="Bone Cage" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Heroic Tragedy
Timeless Jewel
Limited to: 1 Historic
Radius: Very Large
Implicits: 0
Remembrancing 712 songworthy deeds by the line of Vorana
Passives in radius are Conquered by the Kalguur
Historic
</Item><Item id="2">
Rarity: UNIQUE
Undying Hate
Timeless Jewel
Limited to: 1 Historic
Radius: Very Large
Implicits: 0
Glorifying the defilement of 712 souls in tribute to Amanamu
Passives in radius are Conquered by the Abyssals
Historic
</Item><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding2>`,
  },
  {
    id: "poe1_timeless_brutal_restraint_asenath_dance_with_death",
    title: "PoE 1 — Brutal Restraint Asenath Dance with Death (Helmet disabled + Lucky Crit Chance & Crit Damage)",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175"><Sockets><Socket nodeId="6230" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Brutal Restraint
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Denoted service of 1337 dekhara in the akhara of Asenath
Passives in radius are Conquered by the Maraketh
Historic
</Item><Item id="2">
Rarity: RARE
Disabled Ward Helm
Runic Crest
Quality: 0
Implicits: 0
+200 to Ward
+80 to maximum Life
+200 to Evasion Rating
</Item><ItemSet id="1"><Slot name="Helmet" itemId="2"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding>`,
  },
  {
    id: "poe1_timeless_brutal_restraint_nasima_second_sight",
    title: "PoE 1 — Brutal Restraint Nasima Second Sight (Self-Blind -20% Accuracy/Evasion + 25% more Melee Crit)",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175"><Sockets><Socket nodeId="6230" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1"><Gem skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Brutal Restraint
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Denoted service of 1337 dekhara in the akhara of Nasima
Passives in radius are Conquered by the Maraketh
Historic
</Item><Item id="2">
Rarity: RARE
Test Sword
Rusted Sword
Quality: 0
Implicits: 0
+80 to Dexterity
</Item><Item id="3">
Rarity: RARE
Eva Chest
Zodiac Leather
Quality: 0
Implicits: 0
+200 to Evasion Rating
</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="2"/><Slot name="Body Armour" itemId="3"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding>`,
  },
  {
    id: "poe1_timeless_heroic_tragedy_vorana_black_scythe",
    title: "PoE 1 — Heroic Tragedy Vorana Black Scythe Training (ES removed + 200% Ward replaces Armour & Evasion)",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175"><Sockets><Socket nodeId="6230" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Heroic Tragedy
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Remembrancing 1337 songworthy deeds by the line of Vorana
Passives in radius are Conquered by the Kalguur
Historic
</Item><Item id="2">
Rarity: RARE
Ward Helm
Runic Crest
Quality: 0
Implicits: 0
+1200 to Ward
</Item><Item id="3">
Rarity: RARE
Armour Chest
Astral Plate
Quality: 0
Implicits: 1
+12% to all Elemental Resistances
+4000 to Armour
+200 to Energy Shield
</Item><ItemSet id="1"><Slot name="Helmet" itemId="2"/><Slot name="Body Armour" itemId="3"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding>`,
  },
  {
    id: "poe1_timeless_lethal_pride_kaom_strength_of_blood",
    title: "PoE 1 — Lethal Pride Kaom Strength of Blood (+12% PDR from 20% Max Life Leech Rate while Leeching)",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175"><Sockets><Socket nodeId="6230" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Lethal Pride
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Commanded leadership over 10000 warriors under Kaom
Passives in radius are Conquered by the Karui
Historic
</Item><Item id="2">
Rarity: RARE
Armour Chest
Astral Plate
Quality: 0
Implicits: 1
+12% to all Elemental Resistances
+800 to Armour
+100 to maximum Life
</Item><ItemSet id="1"><Slot name="Body Armour" itemId="2"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionLeeching" boolean="true"/></ConfigSet></Config></PathOfBuilding>`,
  },
  {
    id: "poe1_timeless_militant_faith_maxarius_transcendence",
    title: "PoE 1 — Militant Faith Maxarius Transcendence (Armour disabled on Phys & applied to Ele + -15% Max Ele Res)",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175"><Sockets><Socket nodeId="6230" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Militant Faith
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Carved to glorify 2000 new faithful converted by High Templar Maxarius
Passives in radius are Conquered by the Templars
Historic
</Item><Item id="2">
Rarity: RARE
Armour Chest
Astral Plate
Quality: 0
Implicits: 1
+12% to all Elemental Resistances
+1200 to Armour
+125% to all Elemental Resistances
</Item><ItemSet id="1"><Slot name="Body Armour" itemId="2"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding>`,
  },
  {
    id: "poe2_timeless_undying_hate_tecrod_sacrifice_of_blood",
    title: "PoE 2 — Undying Hate Tecrod Sacrifice of Blood (LifeRegen from multiplierLifeSpentRecently & +20% Life Cost)",
    game: "poe2",
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="0_5" classId="1" ascendClassId="0" nodes="54447,4739,22419,18407,47555,53697,3041,19240,46358,30979,44733,1433,31238,48552,7960,50104,46742"><Sockets><Socket nodeId="7960" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemBoneCage" skillId="BoneCagePlayer" nameSpec="Bone Cage" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Undying Hate
Timeless Jewel
Limited to: 1 Historic
Radius: Very Large
Implicits: 0
Glorifying the defilement of 712 souls in tribute to Tecrod
Passives in radius are Conquered by the Abyssals
Historic
</Item><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="multiplierLifeSpentRecently" number="160"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: "poe1_timeless_kaom_might_of_the_meek_conquered_immunity",
    title: "PoE 1 — Connected Lethal Pride Kaom + Might of the Meek (Conquered passives immune to Meek + flat MaxLifeLeechRate cap)",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175,26740,55906,38048,55373,17674,13782,62662,48828,33508,36881,31683,7614,13191,1006"><Sockets><Socket nodeId="6230" itemId="1"/><Socket nodeId="31683" itemId="3"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Lethal Pride
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Commanded leadership over 10000 warriors under Kaom
Historic
</Item><Item id="2">
Rarity: RARE
Defence Probe
Astral Plate
Quality: 0
Implicits: 1
+12% to all Elemental Resistances
+3500 to Armour
+100% to maximum Total Life Recovery per second from Leech
</Item><Item id="3">
Rarity: UNIQUE
Might of the Meek
Crimson Jewel
Implicits: 0
Radius: Large
50% increased Effect of non-Keystone Passive Skills in Radius
Notable Passive Skills in Radius grant nothing
</Item><ItemSet id="1"><Slot name="Body Armour" itemId="2"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionLeeching" boolean="true"/></ConfigSet></Config></PathOfBuilding>`,
  },
  {
    id: "poe1_timeless_kaom_unnatural_instinct_conquered_unalloc",
    title: "PoE 1 — Connected Lethal Pride Kaom + Unnatural Instinct (Conquered allocated smalls preserved & unallocated conquered smalls granted)",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175,26740,55906,38048,55373,17674,13782,62662,48828,33508,36881,31683,7614,13191,1006"><Sockets><Socket nodeId="6230" itemId="1"/><Socket nodeId="31683" itemId="3"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1"><Gem skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Lethal Pride
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Commanded leadership over 10000 warriors under Kaom
Historic
</Item><Item id="2">
Rarity: RARE
Test Sword
Rusted Sword
Quality: 0
Implicits: 0
Adds 30 to 130 Physical Damage
</Item><Item id="3">
Rarity: UNIQUE
Unnatural Instinct
Viridian Jewel
Implicits: 0
Radius: Small
Allocated Small Passive Skills in Radius grant nothing
Grants all bonuses of Unallocated Small Passive Skills in Radius
</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="2"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionLeeching" boolean="true"/></ConfigSet></Config></PathOfBuilding>`,
  },
  {
    id: "poe1_timeless_nasima_blind_effect_gear_and_sand_stance",
    title: "PoE 1 — Brutal Restraint Nasima + Blind Effect Gear + Flesh and Stone Sand Stance",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175"><Sockets><Socket nodeId="6230" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1"><Gem skillId="Cyclone" nameSpec="Cyclone" level="20" quality="0" enabled="true"/></Skill><Skill enabled="true" mainActiveSkill="1" slot="Gloves" skillPart="2"><Gem skillId="FleshAndStone" nameSpec="Flesh and Stone" level="20" quality="0" enabled="true" skillPart="2"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Brutal Restraint
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Denoted service of 1337 dekhara in the akhara of Nasima
Historic
</Item><Item id="2">
Rarity: RARE
Test Sword
Rusted Sword
Quality: 0
Implicits: 0
+100 to Accuracy Rating
</Item><Item id="3">
Rarity: RARE
Eva Chest
Zodiac Leather
Quality: 0
Implicits: 0
+600 to Evasion Rating
</Item><Item id="4">
Rarity: RARE
Blind Gloves
Assassin's Mitts
Quality: 0
Implicits: 1
10% increased Blind Effect
</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="2"/><Slot name="Body Armour" itemId="3"/><Slot name="Gloves" itemId="4"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="bloodSandStance" string="SAND"/><Input name="conditionEnemyBlinded" boolean="true"/></ConfigSet></Config></PathOfBuilding>`,
  },
  {
    id: "poe1_timeless_medved_unbreaking_circle_ward_ehp",
    title: "PoE 1 — Heroic Tragedy Medved The Unbreaking Circle (Discrete 60% WardAvoidBreakChance EHP, 400 hit)",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175"><Sockets><Socket nodeId="6230" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Heroic Tragedy
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Remembrancing 1337 songworthy deeds by the line of Medved
Historic
</Item><Item id="2">
Rarity: RARE
Ward Helm
Runic Crest
Quality: 0
Implicits: 0
+1200 to Ward
+80 to maximum Life
</Item><Item id="3">
Rarity: RARE
Armour Chest
Astral Plate
Quality: 0
Implicits: 1
+12% to all Elemental Resistances
+3500 to Armour
</Item><ItemSet id="1"><Slot name="Helmet" itemId="2"/><Slot name="Body Armour" itemId="3"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionUnbrokenWard" boolean="true"/><Input name="enemyDamageType" string="Melee"/><Input name="enemyPhysicalDamage" number="400"/><Input name="enemyFireDamage" number="0"/><Input name="enemyColdDamage" number="0"/><Input name="enemyLightningDamage" number="0"/><Input name="enemyChaosDamage" number="0"/></ConfigSet></Config></PathOfBuilding>`,
  },
  {
    id: "poe2_timeless_tecrod_skills_cost_life_and_recovery_rate",
    title: "PoE 2 — Undying Hate Tecrod + Additive LifeRegen/LifeRecoveryRate + Skills Cost Life instead of Mana (Mana pool preserved)",
    game: "poe2",
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="0_5" classId="1" ascendClassId="0" nodes="54447,4739,22419,18407,47555,53697,3041,19240,46358,30979,44733,1433,31238,48552,7960,50104,46742"><Sockets><Socket nodeId="7960" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemBoneCage" skillId="BoneCagePlayer" nameSpec="Bone Cage" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Undying Hate
Timeless Jewel
Limited to: 1 Historic
Radius: Very Large
Implicits: 0
Glorifying the defilement of 712 souls in tribute to Tecrod
Passives in radius are Conquered by the Abyssals
Historic
</Item><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="multiplierLifeSpentRecently" number="160"/><Input name="customMods" string="+200 to maximum Mana
50% increased Life Regeneration rate
20% increased Life Recovery rate
Skills Cost Life instead of Mana"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: "poe1_timeless_nasima_melee_weapon_blind_effect",
    title: "PoE 1 — Brutal Restraint Nasima + Effect of Blind from Melee Weapons (EnemyBlindEffect routing)",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175"><Sockets><Socket nodeId="6230" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="HeavyStrike" nameSpec="HeavyStrike" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Brutal Restraint
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Denoted service of 1337 dekhara in the akhara of Nasima
Historic
</Item><Item id="2">
Rarity: RARE
Ward Probe
Runic Crest
Quality: 0
Implicits: 0
+1200 to Ward
+80 to maximum Life
</Item><Item id="3">
Rarity: RARE
Attack Sword
Jewelled Foil
Quality: 0
Implicits: 0
Adds 30 to 130 Physical Damage
+100 to Accuracy Rating
1% of Physical Attack Damage Leeched as Life
</Item><Item id="4">
Rarity: RARE
Defence Probe
Astral Plate
Quality: 0
Implicits: 1
+12% to all Elemental Resistances
+3500 to Armour
+1000 to Evasion Rating
+180 to maximum Energy Shield
+125% to all Elemental Resistances
+30% to Chaos Resistance
20 Life Regenerated per second
50% increased Mana Regeneration Rate
20% of Damage taken Recouped as Life
+100% to maximum Total Life Recovery per second from Leech
</Item><Item id="5">
Rarity: RARE
Test Shield
Archon Kite Shield
Quality: 0
Implicits: 0
+10% Chance to Block Spell Damage
</Item><Item id="8">
Rarity: RARE
Blind Gloves
Assassin's Mitts
Implicits: 0
50% increased Effect of Blind from Melee Weapons
</Item><ItemSet id="1"><Slot name="Helmet" itemId="2"/><Slot name="Weapon 1" itemId="3"/><Slot name="Body Armour" itemId="4"/><Slot name="Weapon 2" itemId="5"/><Slot name="Gloves" itemId="8"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionUnbrokenWard" boolean="true"/><Input name="conditionEnemyBlinded" boolean="true"/></ConfigSet></Config></PathOfBuilding>`,
  },
  {
    id: "poe1_timeless_doryani_transcendent_spirit_replaced_attrs",
    title: "PoE 1 — Glorious Vanity Doryani + Transcendent Spirit (Post-conquest replaced attributes excluded from Self/SelfUnalloc)",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175,26740,55906,38048,55373,17674,13782,62662,48828,33508,36881,31683,7614,13191,1006"><Sockets><Socket nodeId="6230" itemId="1"/><Socket nodeId="31683" itemId="7"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="HeavyStrike" nameSpec="HeavyStrike" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Glorious Vanity
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Bathed in the blood of 1337 sacrificed in the name of Doryani
Historic
</Item><Item id="2">
Rarity: RARE
Ward Probe
Runic Crest
Quality: 0
Implicits: 0
+1200 to Ward
+80 to maximum Life
</Item><Item id="3">
Rarity: RARE
Attack Sword
Jewelled Foil
Quality: 0
Implicits: 0
Adds 30 to 130 Physical Damage
+100 to Accuracy Rating
1% of Physical Attack Damage Leeched as Life
</Item><Item id="4">
Rarity: RARE
Defence Probe
Astral Plate
Quality: 0
Implicits: 1
+12% to all Elemental Resistances
+3500 to Armour
+1000 to Evasion Rating
+180 to maximum Energy Shield
+125% to all Elemental Resistances
+30% to Chaos Resistance
20 Life Regenerated per second
50% increased Mana Regeneration Rate
20% of Damage taken Recouped as Life
</Item><Item id="5">
Rarity: RARE
Test Shield
Archon Kite Shield
Quality: 0
Implicits: 0
+10% Chance to Block Spell Damage
</Item><Item id="7">
Rarity: UNIQUE
Transcendent Spirit
Viridian Jewel
Radius: Medium
Implicits: 0
-1 Dexterity per 1 Dexterity on Allocated Passives in Radius
+125 to Accuracy Rating per 10 Dexterity on Unallocated Passives in Radius
3% increased Movement Speed per 10 Dexterity on Allocated Passives in Radius
2% reduced Movement Speed per 10 Dexterity on Unallocated Passives in Radius
</Item><ItemSet id="1"><Slot name="Helmet" itemId="2"/><Slot name="Weapon 1" itemId="3"/><Slot name="Body Armour" itemId="4"/><Slot name="Weapon 2" itemId="5"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionUnbrokenWard" boolean="true"/></ConfigSet></Config></PathOfBuilding>`,
  },
  {
    id: "poe1_timeless_tecrod_tempered_flesh_abyss_replaced_attrs",
    title: "PoE 1 — Festering Vengeance Tecrod + Tempered Flesh (Abyssal post-conquest replaced attributes)",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175,26740,55906,38048,55373,17674,13782,62662,48828,33508,36881,31683,7614,13191,1006"><Sockets><Socket nodeId="6230" itemId="1"/><Socket nodeId="31683" itemId="7"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="HeavyStrike" nameSpec="HeavyStrike" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Festering Vengeance
Murderous Eye Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Subjugating 102 souls in the thrall of Tecrod
Historic
</Item><Item id="2">
Rarity: RARE
Ward Probe
Runic Crest
Quality: 0
Implicits: 0
+1200 to Ward
+80 to maximum Life
</Item><Item id="3">
Rarity: RARE
Attack Sword
Jewelled Foil
Quality: 0
Implicits: 0
Adds 30 to 130 Physical Damage
+100 to Accuracy Rating
1% of Physical Attack Damage Leeched as Life
</Item><Item id="4">
Rarity: RARE
Defence Probe
Astral Plate
Quality: 0
Implicits: 1
+12% to all Elemental Resistances
+3500 to Armour
+1000 to Evasion Rating
+180 to maximum Energy Shield
+125% to all Elemental Resistances
+30% to Chaos Resistance
20 Life Regenerated per second
50% increased Mana Regeneration Rate
20% of Damage taken Recouped as Life
</Item><Item id="5">
Rarity: RARE
Test Shield
Archon Kite Shield
Quality: 0
Implicits: 0
+10% Chance to Block Spell Damage
</Item><Item id="7">
Rarity: UNIQUE
Tempered Flesh
Crimson Jewel
Radius: Medium
Implicits: 0
-1 Strength per 1 Strength on Allocated Passives in Radius
2% increased Life Recovery Rate per 10 Strength on Allocated Passives in Radius
</Item><ItemSet id="1"><Slot name="Helmet" itemId="2"/><Slot name="Weapon 1" itemId="3"/><Slot name="Body Armour" itemId="4"/><Slot name="Weapon 2" itemId="5"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionUnbrokenWard" boolean="true"/><Input name="useRage" boolean="true"/><Input name="rage" number="30"/></ConfigSet></Config></PathOfBuilding>`,
  },
  {
    id: "poe1_timeless_kaom_remote_anoint_might_of_the_meek",
    title: "PoE 1 — Remote Lethal Pride Kaom + Might of the Meek suppressing unconquered Anointed Notable",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,7938,14021,55332,42760,36678,20987,52502,7960,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175,26740,55906,38048,55373,17674,13782,62662,48828,33508,36881,31683,7614,13191,1006"><Sockets><Socket nodeId="7960" itemId="1"/><Socket nodeId="31683" itemId="7"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="HeavyStrike" nameSpec="HeavyStrike" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Lethal Pride
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Commanded leadership over 10000 warriors under Kaom
Historic
</Item><Item id="2">
Rarity: RARE
Ward Probe
Runic Crest
Quality: 0
Implicits: 0
+1200 to Ward
+80 to maximum Life
</Item><Item id="3">
Rarity: RARE
Attack Sword
Jewelled Foil
Quality: 0
Implicits: 0
Adds 30 to 130 Physical Damage
+100 to Accuracy Rating
1% of Physical Attack Damage Leeched as Life
</Item><Item id="4">
Rarity: RARE
Defence Probe
Astral Plate
Quality: 0
Implicits: 1
+12% to all Elemental Resistances
+3500 to Armour
+1000 to Evasion Rating
+180 to maximum Energy Shield
+125% to all Elemental Resistances
+30% to Chaos Resistance
20 Life Regenerated per second
50% increased Mana Regeneration Rate
20% of Damage taken Recouped as Life
</Item><Item id="5">
Rarity: RARE
Test Shield
Archon Kite Shield
Quality: 0
Implicits: 0
+10% Chance to Block Spell Damage
</Item><Item id="7">
Rarity: UNIQUE
Might of the Meek
Crimson Jewel
Radius: Large
Implicits: 0
50% increased Effect of non-Keystone Passive Skills in Radius
Notable Passive Skills in Radius grant nothing
</Item><Item id="10">
Rarity: RARE
Anoint Test
Paua Amulet
Implicits: 0
Allocates Path of the Warrior
</Item><ItemSet id="1"><Slot name="Helmet" itemId="2"/><Slot name="Weapon 1" itemId="3"/><Slot name="Body Armour" itemId="4"/><Slot name="Weapon 2" itemId="5"/><Slot name="Amulet" itemId="10"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionUnbrokenWard" boolean="true"/><Input name="conditionLeeching" boolean="true"/></ConfigSet></Config></PathOfBuilding>`,
  },
  {
    id: "poe1_timeless_medved_medium_hit_1500_ward_ehp",
    title: "PoE 1 — Heroic Tragedy Medved The Unbreaking Circle (Discrete 60% WardAvoidBreakChance EHP, 1500 medium hit)",
    game: "poe1",
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,47251,10490,33479,63976,6204,48423,6230,45175"><Sockets><Socket nodeId="6230" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem skillId="HeavyStrike" nameSpec="HeavyStrike" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Heroic Tragedy
Timeless Jewel
Limited to: 1 Historic
Radius: Large
Implicits: 0
Remembrancing 1337 songworthy deeds by the line of Medved
Historic
</Item><Item id="2">
Rarity: RARE
Ward Probe
Runic Crest
Quality: 0
Implicits: 0
+1200 to Ward
+80 to maximum Life
</Item><Item id="3">
Rarity: RARE
Attack Sword
Jewelled Foil
Quality: 0
Implicits: 0
Adds 30 to 130 Physical Damage
+100 to Accuracy Rating
1% of Physical Attack Damage Leeched as Life
</Item><Item id="4">
Rarity: RARE
Defence Probe
Astral Plate
Quality: 0
Implicits: 1
+12% to all Elemental Resistances
+3500 to Armour
+1000 to Evasion Rating
+180 to maximum Energy Shield
+125% to all Elemental Resistances
+30% to Chaos Resistance
20 Life Regenerated per second
50% increased Mana Regeneration Rate
+100% to maximum Total Life Recovery per second from Leech
</Item><Item id="5">
Rarity: RARE
Test Shield
Archon Kite Shield
Quality: 0
Implicits: 0
+10% Chance to Block Spell Damage
</Item><ItemSet id="1"><Slot name="Helmet" itemId="2"/><Slot name="Weapon 1" itemId="3"/><Slot name="Body Armour" itemId="4"/><Slot name="Weapon 2" itemId="5"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionUnbrokenWard" boolean="true"/><Input name="enemyDamageType" string="Melee"/><Input name="enemyPhysicalDamage" number="1500"/><Input name="enemyFireDamage" number="0"/><Input name="enemyColdDamage" number="0"/><Input name="enemyLightningDamage" number="0"/><Input name="enemyChaosDamage" number="0"/></ConfigSet></Config></PathOfBuilding>`,
  },
  {
    id: "poe2_timeless_tecrod_partial_life_cost_conv",
    title: "PoE 2 — Undying Hate Tecrod + 50% of Skill Mana Costs Converted to Life Costs (40 Mana / 48 Life Cost)",
    game: "poe2",
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="0_5" classId="1" ascendClassId="0" nodes="54447,4739,22419,18407,47555,53697,3041,19240,46358,30979,44733,1433,31238,48552,7960,50104,46742"><Sockets><Socket nodeId="7960" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemBoneCage" skillId="BoneCagePlayer" nameSpec="Bone Cage" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Undying Hate
Timeless Jewel
Limited to: 1 Historic
Radius: Very Large
Implicits: 0
Glorifying the defilement of 712 souls in tribute to Tecrod
Passives in radius are Conquered by the Abyssals
Historic
</Item><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="50% of Skill Mana Costs Converted to Life Costs"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: "poe2_timeless_tecrod_lifetap_inc_and_zo_degen",
    title: "PoE 2 — Undying Hate Tecrod + Lifetap + LifeCost INC + Zealot's Oath net overflow after LifeDegen",
    game: "poe2",
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="0_5" classId="1" ascendClassId="0" nodes="54447,4739,22419,18407,47555,53697,3041,19240,46358,30979,44733,1433,31238,48552,7960,50104,46742"><Sockets><Socket nodeId="7960" itemId="1"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemBoneCage" skillId="BoneCagePlayer" nameSpec="Bone Cage" level="20" quality="0" enabled="true"/><Gem gemId="Metadata/Items/Gems/SupportGemLifetap" skillId="SupportLifetapPlayer" nameSpec="Lifetap" level="1" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Undying Hate
Timeless Jewel
Limited to: 1 Historic
Radius: Very Large
Implicits: 0
Glorifying the defilement of 712 souls in tribute to Tecrod
Passives in radius are Conquered by the Abyssals
Historic
</Item><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="multiplierLifeSpentRecently" number="160"/><Input name="conditionFullLife" boolean="true"/><Input name="customMods" string="50% increased Life Cost of Skills
50% increased Life Regeneration rate
20% increased Life Recovery rate
Zealot's Oath
Lose 5 Life per second"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe1_es_recharge_delay_and_zealots_oath',
    title: 'PoE 1 — ES Recharge Rate, Faster Start Delay (2.0s -> 1.0s), and Zealot\'s Oath ES Regen',
    game: 'poe1',
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: RARE
Astral Shroud
Vaal Regalia
Quality: 20
Implicits: 0
+200 to maximum Energy Shield
50% increased Energy Shield Recharge Rate
100% faster start of Energy Shield Recharge
2% of Life Regenerated per second
</Item><ItemSet id="1"><Slot name="Body Armour" itemId="1"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="Zealot's Oath"/></ConfigSet></Config></PathOfBuilding>`,
  },
  {
    id: 'poe1_ghost_reaver_disables_es_recharge',
    title: 'PoE 1 — Ghost Reaver (#24426 Cannot Recharge Energy Shield) Sets EnergyShieldRecharge = 0',
    game: 'poe1',
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57226,21678,32210,8948,27659,37671,27415,32710,49605,60440,36858,53456,24426"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour"><Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: RARE
Astral Shroud
Vaal Regalia
Quality: 20
Implicits: 0
+200 to maximum Energy Shield
50% increased Energy Shield Recharge Rate
</Item><ItemSet id="1"><Slot name="Body Armour" itemId="1"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding>`,
  },
  {
    id: 'poe2_es_recharge_and_eternal_youth_life_recharge',
    title: 'PoE 2 — Eternal Youth Redirects 12.5%/s Recharge to Life with Faster Start Delay (4.0s -> 2.0s)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: RARE
Mind Amulet
Solar Amulet
Implicits: 1
+15 to Spirit
+180 to maximum Energy Shield
+120 to maximum Life
60% increased Energy Shield Recharge Rate
100% faster start of Energy Shield Recharge
</Item><ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="Eternal Youth"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_adorned_additive_socket_scaling_and_grand_spectrum_cap',
    title: 'PoE 2 — The Adorned (100% Corrupted Magic Scaling) + 4x Sapphire Grand Spectrum Capped at Limited to: 3 (+54% Ele Res)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,44871,56216,9485,60685,1826,39037,57710,8616,46819,61419,42736,4203,30555,53960,8975,61196,56045,11604,17088,61834,49046,8569,46034,41029,25557,4059,10382,21984,4739,22419,18407,47555,53697,3041,59795,10156,6744,49357,32194,28002,49938,26196,19240,46358,30979,44733,1433,31238,48552,7960,24647,43691,21746,32701,26598,14658,12253,41017,14262,32763"><Sockets><Socket nodeId="61419" itemId="1"/><Socket nodeId="61834" itemId="2"/><Socket nodeId="21984" itemId="3"/><Socket nodeId="26196" itemId="4"/><Socket nodeId="7960" itemId="5"/><Socket nodeId="32763" itemId="6"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
The Adorned
Diamond
Limited to: 1
Implicits: 0
100% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels
</Item><Item id="2">
Rarity: MAGIC
Corrupted Sapphire of the Clouds
Sapphire
Implicits: 0
15% increased Spell Damage
10% increased Maximum Energy Shield
Corrupted
</Item><Item id="3">
Rarity: UNIQUE
Grand Spectrum
Sapphire
Limited to: 3
Implicits: 0
+6% to all Elemental Resistances per socketed Grand Spectrum
</Item><Item id="4">
Rarity: UNIQUE
Grand Spectrum
Sapphire
Limited to: 3
Implicits: 0
+6% to all Elemental Resistances per socketed Grand Spectrum
</Item><Item id="5">
Rarity: UNIQUE
Grand Spectrum
Sapphire
Limited to: 3
Implicits: 0
+6% to all Elemental Resistances per socketed Grand Spectrum
</Item><Item id="6">
Rarity: UNIQUE
Grand Spectrum
Sapphire
Limited to: 3
Implicits: 0
+6% to all Elemental Resistances per socketed Grand Spectrum
</Item><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_prism_of_belief_spark_and_heart_of_the_well_crit',
    title: 'PoE 2 — Prism of Belief (+3 Spark Level) + Heart of the Well (12% Extra Lightning, 25% Spell Crit)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,44871,56216,9485,60685,1826,39037,57710,8616,46819,61419,42736,4203,30555,53960,8975,61196,56045,11604,17088,61834"><Sockets><Socket nodeId="61419" itemId="1"/><Socket nodeId="61834" itemId="2"/></Sockets></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
Prism of Belief
Diamond
Limited to: 1
Implicits: 0
+3 to Level of all Spark Skills
Corrupted
</Item><Item id="2">
Rarity: UNIQUE
Heart of the Well
Diamond
Limited to: 1
Implicits: 0
Gain 12% of Damage as Extra Lightning Damage
25% increased Critical Hit Chance for Spells
</Item><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_oracle_unseen_path_hidden_passive',
    title: 'PoE 2 — Druid Oracle The Unseen Path (#5571) Unlocks Hidden Passive #11861 (+10 Str, 10% Spell Damage)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Druid" ascendClassName="Oracle" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="0_5" classId="11" classInternalId="11" ascendClassId="1" nodes="61525,13855,64370,53396,10156,59795,11861,42761,11335,5571"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemVolcano" skillId="VolcanoPlayer" nameSpec="Volcano" variantId="Volcano" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe1_inverted_enemy_res_cap_100',
    title: 'PoE 1 — Inverted Negative Enemy Resistance Caps at 100% (Upstream bfee69d)',
    game: 'poe1',
    xml: `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" slot="Body Armour" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyFireResist" number="-120"/><Input name="customMods" string="Hits have 50% chance to treat Enemy Monster Elemental Resistance values as inverted"/></ConfigSet></Config></PathOfBuilding>`,
  },
  {
    id: 'poe2_passive_block_spell_hits_2609',
    title: 'PoE 2 — Passive Block Applies to Blockable Spell Hits and Respects Cap (#2609)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="0_5" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: NORMAL
Splintered Tower Shield
Block Chance: 26%
Armour: 15
Implicits: 0
</Item><ItemSet id="1"><Slot name="Weapon 2" itemId="1"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyDamageType" string="Spell"/><Input name="customMods" string="100% increased Block chance
+10% to maximum Block Chance"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_sorceress_spark_tree10',
    title: 'PoE 2 1.0 — Sorceress Spark Baseline on Official 1_0 Tree (Upstream #2699)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_duelist_base_tree10',
    title: 'PoE 2 1.0 — Duelist New Class Baseline on Official 1_0 Tree (Upstream #2699)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="3" classInternalId="3" ascendClassId="0" nodes="50986"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_shadow_base_tree10',
    title: 'PoE 2 1.0 — Shadow New Class Baseline on Official 1_0 Tree (Upstream #2699)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Shadow" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="4" classInternalId="4" ascendClassId="0" nodes="61525"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_ranger_deadeye_path_tree10',
    title: 'PoE 2 1.0 — Ranger Deadeye 9-Node Allocated Path on Official 1_0 Tree (Upstream #2699)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="Deadeye" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="1" nodes="50459,46990,56651,35234,6789,4313,28992,22795,42781"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_essence_drain_dot_zenith_fullmana',
    title: 'PoE 2 1.0 — Essence Drain DoT + Zenith I + Full Mana + Spell Damage (Issue #20)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemEssenceDrain" skillId="EssenceDrainPlayer" nameSpec="Essence Drain" variantId="EssenceDrain" level="20" quality="0" statSetIndex="2" statSetIndexCalcs="2" enabled="true"><StatSetIndex grantedEffect="EssenceDrainPlayer" index="2"/><StatSetCalcsIndex grantedEffect="EssenceDrainPlayer" index="2"/></Gem><Gem gemId="Metadata/Items/Gem/SupportGemZenith" skillId="SupportZenithPlayer" nameSpec="Zenith I" variantId="ZenithSupport" level="1" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionFullMana" boolean="true"/><Input name="customMods" string="100% increased Spell Damage"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_contagion_zenith_fullmana',
    title: 'PoE 2 1.0 — Contagion DoT + Zenith I + Full Mana + Spell Damage (Issue #20)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemContagion" skillId="ContagionPlayer" nameSpec="Contagion" variantId="Contagion" level="20" quality="0" enabled="true"/><Gem gemId="Metadata/Items/Gem/SupportGemZenith" skillId="SupportZenithPlayer" nameSpec="Zenith I" variantId="ZenithSupport" level="1" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="conditionFullMana" boolean="true"/><Input name="customMods" string="100% increased Spell Damage"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_trap_crit_isolation_martial_weapon',
    title: 'PoE 2 1.0 — Trap Crit Isolation + One-Handed Attack Parity (v0.9.1)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true"><Gem nameSpec="Perfect Strike" gemId="Metadata/Items/Gems/SkillGemPerfectStrike" skillId="PerfectStrikePlayer" level="20" quality="0" enabled="true" enableGlobal1="true" enableGlobal2="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: NORMAL
Wooden Club
</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="None"/><Input name="customMods" string="100% increased Critical Hit Chance with Traps
50% increased Critical Damage Bonus with Traps
100% increased Attack Damage"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_fully_broken_armour_phys_hit',
    title: 'PoE 2 1.0 — Fully Broken Armour Removes Armour and Scales Physical Hit Damage (Issue #22)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemBoneshatter" skillId="BoneshatterPlayer" nameSpec="Boneshatter" variantId="Boneshatter" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: NORMAL
Massive Greathammer
Quality: 0%
Implicits: 0
</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="15000"/><Input name="conditionEnemyArmourBroken" boolean="true"/><Input name="customMods" string="Your Hits can't be Evaded
Never deal Critical Hits
Break Armour equal to 10% of Hit Damage dealt
15% increased effect of Fully Broken Armour
20% increased Damage against Enemies with Fully Broken Armour"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_armour_break_below_zero_phys_hit',
    title: 'PoE 2 1.0 — Armour Break Below Zero Amplifies Physical Hits (Issue #22)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemBoneshatter" skillId="BoneshatterPlayer" nameSpec="Boneshatter" variantId="Boneshatter" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: NORMAL
Massive Greathammer
Quality: 0%
Implicits: 0
</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="15000"/><Input name="conditionEnemyArmourBroken" boolean="true"/><Input name="customMods" string="Your Hits can't be Evaded
Never deal Critical Hits
Break Armour equal to 10% of Hit Damage dealt
You can Break Enemy Armour to below 0
Fully Broken Armour you inflict increases all Damage taken from Hits instead"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_armour_break_partial_enemy_mods_ordering',
    title: 'PoE 2 1.0 — Partial Armour Break Subtracts Before Enemy Increased Armour (Issue #22)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemBoneshatter" skillId="BoneshatterPlayer" nameSpec="Boneshatter" variantId="Boneshatter" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: NORMAL
Massive Greathammer
Quality: 0%
Implicits: 0
</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="15000"/><Input name="conditionEnemyArmourBroken" boolean="true"/><Input name="multiplierArmourBreak" number="5000"/><Input name="customMods" string="Your Hits can't be Evaded
Never deal Critical Hits
Break Armour equal to 10% of Hit Damage dealt
You can Break Enemy Armour to below 0
Nearby Enemies have 50% increased Armour"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_armour_break_below_zero_enemy_mods_floor',
    title: 'PoE 2 1.0 — Below-Zero Armour Floor Uses Config Base Armour Only (Issue #22)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemBoneshatter" skillId="BoneshatterPlayer" nameSpec="Boneshatter" variantId="Boneshatter" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: NORMAL
Massive Greathammer
Quality: 0%
Implicits: 0
</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="15000"/><Input name="conditionEnemyArmourBroken" boolean="true"/><Input name="customMods" string="Your Hits can't be Evaded
Never deal Critical Hits
Break Armour equal to 10% of Hit Damage dealt
You can Break Enemy Armour to below 0
Nearby Enemies have 50% increased Armour
Fully Broken Armour you inflict increases all Damage taken from Hits instead"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_r2_cull_the_hordes_boss',
    title: 'PoE 2 1.0 — Cull the Hordes Culling Strike Threshold Against Bosses (Round 2 C-07)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="Boss"/><Input name="customMods" string="Culling Strike
40% increased Culling Strike Threshold against Rare or Unique Enemies"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_r2_incoming_crit_reduction_ehp',
    title: 'PoE 2 1.0 — Incoming Critical Damage Bonus Reduction EHP Parity (Round 2 F07)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyCritChance" number="100"/><Input name="enemyCritDamage" number="100"/><Input name="customMods" string="Hits against you have 30% reduced Critical Damage Bonus"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_r2_hollow_palm_bullet_scaling',
    title: 'PoE 2 1.0 — Hollow Palm Technique Bullet-Prefixed Evasion & ES Scaling (Round 2 F04)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Monk" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="4" classInternalId="4" ascendClassId="0" nodes="44683,10364,55342,17248,53960,8975,61196,56045,11604,17088,16387,24958,41877,64601"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem skillId="PlayerDefaultQuarterstaff" nameSpec="Quarterstaff Strike" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">
Rarity: RARE
Test Vest
Waxed Jacket
+750 to Evasion Rating
+100 to maximum Energy Shield
</Item><ItemSet id="1"><Slot name="Body Armour" itemId="1"/></ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="Your Hits can't be Evaded"/></ConfigSet></Config></PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_r2_wildsurge_bullet_firestorm',
    title: 'PoE 2 1.0 — Wildsurge Incantation Bullet-Prefixed Storm Spell Scaling (Round 2 F04)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,4739,22419,18407,47555,53697,3041,19240,46358,30979,44733,1433,15782,46628,49363"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemFirestorm" skillId="FirestormPlayer" nameSpec="Firestorm" variantId="Firestorm" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="Cannot inflict Elemental Ailments"/></ConfigSet></Config></PathOfBuilding2>`,
  },
);

// PoB2 v0.25.0 (#2697): Archmage's added base cost receives support multipliers.
ORACLE_BENCHMARKS.push({
  id: "poe2_v025_archmage_base_mana_support_multiplier",
  title: "PoE 2 1.0 — Archmage base Mana cost with Lightning Penetration (PoB2 v0.25.0)",
  game: "poe2",
  xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1">
<Skill enabled="true" mainActiveSkill="1" slot="Body Armour" set1="true" set2="true">
<Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
<Gem gemId="Metadata/Items/Gems/SupportGemLightningPenetration" skillId="SupportLightningPenetrationPlayer" nameSpec="Lightning Penetration" level="1" quality="0" enabled="true"/>
</Skill>
<Skill enabled="true" mainActiveSkill="1" slot="Helmet" set1="true" set2="true">
<Gem gemId="Metadata/Items/Gems/SkillGemArchmage" skillId="ArchmagePlayer" nameSpec="Archmage" level="20" quality="0" enabled="true"/>
</Skill>
</SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="+3000 to maximum Mana
+100 to Spirit

"/></ConfigSet></Config>
</PathOfBuilding2>`,
});

// PoB2 v0.25.0 (#2684): Master at Arms Weapon Set III active equipment, passive & skill + Set I isolation.
ORACLE_BENCHMARKS.push(
  {
    id: 'poe2_v025_weapon_set_3_active_club_and_passive',
    title: 'PoE 2 1.0 — Master at Arms Weapon Set III Active Weapon, Exclusive Passive & Skill (PoB2 v0.25.0)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="Master at Arms" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="3" classInternalId="3" ascendClassId="1" ascendancyInternalId="Duelist1" nodes="50986,62386,34463,50042,59915"><WeaponSet3 nodes="59915"/></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1">
<Skill enabled="true" mainActiveSkill="1" set1="false" set2="false" set3="true"><Gem gemId="Metadata/Items/Gems/SkillGemBoneshatter" skillId="BoneshatterPlayer" nameSpec="Boneshatter" level="20" quality="0" enabled="true"/></Skill>
<Skill enabled="true" mainActiveSkill="1" set1="true" set2="false" set3="false"><Gem gemId="Metadata/Items/Gems/SkillGemBoneshatter" skillId="BoneshatterPlayer" nameSpec="Boneshatter" level="20" quality="0" enabled="true"/></Skill>
</SkillSet></Skills>
<Items activeItemSet="1" weaponSet="3">
<Item id="1">
Rarity: RARE
Set One Club
Wooden Club
Implicits: 0
Adds 10 to 20 Physical Damage
</Item>
<Item id="2">
Rarity: RARE
Set Two Club
Wooden Club
Implicits: 0
Adds 30 to 40 Physical Damage
</Item>
<Item id="3">
Rarity: RARE
Set Three Club
Wooden Club
Implicits: 0
Adds 80 to 120 Physical Damage
+50 to Strength
</Item>
<ItemSet id="1" weaponSet="3">
<Slot name="Weapon 1" itemId="1"/>
<Slot name="Weapon 1 Swap" itemId="2"/>
<Slot name="Weapon 1 Set 3" itemId="3"/>
</ItemSet>
</Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="Your Hits can't be Evaded"/></ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v025_weapon_set_3_isolated_when_set_1_active',
    title: 'PoE 2 1.0 — Master at Arms Weapon Set III Equipment & Passive Isolated on Set I (PoB2 v0.25.0)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="Master at Arms" bandit="None" mainSocketGroup="2"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="3" classInternalId="3" ascendClassId="1" ascendancyInternalId="Duelist1" nodes="50986,62386,34463,50042,59915"><WeaponSet3 nodes="59915"/></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1">
<Skill enabled="true" mainActiveSkill="1" set1="false" set2="false" set3="true"><Gem gemId="Metadata/Items/Gems/SkillGemBoneshatter" skillId="BoneshatterPlayer" nameSpec="Boneshatter" level="20" quality="0" enabled="true"/></Skill>
<Skill enabled="true" mainActiveSkill="1" set1="true" set2="false" set3="false"><Gem gemId="Metadata/Items/Gems/SkillGemBoneshatter" skillId="BoneshatterPlayer" nameSpec="Boneshatter" level="20" quality="0" enabled="true"/></Skill>
</SkillSet></Skills>
<Items activeItemSet="1" weaponSet="1">
<Item id="1">
Rarity: RARE
Set One Club
Wooden Club
Implicits: 0
Adds 10 to 20 Physical Damage
</Item>
<Item id="2">
Rarity: RARE
Set Two Club
Wooden Club
Implicits: 0
Adds 30 to 40 Physical Damage
</Item>
<Item id="3">
Rarity: RARE
Set Three Club
Wooden Club
Implicits: 0
Adds 80 to 120 Physical Damage
+50 to Strength
</Item>
<ItemSet id="1" weaponSet="1">
<Slot name="Weapon 1" itemId="1"/>
<Slot name="Weapon 1 Swap" itemId="2"/>
<Slot name="Weapon 1 Set 3" itemId="3"/>
</ItemSet>
</Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="Your Hits can't be Evaded"/></ConfigSet></Config>
</PathOfBuilding2>`,
  },
);

// PoE 2 1.0 (#2725 / #2718): Comet 2.4s cast time, Cast on Dodge energy meta trigger rate,
// 1.0 Bleed/Poison/Ignite defaults, and normal Lightning Bolt skill identity.
ORACLE_BENCHMARKS.push(
  {
    id: 'poe2_p2725_comet_cast_time_2_4',
    title: 'PoE 2 1.0 — Standalone Comet Lv.20 2.4s Base Cast Time',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1">
<Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
<Gem gemId="Metadata/Items/Gems/SkillGemComet" skillId="CometPlayer" nameSpec="Comet" level="20" quality="0" enabled="true"/>
</Skill>
</SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_p2725_cast_on_dodge_comet_spark',
    title: 'PoE 2 1.0 — Cast on Dodge + Comet + Spark Energy Meta Trigger Rate',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1">
<Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
<Gem gemId="Metadata/Items/Gems/SkillGemComet" skillId="CometPlayer" nameSpec="Comet" level="20" quality="0" enabled="true"/>
<Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
<Gem gemId="Metadata/Items/Gems/SkillGemMetaCastOnDodge" skillId="MetaCastOnDodgePlayer" nameSpec="Cast on Dodge" level="20" quality="0" enabled="true"/>
</Skill>
</SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="+100 to Spirit"/></ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_p2725_ailment_bleed_poison_ignite_defaults',
    title: 'PoE 2 1.0 — Bleed, Poison and Ignite 1.0 Baseline Defaults',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="3" classInternalId="3" ascendClassId="0" nodes="50986"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1">
<Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
<Gem gemId="Metadata/Items/Gems/SkillGemSwordSlash" skillId="SwordSlashPlayer" nameSpec="Sword Slash" level="1" quality="0" enabled="true"/>
</Skill>
</SkillSet></Skills>
<Items activeItemSet="1">
<Item id="1">
Rarity: RARE
Ailment Sword
Kopis
Implicits: 0
Adds 100 to 100 Physical Damage
Adds 100 to 100 Fire Damage
</Item>
<ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
</Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="Your Hits can't be Evaded
100% chance to inflict Bleeding on Hit
100% chance to Poison on Hit
100% chance to Ignite on Hit
Targets can be affected by +2 of your Poisons at the same time"/></ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_p2718_lightning_bolt_normal',
    title: 'PoE 2 1.0 — Normal Lightning Bolt Skill Identity',
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1">
<Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
<Gem skillId="LightningBoltPlayer" nameSpec="Lightning Bolt" level="20" quality="0" enabled="true"/>
</Skill>
</SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="200% increased Cast Speed"/></ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_from_nothing_ci_radius_1_0',
    title: 'PoE 2 1.0 — From Nothing (Chaos Inoculation 0.84 Small Radius keeps 810px node and prunes 1199px deadband node)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 From Nothing CI"/>
  <Tree activeSpec="1">
    <Spec title="FromNothing10" treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,44871,56216,9485,60685,1826,39037,11672,40783,15358,10320,14548,3443,55180,28544,19003,22152">
      <Sockets>
        <Socket nodeId="28544" itemId="1"/>
      </Sockets>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Comet">
        <Gem gemId="Metadata/Items/Gems/SkillGemComet" skillId="CometPlayer" nameSpec="Comet" variantId="Comet" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
From Nothing
Diamond
Radius: Small
Implicits: 0
Passives in Radius of Chaos Inoculation can be Allocated
without being connected to your tree
Corrupted
    </Item>
    <ItemSet id="1"/>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_time_lost_sapphire_radius_1_0',
    title: 'PoE 2 1.0 — Time-Lost Sapphire (0.84 Large Radius 1092px excludes 1092..1560px deadband passive)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Time-Lost Sapphire"/>
  <Tree activeSpec="1">
    <Spec title="TimeLost10" treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,44871,56216,9485,60685,1826,39037,11672,40783,15358,10320,14548,3443,55180,28544,24035,63009">
      <Sockets>
        <Socket nodeId="28544" itemId="1"/>
      </Sockets>
    </Spec>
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
Chrono Star
Time-Lost Sapphire
Radius: Large
Implicits: 0
Small Passive Skills in Radius also grant +15 to maximum Mana
Small Passive Skills in Radius also grant 8% increased Spell Damage
    </Item>
    <ItemSet id="1"/>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_timelost_small_effect_24',
    title: 'PoE 2 1.0 — Time-Lost Sapphire with 24% increased effect of small passives',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Time-Lost Sapphire"/>
  <Tree activeSpec="1">
    <Spec title="TimeLost10" treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,4739,22419,18407,47555,53697,3041,19240,46358,30979,44733,1433,15782,46628,40377,46318,32964,34617,344,43893,55101,58016,26739,9654,14354,17386,34570,46213,48343,49123,49308,55625">
      <Sockets>
        <Socket nodeId="344" itemId="1"/>
      </Sockets>
    </Spec>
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
Chrono Star
Time-Lost Sapphire
Radius: Medium
Implicits: 0
Upgrades Radius to Medium
Notable Passive Skills in Radius also grant 6% faster start of Energy Shield Recharge
Small Passive Skills in Radius also grant Add 1% of maximum Energy Shield to your Stun Threshold
24% increased Effect of Small Passive Skills in Radius
    </Item>
    <ItemSet id="1"/>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_fists_of_stone_per_2_levels',
    title: 'PoE 2 1.0 — Fists of Stone 20% Quality @ Lv17 (per 2 player levels floored before quality)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="17" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Fists of Stone"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="5" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Fists of Stone
Quality: 20
Implicits: 2
Has +3 to Evasion Rating per 2 player levels
Has +1 to maximum Energy Shield per 2 player levels
    </Item>
    <ItemSet id="1">
      <Slot name="Gloves" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_knight_lead_the_crusade_justice',
    title: 'PoE 2 1.0 — Knight Lead the Crusade (Crusade of Justice single Rare/Unique enemy 15% more Damage)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="Knight" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Lead the Crusade"/>
  <Tree activeSpec="1">
    <Spec treeVersion="1_0" classId="3" classInternalId="3" ascendClassId="2" nodes="50986">
      <Overrides>
        <VariantOverride nodeId="52121" effectId="48839"/>
      </Overrides>
    </Spec>
  </Tree>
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
      <Input name="multiplierNearbyRareOrUniqueEnemies" number="1"/>
      <Input name="customMods" string="15% more Damage while a single Rare or Unique enemy is in your Presence"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_karui_artefacts_life_cost_phys',
    title: 'PoE 2 1.0 — Karui Artefacts (Attacks gain added Physical damage equal to 15% of Life Cost)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Karui Artefacts Life Cost"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Vine Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemVineArrow" skillId="VineArrowPlayer" nameSpec="Vine Arrow" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Bow
Recurve Bow
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="Your Hits can't be Evaded
Skill Mana Costs Converted to Life Costs
Attacks gain added Physical damage equal to 15% of their Life Cost"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_mysticism_two_full_es_spell',
    title: 'PoE 2 1.0 — Mysticism II on Full Energy Shield (20% more Spell Damage + Spell Mana Cost converted to ES)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Mysticism II"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" set1="true" set2="true" label="MysticismBuff">
        <Gem gemId="Metadata/Items/Gems/SkillGemArcticArmour" skillId="ArcticArmourPlayer" nameSpec="Arctic Armour" variantId="ArcticArmour" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMysticismTwo" skillId="SupportMysticismPlayerTwo" nameSpec="Mysticism II" variantId="MysticismSupportTwo" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="conditionFullEnergyShield" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_additional_attack_time_blood_hunt_ias',
    title: 'PoE 2 1.0 — Blood Hunt Dash Additional Base Attack Time (+0.15s scaled by 50% IAS)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Huntress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Blood Hunt Additional Attack Time"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="8" classInternalId="8" ascendClassId="0" nodes="50459"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Blood Hunt">
        <Gem gemId="Metadata/Items/Gems/SkillGemBloodHunt" skillId="BloodHuntPlayer" nameSpec="Blood Hunt" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Spear
Hardwood Spear
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="Your Hits can't be Evaded
50% increased Attack Speed"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_brutality_one_gain_phys_and_less_ele',
    title: 'PoE 2 1.0 — Brutality I (+25% Gain as Extra Physical, 50% less Elemental, keeps Elemental hit)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Brutality I"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Vine Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemVineArrow" skillId="VineArrowPlayer" nameSpec="Vine Arrow" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemBrutality" skillId="SupportBrutalityPlayer" nameSpec="Brutality I" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Bow
Recurve Bow
Implicits: 0
Adds 20 to 40 Fire Damage
Adds 20 to 40 Cold Damage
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
    id: 'poe2_v1_charm_flat_guard_stone_charm',
    title: 'PoE 2 1.0 — Active Stone Charm Flat Guard (Also grants 174 Guard)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Charm Flat Guard"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: MAGIC
Guarding Stone Charm
Stone Charm
Implicits: 0
Also grants 174 Guard
    </Item>
    <Item id="2">
Rarity: NORMAL
Rawhide Belt
Implicits: 1
Has 1 Charm Slot
    </Item>
    <ItemSet id="1">
      <Slot name="Charm 1" itemId="1" active="true"/>
      <Slot name="Belt" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_parry_debuff_and_magnitude',
    title: 'PoE 2 1.0 — Parry Debuff Active + 50% increased Parried Debuff Magnitude (1.75x Attack Damage Taken)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Parry Debuff"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Mace Strike">
        <Gem skillId="Melee1HMacePlayer" nameSpec="Mace Strike" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" set1="true" set2="true" label="Parry">
        <Gem skillId="ParryPlayer" nameSpec="Parry" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Wooden Club
Implicits: 0
    </Item>
    <Item id="2">
Rarity: NORMAL
Desert Buckler
Implicits: 1
Grants Skill: Parry
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="parryActive" boolean="true"/>
      <Input name="customMods" string="Your Hits can't be Evaded
50% increased Parried Debuff Magnitude"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_treefingers_giants_blood_2h_shield',
    title: "PoE 2 1.0 — Treefingers grants Giant's Blood for Marohi Erqi and Chernobog's Pillar",
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175,46213"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Mace Strike">
        <Gem skillId="Melee2HMacePlayer" nameSpec="Mace Strike" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Marohi Erqi
Totemic Greatclub
Implicits: 0
650% increased Physical Damage
35% reduced Attack Speed
    </Item>
    <Item id="2">
Rarity: UNIQUE
Chernobog's Pillar
Blacksteel Tower Shield
Implicits: 0
125% increased Armour
Gain 1% of damage as Fire damage per 1% Chance to Block
+35% to Fire Resistance
+26% to Chaos Resistance
    </Item>
    <Item id="3">
Rarity: UNIQUE
Treefingers
Riveted Mitts
Implicits: 0
Ignore Strength Requirements of main hand Weapon
Giant's Blood
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
      <Slot name="Gloves" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="Your Hits can't be Evaded
+9 to Strength"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_dual_wield_mace_strike_alternating',
    title: 'PoE 2 1.0 — Dual-Wield Mace Strike Alternating Hands (+30% attack speed, single hit per attack)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Dual-Wield Mace Strike"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Mace Strike">
        <Gem skillId="MeleeMaceMacePlayer" nameSpec="Mace Strike" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Main Mace
Wooden Club
Implicits: 0
    </Item>
    <Item id="2">
Rarity: RARE
Test Off Mace
Smithing Hammer
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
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
    id: 'poe2_v1_bone_shrapnel_area_and_full_dps',
    title: 'PoE 2 1.0 — Bone Shrapnel Area Damage, Corpse Life Explosion & Full DPS (PoB2 v0.26.0)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Bone Shrapnel"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="2" mainActiveSkillCalcs="2" includeInFullDPS="true" set1="true" set2="true" label="Spark + Bone Shrapnel">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemBoneShrapnel" skillId="SupportBoneShrapnelPlayer" nameSpec="Bone Shrapnel" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="conditionEnemyPinned" boolean="true"/>
      <Input name="detonateDeadCorpseLife" number="10000"/>
      <Input name="customMods" string="100% increased Area Damage
100% increased Area of Effect"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_sync46_fox_hawk_idol_local_unlock',
    title: 'PoE 2 1.0 — Fox Idol Local Unlock Excludes Self While Unlocking Hawk Idol (PoB2 #2827)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Fox+Hawk Idol Local Unlock"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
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
Idol Chest
Silk Robe
Sockets: S S
Rune: Fox Idol
Rune: Hawk Idol
Implicits: 4
{rune}Other Idols socketed in this item gain the benefits of their Bonded modifiers
{rune}Bonded: +5% to Quality of all Skills
{rune}+12% to Cold Resistance
{rune}Bonded: +12% to Cold Resistance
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
    id: 'poe2_sync46_enfeeble_pinnacle_ehp',
    title: 'PoE 2 1.0 — Enfeeble Lv.20 Applies Enemy Damage Reduction on Pinnacle Boss (PoB2 #2853)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Enfeeble Pinnacle"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" variantId="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Enfeeble">
        <Gem gemId="Metadata/Items/Gems/SkillGemEnfeeble" skillId="EnfeeblePlayer" nameSpec="Enfeeble" variantId="Enfeeble" level="20" quality="0" enabled="true"/>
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
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_sync46_soul_eater_speed',
    title: 'PoE 2 1.0 — Soul Eater 10 Stacks (+1% Cast Speed per Stack, PoB2 #2851)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Soul Eater"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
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
      <Input name="customMods" string="Soul Eater"/>
      <Input name="multiplierSoulEater" number="10"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_sync46_corrupting_cry_seismic',
    title: 'PoE 2 1.0 — Seismic Cry Lv.20 + Corrupting Cry I CorruptedBloodAmount 1458 (PoB2 #2849)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Corrupting Cry"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="2" mainActiveSkillCalcs="2" set1="true" set2="true" label="Seismic Cry + Corrupting Cry">
        <Gem gemId="Metadata/Items/Gems/SkillGemSeismicCry" skillId="SeismicCryPlayer" nameSpec="Seismic Cry" variantId="SeismicCry" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemCorruptingCry" skillId="SupportCorruptingCryPlayer" nameSpec="Corrupting Cry I" variantId="CorruptingCry" level="1" quality="0" enabled="true" enableGlobal2="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_sync47_charged_slash_projectiles',
    title: 'PoE 2 1.0 — Charged Slash Part 3 (Projectiles) Scales with Projectile Damage Only (PoB2 #2750)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Charged Slash Projectiles"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="3" classInternalId="3" ascendClassId="0" nodes="50986"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Charged Slash">
        <Gem gemId="Metadata/Items/Gems/SkillGemChargedSlash" skillId="ChargedSlashPlayer" nameSpec="Charged Slash" variantId="ChargedSlash" level="20" quality="0" enabled="true" skillPart="3" statSetIndex="3">
          <StatSetIndex grantedEffect="ChargedSlashPlayer" index="3"/>
          <StatSetCalcsIndex grantedEffect="ChargedSlashPlayer" index="3"/>
        </Gem>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Shortsword
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="100% increased Projectile Damage
100% increased Melee Damage
100% increased Area Damage"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_sync47_spear_of_solaris_ignited_ground',
    title: 'PoE 2 1.0 — Spear of Solaris Part 3 (Ignited Ground) fakeHit Zeroes Direct Hit DPS While Preserving Ignite (PoB2 #2750)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Huntress" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Spear of Solaris Ignited Ground"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="8" classInternalId="8" ascendClassId="0" nodes="50459"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spear of Solaris">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpearOfSolaris" skillId="SpearOfSolarisPlayer" nameSpec="Spear of Solaris" variantId="SpearOfSolaris" level="20" quality="0" enabled="true" skillPart="3" statSetIndex="3">
          <StatSetIndex grantedEffect="SpearOfSolarisPlayer" index="3"/>
          <StatSetCalcsIndex grantedEffect="SpearOfSolarisPlayer" index="3"/>
        </Gem>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Hardwood Spear
Implicits: 0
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
    id: 'poe2_sync47_explosive_shot_load_ammo',
    title: 'PoE 2 1.0 — Explosive Shot Load Ammunition (mainActiveSkill=2) Has hit=false and Zero DPS (PoB2 #2750)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Explosive Shot Load"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="9" classInternalId="9" ascendClassId="0" nodes="50986"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="2" mainActiveSkillCalcs="2" set1="true" set2="true" label="Explosive Shot">
        <Gem gemId="Metadata/Items/Gems/SkillGemExplosiveShot" skillId="ExplosiveShotAmmoPlayer" nameSpec="Explosive Shot" variantId="ExplosiveShot" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Gemini Crossbow
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="Adds 10 to 20 Fire Damage to Attacks"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_sync47_unearth_temp_minion_recently',
    title: 'PoE 2 1.0 — Temporary Minion Skill (Raise Zombie) Sets UsedMinionSkillRecently (PoB2 #2750)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" buildName="Oracle: PoE2 1.0 Temporary Minion UsedMinionSkillRecently"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Raise Zombie">
        <Gem gemId="Metadata/Items/Gems/SkillGemRaiseZombie" skillId="RaiseZombiePlayer" nameSpec="Raise Zombie" variantId="RaiseZombie" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Silk Robe
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="100% increased maximum Energy Shield if you've used a Minion Skill Recently
Minions deal 50% increased Damage if you've used a Minion Skill Recently"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_spectre_frost_wraith_cold_spell',
    title: 'PoE 2 1.0 — Summon Spectre Frost Wraith Level 20 Cold Spell DPS & 44 Spirit Reservation (#3133)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1" buildName="Oracle: PoE2 1.0 Summon Spectre Frost Wraith">
    <Spectre id="Metadata/Monsters/Wraith/WraithSpookyColdSpectre"/>
  </Build>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Frost Wraith">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonSpectre" skillId="SummonSpectrePlayer" nameSpec="Spectre: Frost Wraith" variantId="SummonSpectre" level="20" quality="0" enabled="true" skillMinion="Metadata/Monsters/Wraith/WraithSpookyColdSpectre" skillMinionSkill="1"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="+200 to Spirit"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_companion_bloodfever_boar',
    title: 'PoE 2 1.0 — Tamed Companion Blood-fevered Tuskbeast Level 20 Attack DPS & 30% Spirit Reservation',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1" buildName="Oracle: PoE2 1.0 Tamed Companion Bloodfever Boar">
    <BeastCompanion id="Metadata/Monsters/BloodFeverKarui/BloodFeverBoar"/>
  </Build>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Bloodfever Boar">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonBeast" skillId="SummonBeastPlayer" nameSpec="Companion: Blood-fevered Tuskbeast" variantId="SummonBeast" level="20" quality="0" enabled="true" skillMinion="Metadata/Monsters/BloodFeverKarui/BloodFeverBoar" skillMinionSkill="1"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="+200 to Spirit"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_companion_werewolf_prowler',
    title: 'PoE 2 1.0 — Tamed Companion Werewolf Prowler Level 20 Attack DPS & 35.4% Spirit Reservation',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1" buildName="Oracle: PoE2 1.0 Tamed Companion Werewolf Prowler">
    <BeastCompanion id="Metadata/Monsters/Werewolves/WerewolfProwler1"/>
  </Build>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Werewolf Prowler">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonBeast" skillId="SummonBeastPlayer" nameSpec="Companion: Werewolf Prowler" variantId="SummonBeast" level="20" quality="0" enabled="true" skillMinion="Metadata/Monsters/Werewolves/WerewolfProwler1" skillMinionSkill="1"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="+200 to Spirit"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_sync2876_flicker_strike',
    title: 'PoE 2 1.0 — Flicker Strike Level 20 (+185% Repeat Attack Speed, 2 Power Charges)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1" buildName="Oracle: PoE2 1.0 Flicker Strike +185% Repeat Speed">
  </Build>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Flicker Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemFlickerStrike" skillId="FlickerStrikePlayer" nameSpec="Flicker Strike" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: Normal
Wrapped Quarterstaff
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="usePowerCharges" boolean="true"/>
      <Input name="overridePowerCharges" number="2"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_sync2822_covenant_beidat',
    title: 'PoE 2 1.0 — Spark + Covenant of Beidat (+15% More Spell Damage Global Buff)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1" buildName="Oracle: PoE2 1.0 Spark + Covenant of Beidat">
  </Build>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Covenant of Beidat">
        <Gem skillId="CovenantOfBeidatPlayer" nameSpec="Covenant of Beidat" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_sync2937_uhtred_constellation',
    title: 'PoE 2 1.0 — Seismic Cry + Uhtred\'s Constellation (50% Less Cooldown Recovery)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1" buildName="Oracle: PoE2 1.0 Seismic Cry + Uhtred Constellation">
  </Build>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Seismic Cry">
        <Gem gemId="Metadata/Items/Gems/SkillGemSeismicCry" skillId="SeismicCryPlayer" nameSpec="Seismic Cry" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemUhtredsConstellation" skillId="SupportUhtredsConstellationPlayer" nameSpec="Uhtred's Constellation" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_beidats_gaze_pale_sovereign_mana',
    title: "PoE 2 1.0 — Beidat's Gaze and five Mana items with Pale Sovereign's Demand",
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="96" targetVersion="0_1" className="Witch" ascendClassName="Infernalist" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="1" nodes="54447,44871,56216,9485,60685,1826,39037,11672,40783,15358,10320,14548,3443,55180,28544,32699,7793,18348,19482,36564,46213">
      <Sockets><Socket nodeId="28544" itemId="1"/></Sockets>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Pale Sovereign's Demand
Diamond
Implicits: 0
Grants Moderate Anima Affinity
Grants Greater Anima Affinity
    </Item>
${['Gold Ring', 'Gold Ring', 'Gold Amulet', 'Heavy Belt', 'Stocky Mitts'].map((base, i) => `    <Item id="${i + 2}">
Rarity: RARE
Oracle Reserve
${base}
Implicits: 0
{unscalable}{tags:resource,mana}+100 to maximum Mana
    </Item>`).join('\n')}
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="2"/>
      <Slot name="Ring 2" itemId="3"/>
      <Slot name="Amulet" itemId="4"/>
      <Slot name="Belt" itemId="5"/>
      <Slot name="Gloves" itemId="6"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_agnar_weapon_set2_eviscerate',
    title: 'PoE 2 1.0 — Agnar on weapon set 2, Eviscerate against a frozen enemy',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="2" buildName="Oracle: PoE2 1.0 Agnar Eviscerate">
  </Build>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="9" classInternalId="9" ascendClassId="0" nodes="47175,46213"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="false" set2="true" label="Eviscerate">
        <Gem gemId="Metadata/Items/Gems/SkillGemEviscerate" skillId="EvisceratePlayer" nameSpec="Eviscerate" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1" weaponSet="2">
    <Item id="1">
Rarity: Normal
Corroded Longsword
    </Item>
    <Item id="2">
Rarity: UNIQUE
Agnar
Vampiric Longsword
Implicits: 2
Grants Skill: Level 20 Fangs of Agnar
Leeches 10% of Physical Damage as Life
Hits with this Weapon have 3 to 6 Added Cold Damage per Player Level
+6% to Critical Hit Chance
+15% to Critical Damage Bonus
Hits with this Weapon Penetrate 50% Cold Resistance against Frozen Enemies
75% increased Immobilisation Buildup
Life Leech recovers based on your Cold damage as well as Physical damage
    </Item>
    <ItemSet id="1" weaponSet="2">
      <Slot name="Weapon 1 Swap" itemId="2"/>
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="useFrenzyCharges" boolean="true"/>
      <Input name="overrideFrenzyCharges" number="3"/>
      <Input name="enemyLevel" number="82"/>
      <Input name="conditionEnemyFrozen" boolean="true"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_sync2822_eviscerate_frenzy',
    title: 'PoE 2 1.0 — Eviscerate Level 20 + Corroded Longsword (2 Frenzy Charges, 6 Strikes)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1" buildName="Oracle: PoE2 1.0 Eviscerate 2 Frenzy Charges">
  </Build>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="9" classInternalId="9" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Eviscerate">
        <Gem gemId="Metadata/Items/Gems/SkillGemEviscerate" skillId="EvisceratePlayer" nameSpec="Eviscerate" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: Normal
Corroded Longsword
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="useFrenzyCharges" boolean="true"/>
      <Input name="overrideFrenzyCharges" number="2"/>
    </ConfigSet>
  </Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_sword_slash_two_hand',
    title: 'PoE 2 1.0 — Two-Handed Sword Slash (Flamberge)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1" buildName="Oracle: PoE2 1.0 Two-Handed Sword Slash"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="9" classInternalId="9" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Sword Slash">
        <Gem skillId="Melee2HSwordPlayer" nameSpec="Sword Slash" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Flamberge
Flamberge
Implicits: 0
100% increased Physical Damage
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="Your Hits can&apos;t be Evaded"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v1_poisonburst_poison_burst_cloud',
    title: 'PoE 2 1.0 — Poisonburst Arrow Part 2 Poison Burst (fakeHit Intrinsic Poison)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1" buildName="Oracle: PoE2 1.0 Poisonburst Arrow Poison Burst"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Poisonburst Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemPoisonburstArrow" skillId="PoisonBurstArrowPlayer" nameSpec="Poisonburst Arrow" level="20" quality="0" enabled="true"><StatSetIndex grantedEffect="PoisonBurstArrowPlayer" index="2"/><StatSetCalcsIndex grantedEffect="PoisonBurstArrowPlayer" index="2"/></Gem>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Bow
Warmonger Bow
Implicits: 0
Adds 100 to 100 Physical Damage
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="Your Hits can&apos;t be Evaded
Targets can be affected by +1 of your Poisons at the same time"/></ConfigSet></Config>
  <Notes/>
</PathOfBuilding2>`,
  },
  ...acidicConcoctionBenchmarks.map(bench => bench.id.startsWith('poe2_v1_acidic_concoction_')
    ? { ...bench, xml: bench.xml.replace('nodes="50459,', `nodes="50459,${campaignNodes},`) } : bench),
  ...poe2MechanismBenchmarks(),
  ...toxicQuiverBenchmarks,
  ...v1ParityBenchmarks,
  // Upstream 1.0 represents the default campaign rewards as allocated quest passives.
  {
    id: 'poe2_v1_original_sin_poison_presence',
    title: 'PoE 2 1.0 — Original Sin and Poisonburst Arrow against 50% Chaos Resistance in Presence',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,9654,14354,17386,34570,46213,48343,49123,49308,55625"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemPoisonburstArrow" skillId="PoisonBurstArrowPlayer" nameSpec="Poisonburst Arrow" level="20" quality="0" enabled="true">
      <StatSetIndex grantedEffect="PoisonBurstArrowPlayer" index="2"/><StatSetCalcsIndex grantedEffect="PoisonBurstArrowPlayer" index="2"/>
    </Gem>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Bow
Warmonger Bow
Implicits: 0
Adds 100 to 100 Physical Damage
    </Item>
    <Item id="2">
Rarity: UNIQUE
Original Sin
Amethyst Ring
Implicits: 1
+10% to Chaos Resistance
100% of Elemental Damage Converted to Chaos Damage
+20% to Chaos Resistance
Chaos Resistance of Enemies in your Presence is 0
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Ring 1" itemId="2"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyDistance" number="20"/>
    <Input name="enemyChaosResist" number="50"/>
    <Input name="enemyArmour" number="0"/>
    <Input name="customMods" string="Your Hits can&apos;t be Evaded
Targets can be affected by +1 of your Poisons at the same time"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  // Isolate Fire mitigation outside Presence. Upstream leaves "their" unparsed
  // on the belt, so the in-Presence enemy gain is checked separately.
  {
    id: 'poe2_v1_molten_tenet_fire_armour',
    title: 'PoE 2 1.0 — Molten Tenet with Boneshatter and 38% of Armour applying to Fire Damage',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175,9654,14354,17386,34570,46213,48343,49123,49308,55625"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemBoneshatter" skillId="BoneshatterPlayer" nameSpec="Boneshatter" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Massive Greathammer
Implicits: 0
    </Item>
    <Item id="2">
Rarity: UNIQUE
Molten Tenet
Plate Belt
Implicits: 2
+160 to Armour
Has 1 Charm Slot
Gain 10% of Physical Damage as Extra Fire Damage
+15 to Strength
+38% to Fire Resistance
+38% of Armour also applies to Fire Damage
Enemies in your Presence Gain 10% of their Physical Damage as Extra Fire Damage
10% of Fire Damage prevented Recouped as Life
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Belt" itemId="2"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyDistance" number="90"/>
    <Input name="enemyArmour" number="0"/>
    <Input name="customMods" string="Your Hits can&apos;t be Evaded
Never deal Critical Hits
+5000 to Armour"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  // Original Sin converts both the weapon's Fire and Explosive Grenade's skill conversion.
  // Molten Tenet then gains Fire from the remaining 20% Physical outside Presence.
  {
    id: 'poe2_v1_original_sin_molten_tenet_gain',
    title: 'PoE 2 1.0 — Original Sin and Molten Tenet on Explosive Grenade',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175,9654,14354,17386,34570,46213,48343,49123,49308,55625"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemExplosiveGrenade" skillId="ExplosiveGrenadePlayer" nameSpec="Explosive Grenade" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Crossbow
Trarthan Cannon
Implicits: 0
Adds 100 to 100 Fire Damage
    </Item>
    <Item id="2">
Rarity: UNIQUE
Molten Tenet
Plate Belt
Implicits: 2
+160 to Armour
Has 1 Charm Slot
Gain 10% of Physical Damage as Extra Fire Damage
+15 to Strength
+38% to Fire Resistance
+38% of Armour also applies to Fire Damage
Enemies in your Presence Gain 10% of their Physical Damage as Extra Fire Damage
10% of Fire Damage prevented Recouped as Life
    </Item>
    <Item id="3">
Rarity: UNIQUE
Original Sin
Amethyst Ring
Implicits: 1
+10% to Chaos Resistance
100% of Elemental Damage Converted to Chaos Damage
+20% to Chaos Resistance
Chaos Resistance of Enemies in your Presence is 0
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Belt" itemId="2"/><Slot name="Ring 1" itemId="3"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyDistance" number="90"/>
    <Input name="enemyFireResist" number="0"/>
    <Input name="enemyChaosResist" number="0"/>
    <Input name="enemyArmour" number="0"/>
    <Input name="customMods" string="Your Hits can&apos;t be Evaded
Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
);

// Both engines prune disconnected passives. Keep the Mercenary paths to
// Unexpected Finesse, Spray and Pray, Blurred Motion and Ether Flow, respectively.
const movementNodes = [
  '50986,59915,7741,42500,59881,54417,49657,63526,48635,21755,56608,56978,64665,51847,33974,31189',
  '21274,39298,38814,17118,18923,24922,17077,51463,4364,23736',
  '34201,20952,17702,51048,49231,5049,11153,42177',
  '38463,30657,24786,24287,34015,48116,2582,27705,48773,15671,14267,30808,15775,722,31765,59538,47976,14446,61403,48736,3251,10131,33345,61923,16256',
  campaignNodes,
].join(',');
for (const moving of [false, true]) {
  ORACLE_BENCHMARKS.push({
    id: moving ? 'poe2_v1_condition_moving' : 'poe2_v1_condition_moving_off',
    title: `PoE 2 1.0 — Sword Slash with movement passives (moving ${moving ? 'on' : 'off'})`,
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="9" classInternalId="9" ascendClassId="0" nodes="${movementNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem skillId="Melee2HSwordPlayer" nameSpec="Sword Slash" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Flamberge
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="conditionMoving" boolean="${moving}"/>
    <Input name="customMods" string="+1000 to Evasion Rating"/>
    <Input name="enemyEvasion" number="3000"/>
    <Input name="enemyArmour" number="0"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  });
}

ORACLE_BENCHMARKS.push({
  id: 'poe2_v1_barrage_cradle_of_blood_wasting',
  title: 'PoE 2 1.0 — Barrage repeats + Cradle of Blood (Bloodwell 30 charges) + Abyssal Wasting on hit',
  game: 'poe2',
  xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrowPlayer" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemBarrage" skillId="BarragePlayer" nameSpec="Barrage" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: MAGIC
Heavy Shortbow
Implicits: 0
Adds 40 to 80 Physical Damage to Attacks
    </Item>
    <Item id="2">
Rarity: UNIQUE
Cradle of Blood
Anemic Flask
Quality: 0
Implicits: 0
No Mana Recovery
200% increased maximum Charges
Requires no charge to use
Consumes all charges when used to grant Bloodwell for 10 seconds
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Flask 2" itemId="2" active="true"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="useFrenzyCharges" boolean="true"/>
    <Input name="overrideFrenzyCharges" number="3"/>
    <Input name="bloodwellChargesConsumed" number="30"/>
    <Input name="enemyLightningResist" number="0"/>
    <Input name="enemyPhysicalDamageReduction" number="0"/>
    <Input name="enemyArmour" number="0"/>
    <Input name="enemyEvasion" number="0"/>
    <Input name="customMods" string="Your Hits can&apos;t be Evaded
Never deal Critical Hits
20% increased Damage during any Mana Flask Effect
25% increased Damage if you&apos;ve used a Mana Flask in the past 8 seconds
Inflict Abyssal Wasting on Hit
Abyssal Wasting also applies -20% to Lightning Resistance"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
});

ORACLE_BENCHMARKS.push(
  {
    id: 'poe2_v101_stormweaver_merged_shaper_and_clusters',
    title: 'PoE 2 1.0.1 — Stormweaver Chill-branch Shaper of Storms (29398 -> 39640) + Harmony of Elements, Infinite Incantation & Burnout',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="Stormweaver" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="1" nodes="54447,44871,56216,9485,60685,1826,39037,57710,8616,46819,14543,5314,29009,59362,45885,54521,47168,59154,49751,16395,26821,52548,64037,23091,63021,46300,52774,5084,35324,53975,33254,55104,19125,39515,23450,558,11366,40721,13673,61985,29398,39640,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyFireResist" number="0"/>
    <Input name="spellsEchoedRecently" number="4"/>
    <Input name="customMods" string="Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v101_oracle_entwined_realities_very_large_jump',
    title: 'PoE 2 1.0.1 — Druid Oracle Entwined Realities Very Large (1260px) jump to Sling Shots (55308 at 1016.73px > 966px Medium)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Druid" ascendClassName="Oracle" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="11" classInternalId="11" ascendClassId="1" nodes="61525,42761,11335,5571,47190,32905,50084,45923,52319,48305,37629,55933,32194,28002,49547,55308,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyFireResist" number="0"/>
    <Input name="customMods" string="Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v101_infiltrator_forge_and_spirit_reservation',
    title: 'PoE 2 1.0.1 — Shadow Infiltrator non-chosen persistent Spirit reservation baseline (Herald of Ash 30 Spirit)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Shadow" ascendClassName="Infiltrator" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="4" classInternalId="4" ascendClassId="2" nodes="44683,45406,13317,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemHeraldOfAsh" skillId="HeraldOfAshPlayer" nameSpec="Herald of Ash" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Bloodletting Dagger
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyFireResist" number="0"/>
    <Input name="customMods" string="Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v101_assassin_prosperos_pact_hulking_coins_and_traps',
    title: "PoE 2 1.0.1 — Shadow Assassin Prospero's Pact, Explosives Expert, paired Prospero's Coins 1x Hulking Form & Fire Trap FullDPS",
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Shadow" ascendClassName="Assassin" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="4" classInternalId="4" ascendClassId="1" nodes="44683,10364,55342,17248,53960,8975,61196,56045,11604,17088,16387,51741,57821,31765,722,39192,21486,36499,9609,59538,34912,62496,8644,27417,64295,33964,5162,43404,1053,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireTrap" skillId="FireTrapPlayer" nameSpec="Fire Trap" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Amphora Trap
Implicits: 0
    </Item>
    <Item id="2">
Rarity: MAGIC
Prospero's Coin
Implicits: 0
7% increased maximum Life
Gain 10% of Damage as Extra Physical Damage
10% increased Attack Area of Effect
    </Item>
    <Item id="3">
Rarity: MAGIC
Prospero's Coin
Implicits: 0
+60 to maximum Life
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Prospero's Coin 1" itemId="2"/>
      <Slot name="Prospero's Coin 2" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyFireResist" number="0"/>
    <Input name="enemyArmour" number="0"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
);

const duelistCravingSlaughterNodes =
  '50986,59779,42350,61438,28510,45969,25374,16168,54232,44659,36629,16725,27373,53405,17468,22616,14654,58295,47263,18448,30141,20874,28982,41768,46399,589,14509,9323';

ORACLE_BENCHMARKS.push(
  {
    id: 'poe2_v0974_generic_exposure_30_potent_frostbomb_pinnacle',
    title: 'PoE 2 1.0.1 — 30% Generic Config Fire Exposure scaled by Frost Bomb + Potent Exposure vs Pinnacle Boss (50% Fire Resist)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFrostBomb" skillId="FrostBombPlayer" nameSpec="Frost Bomb" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gem/SupportGemPotentExposure" skillId="SupportPotentExposurePlayer" nameSpec="Potent Exposure" level="1" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Pinnacle"/>
    <Input name="enemyFireResist" number="50"/>
    <Input name="conditionEnemyFireExposure" boolean="true"/>
    <Input name="customMods" string="Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_enduring_legacy_banners_ezomyte_craving_slaughter',
    title: 'PoE 2 1.0.1 — Duelist Knight Enduring Legacy (10% eff, 2 Banners = 109 Spirit) + Ezomyte Standard Elemental Weakness + Craving Slaughter (+15 Max Rage)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="Knight" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="3" classInternalId="3" ascendClassId="2" nodes="${duelistCravingSlaughterNodes},39383,3731,36189,${campaignNodes}" masteryEffects="{36189,55212}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem skillId="Melee2HSwordPlayer" nameSpec="Sword Slash" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" slot="Body Armour" source="Item:1:The Fallen Formation, Lamellar Mail">
      <Gem gemId="Metadata/Items/Gems/SkillGemEnduringLegacyReservation" skillId="EnduringLegacyReservationPlayer" nameSpec="Enduring Legacy" level="16" quality="0" enabled="true" fromItem="true"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemWarBanner" skillId="WarBannerPlayer" nameSpec="War Banner" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemDefianceBanner" skillId="DefianceBannerPlayer" nameSpec="Defiance Banner" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" source="Tree:36189">
      <Gem gemId="Metadata/Items/Gems/SkillGemCulturalBannerEzomyte" skillId="CulturalBannerEzomytePlayer" nameSpec="Ezomyte Standard" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemElementalWeakness" skillId="ElementalWeaknessPlayer" nameSpec="Elemental Weakness" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
The Fallen Formation
Lamellar Mail
League: Dawn of the Hunt
Version: Pre 1.0.0
Version: Current
Selected Version: 2
Selected Variant Group: 1=1
Variant: Armour and Evasion
Implicits: 2
{version:2}Grants Skill: Level 16 Enduring Legacy
{version:2}18% increased Cooldown Recovery Rate
{version:2}100% increased Armour and Evasion
{version:2}+60 to Spirit
{version:2}+15 to Strength and Dexterity
10 Life Regeneration per second
    </Item>
    <Item id="2">
Rarity: NORMAL
Flamberge
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="bannerPlanted" boolean="true"/>
    <Input name="multiplierRage" number="45"/>
    <Input name="enemyFireResist" number="50"/>
    <Input name="enemyArmour" number="0"/>
    <Input name="enemyEvasion" number="0"/>
    <Input name="customMods" string="Your Hits can&apos;t be Evaded
Never deal Critical Hits
10% increased Reservation Efficiency
Adds 20 to 40 Fire Damage to Attacks"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_oros_infernal_step_bejewelled_jewel',
    title: "PoE 2 1.0.1 — Oro's Sacrifice (Twilight Longsword S J: 1 Rune + 1 Ruby Jewel) Lv.13 Infernal Step repeat DPS",
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="3" classInternalId="3" ascendClassId="0" nodes="50986,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" slot="Weapon 1" source="Item:1:Oro's Sacrifice, Twilight Longsword">
      <Gem gemId="Metadata/Items/Gems/SkillGemInfernalStep" skillId="InfernalStepPlayer" nameSpec="Infernal Step" level="13" quality="0" enabled="true" fromItem="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Oro&apos;s Sacrifice
Twilight Longsword
Sockets: S J
Implicits: 2
Grants Skill: Level 13 Infernal Step
Bejewelled
No Physical Damage
Adds 251 to 371 Fire Damage
20% increased Attack Speed
Hits with this Weapon always Ignite targets that are on Full Life
Gain 12% of Damage as Extra Fire Damage per Sacrificial Flame
Gain 1 Sacrificial Flame when you use Infernal Step
    </Item>
    <Item id="2">
Rarity: MAGIC
Ruby
Implicits: 0
15% increased Fire Damage
8% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 1 Jewel Socket 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="conditionEnemyFullLife" boolean="true"/>
    <Input name="enemyFireResist" number="50"/>
    <Input name="enemyArmour" number="0"/>
    <Input name="enemyEvasion" number="0"/>
    <Input name="customMods" string="Your Hits can&apos;t be Evaded
Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_skittering_stone_two_shield_wall_full_dps',
    title: 'PoE 2 1.0.1 — Warrior Shield Wall + Skittering Stone II (12x SkitteringStone minions, +150 Str scaling & FullDPS)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="2" mainActiveSkillCalcs="2" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemShieldWall" skillId="ShieldWallPlayer" nameSpec="Shield Wall" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemSkitteringStoneSupportTwo" skillId="SupportSkitteringStonePlayerTwo" nameSpec="Skittering Stone II" level="1" quality="0" count="12" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Wooden Club
Implicits: 0
    </Item>
    <Item id="2">
Rarity: NORMAL
Splintered Tower Shield
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyArmour" number="0"/>
    <Input name="enemyEvasion" number="0"/>
    <Input name="customMods" string="+150 to Strength"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_waistgate_swapped_flasks_pandemonius_frozen',
    title: 'PoE 2 1.0.1 — Waistgate swapped flasks (Mana in Flask 1 + Life in Flask 2 -> Arcane Surge) + The Pandemonius Frozen Cold Res inversion',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFrostbolt" skillId="FrostboltPlayer" nameSpec="Frostbolt" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Waistgate
Heavy Belt
Implicits: 2
Has 2 Charm Slots
25% increased Stun Threshold
+65 to maximum Life
+65 to maximum Mana
25% increased Flask Life Recovery rate
25% increased Flask Mana Recovery rate
Life and Mana Flasks can be equipped in either slot
    </Item>
    <Item id="2">
Rarity: UNIQUE
The Pandemonius
Lapis Amulet
Implicits: 1
+12 to Intelligence
+75% to Cold Resistance
Hits treat Frozen Enemy Monster Elemental Resistance values as inverted
Blind Chilled enemies on Hit
    </Item>
    <Item id="3">
Rarity: NORMAL
Ultimate Mana Flask
Implicits: 0
    </Item>
    <Item id="4">
Rarity: NORMAL
Ultimate Life Flask
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Belt" itemId="1"/>
      <Slot name="Amulet" itemId="2"/>
      <Slot name="Flask 1" itemId="3" active="true"/>
      <Slot name="Flask 2" itemId="4" active="true"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="conditionEnemyFrozen" boolean="true"/>
    <Input name="conditionEnemyChilled" boolean="true"/>
    <Input name="enemyColdResist" number="50"/>
    <Input name="customMods" string="Never deal Critical Hits
Gain Arcane Surge when you use a Mana Flask"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_rathpith_zerphi_sentry_xoph_uniques',
    title: "PoE 2 1.0.1 — Rathpith non-channelling Spell Damage per Life + Zerphi's Soul Eater degen/regen + The Sentry 200% faster Ignite cap + Xoph taken-as-Fire",
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="multiplierSoulEater" number="10"/>
    <Input name="multiplierIgniteAppliedRecently" number="25"/>
    <Input name="enemyFireResist" number="0"/>
    <Input name="customMods" string="Never deal Critical Hits
100% chance to Ignite
+500 to maximum Life
50 Life Regeneration per second
Soul Eater
Non-Channelling Skills deal 10% increased Spell Damage per 100 maximum Life
Lose 1% of maximum Life per second while you have a Soul
3% increased Life Regeneration rate per Soul
Ignites you inflict deal Damage 10% faster per Ignite you have inflicted Recently, up to a maximum of 200%
20% of Non-Fire Damage is taken as Fire Damage
+50 to Stun and Ailment Threshold"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_exposure_cold_support_potent_fireball_on',
    title: 'PoE 2 1.0.1 — Fireball + Cold Exposure support (generic InflictExposure) + Potent Exposure qualifies Config 30% Fire Exposure on Pinnacle (31% Fire Res)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
      <Gem nameSpec="Cold Exposure" level="1" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gem/SupportGemPotentExposure" skillId="SupportPotentExposurePlayer" nameSpec="Potent Exposure" level="1" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Pinnacle"/>
    <Input name="enemyFireResist" number="50"/>
    <Input name="conditionEnemyFireExposure" boolean="true"/>
    <Input name="customMods" string="Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_exposure_on_hit_toggle_off_no_leak',
    title: 'PoE 2 1.0.1 — Inflict Fire Exposure on Hit emits FireExposureChance (no Exposure when Config toggle is off: 50% Fire Res)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Pinnacle"/>
    <Input name="enemyFireResist" number="50"/>
    <Input name="conditionEnemyFireExposure" boolean="false"/>
    <Input name="customMods" string="Never deal Critical Hits
Inflict Fire Exposure on Hit"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_exposure_explicit_17_toggle_off',
    title: 'PoE 2 1.0.1 — Explicit -17% Fire Exposure on Hit applies -8% on Pinnacle (42% Fire Res) when Config toggle is off',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Pinnacle"/>
    <Input name="enemyFireResist" number="50"/>
    <Input name="conditionEnemyFireExposure" boolean="false"/>
    <Input name="customMods" string="Never deal Critical Hits
Inflict Fire Exposure on Hit, applying -17% to Fire Resistance"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_exposure_explicit_17_toggle_on_upgrades_to_30',
    title: 'PoE 2 1.0.1 — Explicit -17% Fire Exposure on Hit also qualifies Config 30% Fire Exposure when toggle is on (35% Pinnacle Fire Res)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Pinnacle"/>
    <Input name="enemyFireResist" number="50"/>
    <Input name="conditionEnemyFireExposure" boolean="true"/>
    <Input name="customMods" string="Never deal Critical Hits
Inflict Fire Exposure on Hit, applying -17% to Fire Resistance"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_exposure_lightning_support_potent_fireball_on',
    title: 'PoE 2 1.0.1 — Fireball + Lightning Exposure support (generic InflictExposure) + Potent Exposure qualifies Config 30% Fire Exposure on Pinnacle (31% Fire Res)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
      <Gem nameSpec="Lightning Exposure" level="1" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gem/SupportGemPotentExposure" skillId="SupportPotentExposurePlayer" nameSpec="Potent Exposure" level="1" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Pinnacle"/>
    <Input name="enemyFireResist" number="50"/>
    <Input name="conditionEnemyFireExposure" boolean="true"/>
    <Input name="customMods" string="Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_exposure_on_hit_toggle_on_applies_30',
    title: 'PoE 2 1.0.1 — Inflict Fire Exposure on Hit qualifies Config 30% Fire Exposure when toggle is on (35% Pinnacle Fire Res)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Pinnacle"/>
    <Input name="enemyFireResist" number="50"/>
    <Input name="conditionEnemyFireExposure" boolean="true"/>
    <Input name="customMods" string="Never deal Critical Hits
Inflict Fire Exposure on Hit"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_issue60_low_tolerance_additive_at_1_stack',
    title: 'PoE 2 v0.28.0 (#3059) — Low Tolerance (42959) disables when enemy PoisonStacks = 1 (enemy is Poisoned)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,56651,38143,43746,16460,24825,29479,50469,32701,26598,14658,22517,59644,42959,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem nameSpec="Poisonburst Arrow" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Bow
Shortbow
Implicits: 0
Adds 100 to 100 Physical Damage
100% chance to Poison on Hit
100% increased Magnitude of Poison you inflict
Targets can be affected by +3 of your Poisons at the same time
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="None"/>
    <Input name="multiplierPoisonOnEnemy" number="1"/>
    <Input name="customMods" string="Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_issue60_low_tolerance_disabled_at_2_stacks',
    title: 'PoE 2 1.0.1 (Issue #60) — Low Tolerance (42959) disables when enemy PoisonStacks = 2 (> 1)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,56651,38143,43746,16460,24825,29479,50469,32701,26598,14658,22517,59644,42959,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem nameSpec="Poisonburst Arrow" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Bow
Shortbow
Implicits: 0
Adds 100 to 100 Physical Damage
100% chance to Poison on Hit
100% increased Magnitude of Poison you inflict
Targets can be affected by +3 of your Poisons at the same time
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="None"/>
    <Input name="multiplierPoisonOnEnemy" number="2"/>
    <Input name="customMods" string="Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_exposure_ring_on_hit_potent_fireball_on',
    title: 'PoE 2 1.0.1 — Iron Ring Inflict Fire Exposure on Hit + linked Potent Exposure on Fireball scales Config 30% Fire Exposure on Pinnacle (31% Fire Res)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gem/SupportGemPotentExposure" skillId="SupportPotentExposurePlayer" nameSpec="Potent Exposure" level="1" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Ring
Iron Ring
Implicits: 0
Inflict Fire Exposure on Hit
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Pinnacle"/>
    <Input name="enemyFireResist" number="50"/>
    <Input name="conditionEnemyFireExposure" boolean="true"/>
    <Input name="customMods" string="Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0974_exposure_ring_spells_only_potent_fireball_on',
    title: 'PoE 2 1.0.1 — Iron Ring Spells have 25% chance to inflict Fire Exposure on Hit + linked Potent Exposure on Fireball (31% Pinnacle Fire Res)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gem/SupportGemPotentExposure" skillId="SupportPotentExposurePlayer" nameSpec="Potent Exposure" level="1" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Ring
Iron Ring
Implicits: 0
Spells have 25% chance to inflict Fire Exposure on Hit
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Pinnacle"/>
    <Input name="enemyFireResist" number="50"/>
    <Input name="conditionEnemyFireExposure" boolean="true"/>
    <Input name="customMods" string="Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v101_cyclone_buffed_2h_sword',
    title: 'PoE 2 1.0.1 — Duelist Cyclone Lv20 buffed 72% attack multiplier with 2H Sword',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="3" classInternalId="3" ascendClassId="0" nodes="50986,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gem/SkillGemCyclone" skillId="CyclonePlayer" nameSpec="Cyclone" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Greatsword
Bastard Sword
Implicits: 0
Adds 100 to 100 Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyArmour" number="0"/>
    <Input name="customMods" string="Your Hits can't be Evaded
Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v101_cobra_lash_q20_extra_chaos',
    title: 'PoE 2 1.0.1 — Shadow Cobra Lash Lv20 Q20 (+20% Damage Gained as Extra Chaos) with Dagger',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Shadow" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="4" classInternalId="4" ascendClassId="0" nodes="44683,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemCobraLash" skillId="CobraLashPlayer" nameSpec="Cobra Lash" level="20" quality="20" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Bloodletting Dagger
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyArmour" number="0"/>
    <Input name="enemyChaosResist" number="0"/>
    <Input name="customMods" string="Your Hits can't be Evaded
Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v101_worldcutter_buffed_2h_sword',
    title: 'PoE 2 1.0.1 — Warrior Worldcutter Lv20 buffed 333% attack multiplier with 2H Sword',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemWorldcutter" skillId="WorldcutterPlayer" nameSpec="Worldcutter" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Greatsword
Bastard Sword
Implicits: 0
Adds 100 to 100 Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyArmour" number="0"/>
    <Input name="customMods" string="Your Hits can't be Evaded
Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0975_twice_corrupted_unique_sockets_catalyst_ring_jewel',
    title: 'PoE 2 1.0.1 — Twice Corrupted 3-socket unique plate (2 enchants + 1.22x corruptedRange + mutated), 20% Adaptive Catalyst Astramentis, and Ring 1 Jewel Socket 1 Sapphire (#61)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Test Plate
Full Plate
Sockets: S S S
Rune: Iron Rune
Rune: Iron Rune
Rune: Iron Rune
Implicits: 3
{enchant}50% increased Armour
{enchant}+1 to Level of all Skill Gems
+10 to Dexterity
{range:0.75}{corruptedRange:1.22}+(40-120) to maximum Life
{mutated}+25 to maximum Mana
Twice Corrupted
    </Item>
    <Item id="2">
Rarity: UNIQUE
Astramentis
Stellar Amulet
Catalyst: Adaptive
CatalystQuality: 20
Implicits: 1
{tags:attribute}+6 to all Attributes
{tags:attribute}+75 to all Attributes
-4 Physical Damage taken from Attack Hits
    </Item>
    <Item id="3">
Rarity: UNIQUE
Eshtera's Path
Lazuli Ring
Sockets: J
Implicits: 1
+25 to maximum Mana
You can only Socket Sapphire Jewels in this item
+15 to all Attributes
    </Item>
    <Item id="4">
Rarity: RARE
Test Sapphire
Sapphire
Implicits: 0
+8% to Cold Resistance
10% increased Spell Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Amulet" itemId="2"/>
      <Slot name="Ring 1" itemId="3"/>
      <Slot name="Ring 1 Jewel Socket 1" itemId="4"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="customMods" string="Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0976_presence_present_ally_on',
    title: 'PoE 2 1.0.1 — #37872 Presence Present (+35% Attack Damage while Ally in Presence) with multiplierNearbyAlly=1 (#62)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="9" classInternalId="9" ascendClassId="0" nodes="50986,59915,7741,42500,59881,54417,49657,63526,48635,21755,19223,53166,26194,37872,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrowPlayer" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Bow
Shortbow
Implicits: 0
Adds 100 to 100 Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyArmour" number="0"/>
    <Input name="enemyLightningResist" number="0"/>
    <Input name="multiplierNearbyAlly" number="1"/>
    <Input name="customMods" string="Your Hits can't be Evaded
Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0976_presence_present_ally_off',
    title: 'PoE 2 1.0.1 — #37872 Presence Present (+35% Attack Damage while Ally in Presence) with multiplierNearbyAlly=0 (#62)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="9" classInternalId="9" ascendClassId="0" nodes="50986,59915,7741,42500,59881,54417,49657,63526,48635,21755,19223,53166,26194,37872,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrowPlayer" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Bow
Shortbow
Implicits: 0
Adds 100 to 100 Physical Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyArmour" number="0"/>
    <Input name="enemyLightningResist" number="0"/>
    <Input name="multiplierNearbyAlly" number="0"/>
    <Input name="customMods" string="Your Hits can't be Evaded
Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_cultivated_adorned_rathpith',
    title: 'PoE 2 — Cultivated Rare Jewel effect and minion bonuses per player Life (#64)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,4739,22419,18407,47555,53697,3041,19240,46358,30979,44733,57373,38300,39716,31326,25970,50423,56547,12189,32859,15114,71,60028,${campaignNodes}">
    <Sockets><Socket nodeId="25970" itemId="1"/><Socket nodeId="60028" itemId="2"/></Sockets>
  </Spec></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemSkeletalSniper" skillId="SummonSkeletalSnipersPlayer" nameSpec="Skeletal Sniper" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
The Adorned
Diamond
Implicits: 0
{mutated}25% increased Effect of Jewel Socket Passive Skills
{mutated}containing Corrupted Rare Jewels
Corrupted
    </Item>
    <Item id="2">
Rarity: RARE
Test Jewel
Sapphire
Implicits: 0
+12% to Cold Resistance
Corrupted
    </Item>
    <Item id="3">
Rarity: UNIQUE
Rathpith Globe
Sacred Focus
Implicits: 0
{mutated}Lose 4% of maximum Life per second
{mutated}Minions have 2% increased Critical Hit Chance per 100 player maximum Life
{mutated}Minions deal 7% increased Damage per 100 player maximum Life
Corrupted
    </Item>
    <Item id="4">
Rarity: RARE
Test Ring
Gold Ring
Implicits: 0
+1000 to maximum Life
    </Item>
    <ItemSet id="1"><Slot name="Weapon 2" itemId="3"/><Slot name="Ring 1" itemId="4"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0"/></ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_alloy_ward_resistance',
    title: 'PoE 2 — Verisium Alloy attack speed, missing Runic Ward and ranged versus flat resistances (#65)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="9" classInternalId="9" ascendClassId="0" nodes="50986,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrowPlayer" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Bow
Shortbow
Implicits: 0
Adds 100 to 100 Physical Damage
    </Item>
    <Item id="2">
Rarity: RARE
Alloy Test
Gold Ring
Catalyst: Xoph's
CatalystQuality: 20
Implicits: 1
{tags:resistance,fire}+10% to Fire Resistance
{range:1}(20-30)% increased Explicit Resistance Modifier magnitudes
{range:0.5}{tags:fire,resistance}+(21-25)% to Fire Resistance
{range:1}{tags:cold,resistance}+(27-33)% to Cold Resistance
{range:1}(7-9)% increased Attack Speed
{range:1}+(37-49) to maximum Runic Ward
    </Item>
    <Item id="3">
Rarity: RARE
Test Gloves
Stocky Mitts
Implicits: 0
{range:1}(10-15)% increased Attack Speed while missing Runic Ward
    </Item>
    <Item id="4">
Rarity: RARE
Clipboard Ring
Gold Ring
Implicits: 1
(6-15)% increased Rarity of Items found
{crafted}30% increased Explicit Resistance Modifier magnitudes
+40% to Fire Resistance
+34% to Lightning Resistance
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Ring 1" itemId="2"/>
      <Slot name="Ring 2" itemId="4"/>
      <Slot name="Gloves" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="conditionMissingRunicWard" boolean="true"/>
    <Input name="enemyArmour" number="0"/>
    <Input name="enemyLightningResist" number="0"/>
    <Input name="customMods" string="Your Hits can't be Evaded
Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0280_low_tolerance_additive_at_0_stacks',
    title: 'PoE 2 v0.28.0 (#3059) — Low Tolerance (42959) adds +60% into AilmentMagnitude INC pool when enemy PoisonStacks = 0 (not Poisoned)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,56651,38143,43746,16460,24825,29479,50469,32701,26598,14658,22517,59644,42959,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem nameSpec="Poisonburst Arrow" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Bow
Shortbow
Implicits: 0
Adds 100 to 100 Physical Damage
100% chance to Poison on Hit
100% increased Magnitude of Poison you inflict
Targets can be affected by +3 of your Poisons at the same time
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="None"/>
    <Input name="multiplierPoisonOnEnemy" number="0"/>
    <Input name="customMods" string="Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0280_parry_cannot_evade',
    title: 'PoE 2 v0.28.0 (#3060) — Parry Debuff makes attacks against Parried enemies non-evadable (100% HitChance vs 1000 Evasion)',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="47175,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem skillId="Melee1HMacePlayer" nameSpec="Mace Strike" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemParry" skillId="ParryPlayer" nameSpec="Parry" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Mace
Wooden Club
Implicits: 0
Adds 100 to 100 Physical Damage
    </Item>
    <Item id="2">
Rarity: NORMAL
Leather Buckler
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="parryActive" boolean="true"/>
    <Input name="enemyEvasion" number="1000"/>
    <Input name="enemyArmour" number="0"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0280_item_granted_fireball_level_scaling',
    title: 'PoE 2 v0.28.0 (#3048) — Item-granted Lv19 Fireball on Ring scales to Lv22 with +3 Spell Skills while ignoring +1 Cold Skills',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill slot="Ring 1" source="Item:1:Test Ring, Gold Ring" enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem skillId="FireballPlayer" nameSpec="Fireball" level="19" quality="0" fromItem="true" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Ring
Gold Ring
Implicits: 1
Grants Skill: Level 19 Fireball
+3 to Level of all Spell Skills
+1 to Level of all Cold Skills
+200 to Intelligence
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="customMods" string="Never deal Critical Hits
Cannot Ignite"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0280_geyser_archmage_free_cost',
    title: 'PoE 2 v0.28.0 (#3047) — Native no-cost-table Geyser gains Archmage extra Lightning damage while remaining at 0 ManaCost',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem skillId="GeyserPlayer" nameSpec="Geyser" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemArchmage" skillId="ArchmagePlayer" nameSpec="Archmage" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Ring
Gold Ring
Implicits: 0
+500 to maximum Mana
+200 to Spirit
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="customMods" string="Never deal Critical Hits
Cannot Ignite"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0280_acidic_concoction_poisons_converted_2',
    title: 'PoE 2 v0.28.0 (#3036) — Pathfinder Acidic Concoction Gas Cloud scales 1.6x DPS with 2 Poisons Converted',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="Pathfinder" bandit="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="2" nodes="50459,${campaignNodes},1583,49503,57141"><Overrides><VariantOverride nodeId="57141" effectId="58379"/></Overrides></Spec></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill source="Tree:57141" enabled="true" mainActiveSkill="1" set1="true" set2="true">
    <Gem skillId="AcidicConcoctionPlayer" nameSpec="Acidic Concoction" level="20" quality="0" statSetIndex="2" statSetIndexCalcs="2" enabled="true">
      <StatSetIndex grantedEffect="AcidicConcoctionPlayer" index="2"/><StatSetCalcsIndex grantedEffect="AcidicConcoctionPlayer" index="2"/>
    </Gem>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="multiplierPoisonsConverted" number="2"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0280_living_lightning_bolt_full_dps',
    title: 'PoE 2 v0.28.0 (#3050) — Fireball with added Lightning damage + Living Lightning II contributes Living Bolt to FullDPS',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SupportGemLivingLightningTwo" skillId="SupportLivingLightningPlayerTwo" nameSpec="Living Lightning II" level="1" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="customMods" string="Adds 10 to 20 Lightning Damage to Spells
Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_v0280_invoker_unbound_avatar',
    title: 'PoE 2 v0.28.0 (#2983) — Monk Invoker Unbound Avatar (64031) with Unbound enabled grants 50% more Elemental Damage and cross-elemental Ignite on Comet',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Monk" ascendClassName="Invoker" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="10" classInternalId="10" ascendClassId="2" nodes="44683,9994,17268,7621,55611,64031,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemComet" skillId="CometPlayer" nameSpec="Comet" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill source="Tree:64031" enabled="true" mainActiveSkill="1" set1="true" set2="true">
      <Gem skillId="UnboundAvatarPlayer" nameSpec="Unbound Avatar" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="Unbound" boolean="true"/>
    <Input name="customMods" string="100% chance to Ignite
Never deal Critical Hits"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
);

for (const [id, jewel, keystone, seed, faction] of [
  ['poe2-timeless-heroic-tragedy-medved-38615', 'Heroic Tragedy', 'Circular Teachings',
    'Remembrancing 100 songworthy deeds by the line of Medved', 'Kalguur'],
  ['poe2-timeless-undying-hate-amanamu-38615', 'Undying Hate', 'Sacrifice of Flesh',
    'Glorifying the defilement of 100 souls in tribute to Amanamu', 'Abyssals'],
] as const) {
  ORACLE_BENCHMARKS.push({
    id,
    title: `PoE 2 — ${jewel} at 38615 replaces Pain Attunement with ${keystone}`,
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,4739,22419,18407,47555,53697,3041,59795,10156,6744,49357,32194,28002,49938,30494,11741,39131,55596,45569,2672,28267,38615,47931,33722,55048,${campaignNodes}">
    <Sockets><Socket nodeId="38615" itemId="1"/></Sockets>
  </Spec></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
${jewel}
Timeless Jewel
Limited to: 1 Historic
Radius: Very Large
Implicits: 0
${seed}
Passives in radius are Conquered by the ${faction}
Historic
  </Item><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="+100 to Dexterity
+1000 to Armour"/></ConfigSet></Config>
</PathOfBuilding2>`,
  });
}

const witchPathTo60735 = '54447,44871,56216,9485,60685,42736,4203,30555,53960,8975,61196,56045,24647,43691,21746,32701,29517,65009,60505,28050,63888,11882,42460,46182,33838,60735';
for (const { id, title, jewel, nodes, seed, faction, override } of [
  {
    id: 'poe2-timeless-heroic-tragedy-5998-60735-conquered',
    title: 'PoE 2 — Heroic Tragedy 5998 turns Staggering Wounds into Natural Energies',
    jewel: 'Heroic Tragedy',
    nodes: '21280,30047,18882,29941,28268,61104',
    seed: 'Remembrancing 5998 songworthy deeds by the line of Medved',
    faction: 'Kalguur',
    override: '',
  },
  {
    id: 'poe2-timeless-undying-hate-15242-60735-desecrated-override',
    title: 'PoE 2 — Undying Hate 15242 grants Kingslayer with at least 100 Tribute',
    jewel: 'Undying Hate',
    nodes: '63086,24525,56270,57517,65059,35901',
    seed: 'Glorifying the defilement of 15242 souls in tribute to Amanamu',
    faction: 'Abyssals',
    // Five conquered small passives supply the remaining 25 Tribute.
    override: '\n+75 to Tribute\n{desecrated}One Conquered Notable Passive Skill becomes Kingslayer',
  },
]) {
  ORACLE_BENCHMARKS.push({
    id, title, game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="${witchPathTo60735},${nodes},${campaignNodes}">
    <Sockets><Socket nodeId="60735" itemId="1"/></Sockets>
  </Spec></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: UNIQUE
${jewel}
Timeless Jewel
Limited to: 1 Historic
Radius: Very Large
Implicits: 0
${seed}
Passives in radius are Conquered by the ${faction}
Historic${override}
  </Item><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Boss"/>
    <Input name="customMods" string="+100 to maximum Energy Shield"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  });
}

ORACLE_BENCHMARKS.push(
  {
    id: 'poe1_eldritch_pinnacle_gloves',
    title: 'PoE 1 — Exarch maximum Cold Resistance in Pinnacle Presence and Eater spell suppression',
    game: 'poe1',
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1">
    <Gem skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Frost Grip
Titan Gauntlets
Quality: 0
Implicits: 2
{exarch}While a Pinnacle Atlas Boss is in your Presence, +3% to maximum Cold Resistance
{eater}+5% chance to Suppress Spell Damage
+150% to Cold Resistance
Searing Exarch Item
Eater of Worlds Item
  </Item><ItemSet id="1"><Slot name="Gloves" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  // Capture build.calcsTab.mainOutput.ReqDex and ReqStr after OnFrame as well.
  // Level 1 Lightning Arrow leaves both requirements determined by equipment.
  {
    id: 'poe2_local_bow_attribute_requirements',
    title: 'PoE 2 — Warmonger Bow with 20% reduced Attribute Requirements and unmodified Burnished Gauntlets',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" activeWeaponSet="1" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrowPlayer" nameSpec="Lightning Arrow" level="1" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Light Reach
Warmonger Bow
Quality: 0
Implicits: 0
20% reduced Attribute Requirements
  </Item><Item id="2">
Rarity: NORMAL
Burnished Gauntlets
Quality: 0
  </Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Gloves" itemId="2"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0"/><Input name="enemyEvasion" number="0"/></ConfigSet></Config>
</PathOfBuilding2>`,
  },
  // Capture mainOutput.ReqStr, ReqDex, StrRequirementsOnGloves and DexRequirementsOnGloves.
  // 125% distinguishes per-slot ceiling from rounding to the nearest point of Armour.
  {
    id: 'poe2_local_glove_requirements_heavy_armour',
    title: 'PoE 2 — Heavy Armour scales with reduced Strength requirements on Burnished Gauntlets',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="1" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Light Grip
Burnished Gauntlets
Quality: 0
Implicits: 0
20% reduced Attribute Requirements
  </Item><ItemSet id="1"><Slot name="Gloves" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="customMods" string="Gain Armour equal to 125% of total Strength Requirements of Equipped Boots, Gloves and Helmet"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2-triggered-impaling-blade-lv17',
    title: 'PoE 2 1.0 — Level 17 Impaling Blade with Heft, Heavy Swing, Magnified Area II and Brutality II',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="Master at Arms" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="3" classInternalId="3" ascendClassId="1" ascendancyInternalId="Duelist1" nodes="50986,62386,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" set1="true" set2="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Impaling Blade">
      <Gem gemId="Metadata/Items/Gems/SkillGemTriggeredImpalingBladeOnStun" skillId="TriggeredImpalingBladeOnStunPlayer" nameSpec="Impaling Blade" level="17" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemHeftSupport" skillId="SupportHeftPlayer" nameSpec="Heft" level="1" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemMeleePhysicalDamageSupport" skillId="SupportMeleePhysicalDamagePlayer" nameSpec="Heavy Swing" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemMagnifiedAreaSupportTwo" skillId="SupportMagnifiedAreaPlayerTwo" nameSpec="Magnified Area II" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemBrutalitySupportTwo" skillId="SupportBrutalityPlayerTwo" nameSpec="Brutality II" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Test Blade
Broadsword
Implicits: 0
150% increased Physical Damage
  </Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyArmour" number="0"/>
    <Input name="enemyEvasion" number="0"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe1_eternal_damnation_juggernaut_defence',
    title: "PoE 1 (#69/#70/#71) — Juggernaut Unbreakable/Unrelenting + Eternal Damnation + Brass Dome + Emperor's Vigilance + Progenesis + Arctic Armour",
    game: 'poe1',
    xml: eternalDamnationXml(),
  },
  {
    id: 'poe1_uber_maven_memory_game_eternal_damnation',
    title: 'PoE 1 — Uber Maven Memory Game against Eternal Damnation Juggernaut',
    game: 'poe1',
    xml: eternalDamnationXml('Maven Memory Game'),
  },
  {
    id: 'poe1_desktop_saved_cold_override_eternal_damnation',
    title: 'PoE 1 (#69) — Desktop-saved Cold=40,000 override retaining stale WebPoB Uber Maven Memory Game tag',
    game: 'poe1',
    xml: eternalDamnationXml('Maven Memory Game', `
    <Input name="bossSkillPreset" string="uber_maven_memory_game"/>
    <Input name="enemyDamageType" string="Spell"/>
    <Input name="enemyColdDamage" number="40000"/>
    <Placeholder name="enemyPhysicalDamage" number="30615"/>
    <Placeholder name="enemyDamageRollRange" number="70"/>`),
  },
  {
    id: 'poe1_desktop_saved_cleared_maven_eternal_damnation',
    title: 'PoE 1 (#69) — Desktop-saved cleared Pinnacle Maven Memory Game (Boss Skill Preset -> None) retaining stale WebPoB tag',
    game: 'poe1',
    xml: eternalDamnationXml(undefined, `
    <Input name="bossSkillPreset" string="maven_memory_game"/>
    <Input name="enemyPhysicalDamage" number="28923"/>
    <Input name="enemyFireDamage" number="0"/>
    <Input name="enemyColdDamage" number="0"/>
    <Input name="enemyLightningDamage" number="0"/>
    <Input name="enemyChaosDamage" number="0"/>
    <Placeholder name="enemyPhysicalDamage" number="2221"/>
    <Placeholder name="enemyDamageRollRange" number="70"/>`, 'Pinnacle'),
  },
  {
    id: 'poe1_desktop_saved_cleared_uber_maven_eternal_damnation',
    title: 'PoE 1 (#69) — Desktop-saved cleared Uber Maven Memory Game (Boss Skill Preset -> None) retaining stale WebPoB tag',
    game: 'poe1',
    xml: eternalDamnationXml(undefined, `
    <Input name="bossSkillPreset" string="uber_maven_memory_game"/>
    <Input name="enemyPhysicalDamage" number="30615"/>
    <Input name="enemyFireDamage" number="0"/>
    <Input name="enemyColdDamage" number="0"/>
    <Input name="enemyLightningDamage" number="0"/>
    <Input name="enemyChaosDamage" number="0"/>
    <Placeholder name="enemyPhysicalDamage" number="3044"/>
    <Placeholder name="enemyDamageRollRange" number="70"/>`),
  },
  {
    id: 'poe1_desktop_saved_cleared_uber_meteor_eternal_damnation',
    title: 'PoE 1 (#69) — Desktop-saved cleared Uber Sirus Meteor (Boss Skill Preset -> None) retaining stale WebPoB tag',
    game: 'poe1',
    xml: eternalDamnationXml(undefined, `
    <Input name="bossSkillPreset" string="uber_sirus_meteor"/>
    <Input name="enemyPhysicalDamage" number="49866"/>
    <Input name="enemyFireDamage" number="0"/>
    <Input name="enemyColdDamage" number="0"/>
    <Input name="enemyLightningDamage" number="0"/>
    <Input name="enemyChaosDamage" number="0"/>
    <Placeholder name="enemyPhysicalDamage" number="3044"/>
    <Placeholder name="enemyDamageRollRange" number="70"/>`),
  },
  {
    id: 'poe1_desktop_saved_pinnacle_atziri_tier_edit_eternal_damnation',
    title: 'PoE 1 (#69) — Desktop-saved Uber Atziri edited from Uber to Pinnacle retaining stale WebPoB Uber tag',
    game: 'poe1',
    xml: eternalDamnationXml('Atziri Flameblast', `
    <Input name="bossSkillPreset" string="uber_atziri_flameblast"/>
    <Input name="enemyLevel" number="83"/>
    <Input name="enemyDamageType" string="Spell"/>
    <Input name="enemyPhysicalDamage" number="0"/>
    <Input name="enemyFireDamage" number="24430"/>
    <Input name="enemyColdDamage" number="0"/>
    <Input name="enemyLightningDamage" number="0"/>
    <Input name="enemyChaosDamage" number="0"/>
    <Input name="enemyFirePen" number="10"/>
    <Placeholder name="enemyFireDamage" number="73722"/>
    <Placeholder name="enemyDamageRollRange" number="70"/>`, 'Pinnacle'),
  },
  // ─── PoE 1 Parity Campaign Round 1 Golden Snapshots (Jewels, Keystones, Reservation & Defence/EHP) ───
  {
    id: 'poe1_r1_thread_of_hope_large_ring',
    title: 'PoE 1 (R1) — Thread of Hope Large Ring [1680,2040] jump-allocates Anointed Flesh, Forethought & Lightning Walker',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57264,37569,36542,4397,31875,60398,7388,36634,11820,26960,30225">
      <Sockets>
        <Socket nodeId="36634" itemId="1"/>
      </Sockets>
    </Spec>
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
Thread of Hope
Crimson Jewel
Radius: Variable
Implicits: 0
Only affects Passives in Large Ring
Passive Skills in Radius can be Allocated without being connected to your tree
-12% to all Elemental Resistances
    </Item>
    <ItemSet id="1"/>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r1_acrobatics_suppression_to_spell_dodge',
    title: 'PoE 1 (R1) — Acrobatics converts 80% Spell Suppression to 40% Spell Dodge (0% Suppression)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="2" ascendClassId="0" nodes="50459,39821,52904,444,61306,60942,32555,12412,20807,36287,54307"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrow" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Gale Bow
Imperial Bow
Quality: 20
Implicits: 1
20% increased Elemental Damage with Attack Skills
140% increased Physical Damage
16% increased Attack Speed
    </Item>
    <Item id="2">
Rarity: RARE
Mirage Garb
Zodiac Leather
EvasionBasePercentile: 1
Quality: 20
Implicits: 0
+110 to maximum Life
+80% chance to Suppress Spell Damage
+45% to Fire Resistance
+45% to Cold Resistance
+45% to Lightning Resistance
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyDamageType" string="Spell"/>
    </ConfigSet>
  </Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r1_versatile_combatant_iron_fortress_no_inherent_block',
    title: 'PoE 1 (R1) — Versatile Combatant + The Iron Fortress + Dual Wield NoInherentBlock',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986,47389,42911,40867,476,24865,34031,29933,1325,31471,24083,50679"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Reave">
        <Gem gemId="Metadata/Items/Gems/SkillGemReave" skillId="Reave" nameSpec="Reave" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
The Iron Fortress
Crusader Plate
ArmourBasePercentile: 1
Quality: 20
Implicits: 0
+1% Chance to Block Attack Damage per 50 Strength
Chance to Block Spell Damage is Unlucky
+120 to Strength
100% increased Armour
Strength's Damage Bonus instead grants 3% increased Melee Physical Damage per 10 Strength
    </Item>
    <Item id="2">
Rarity: RARE
Edge One
Jewelled Foil
Quality: 20
Implicits: 1
+25% to Global Critical Strike Multiplier
140% increased Physical Damage
+55 to Strength
+32% Chance to Block Attack Damage while Dual Wielding
    </Item>
    <Item id="3">
Rarity: RARE
Edge Two
Jewelled Foil
Quality: 20
Implicits: 1
+25% to Global Critical Strike Multiplier
140% increased Physical Damage
+55 to Strength
+30% Chance to Block Attack Damage while Dual Wielding
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
      <Slot name="Weapon 2" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="Dual Wielding does not inherently grant chance to Block Attack Damage"/>
    </ConfigSet>
  </Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r1_ivory_tower_reservation_aegis_melding',
    title: 'PoE 1 (R1) — The Ivory Tower + generic Reservation Efficiency + Aegis Aurora + post-aura Melding of the Flesh',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,57226,21678,32210,8948,27659,37671,31703,57264,37569,36542,4397,31875,60398,7388,36634">
      <Sockets>
        <Socket nodeId="36634" itemId="4"/>
      </Sockets>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="Spark" nameSpec="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Life Aura">
        <Gem gemId="Metadata/Items/Gems/SkillGemDetermination" skillId="Determination" nameSpec="Determination" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSupportBloodMagic" skillId="SupportBloodMagic" nameSpec="Arrogance" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Gloves" label="Mana Auras">
        <Gem gemId="Metadata/Items/Gems/SkillGemPurityOfIce" skillId="PurityOfIce" nameSpec="Purity of Ice" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemDiscipline" skillId="Discipline" nameSpec="Discipline" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
The Ivory Tower
Saint's Hauberk
ArmourBasePercentile: 1
EnergyShieldBasePercentile: 1
Quality: 20
Implicits: 0
+60 to Intelligence
+30 to maximum Energy Shield per 100 Reserved Life
+90 to maximum Mana
Regenerate 2% of Energy Shield per second
Chaos Damage is taken from Mana before Life
    </Item>
    <Item id="2">
Rarity: UNIQUE
Aegis Aurora
Champion Kite Shield
ArmourBasePercentile: 1
EnergyShieldBasePercentile: 1
Quality: 20
Implicits: 0
350% increased Armour and Energy Shield
+10% to all Elemental Resistances
+5% to maximum Cold Resistance
+6% Chance to Block
Recover Energy Shield equal to 2% of Armour when you Block
    </Item>
    <Item id="3">
Rarity: RARE
Sanctum Circlet
Hubris Circlet
EnergyShieldBasePercentile: 1
Quality: 20
Implicits: 0
+300 to maximum Life
+200 to maximum Mana
+140% to all Elemental Resistances
20% increased Reservation Efficiency of Skills
    </Item>
    <Item id="4">
Rarity: UNIQUE
Melding of the Flesh
Cobalt Jewel
Implicits: 0
-70% to all Elemental Resistances
-4% to all maximum Elemental Resistances
Elemental Resistances are capped by your highest Maximum Elemental Resistance instead
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
      <Slot name="Helmet" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyIsBoss" string="None"/>
    </ConfigSet>
  </Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r1_defiance_of_destiny_doppelganger_sane',
    title: 'PoE 1 (R1) — Defiance of Destiny missing unreserved life recovery + Doppelgänger Guise while Sane + flat hit reduction',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Heavy Strike">
        <Gem gemId="Metadata/Items/Gems/SkillGemHeavyStrike" skillId="HeavyStrike" nameSpec="Heavy Strike" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Defiance of Destiny
Jade Amulet
Implicits: 1
+30 to Dexterity
+80 to maximum Life
+35% to Fire Resistance
+35% to Cold Resistance
+35% to Lightning Resistance
Gain 24% of Missing Unreserved Life before being Hit by an Enemy
    </Item>
    <Item id="2">
Rarity: UNIQUE
Doppelgänger Guise
Sadist Garb
EvasionBasePercentile: 1
EnergyShieldBasePercentile: 1
Quality: 20
Implicits: 0
Grants Level 20 Unhinge Skill
60% more Critical Strike Chance while Insane
Enemies Killed by your Hits are destroyed while Insane
35% less Physical and Chaos Damage Taken while Sane
Regenerate 10% Life over one second when Hit while Sane
    </Item>
    <Item id="3">
Rarity: RARE
Titan Greaves
Titan Greaves
ArmourBasePercentile: 1
Quality: 20
Implicits: 0
+240 to maximum Life
+60% to all Elemental Resistances
-80 Physical Damage taken from Attack Hits
    </Item>
    <Item id="4">
Rarity: RARE
Iron Chopper
Vaal Axe
Quality: 20
Implicits: 0
140% increased Physical Damage
15% increased Attack Speed
    </Item>
    <ItemSet id="1">
      <Slot name="Amulet" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
      <Slot name="Boots" itemId="3"/>
      <Slot name="Weapon 1" itemId="4"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding>`,
  },
  // ─── PoE 1 Parity Campaign Round 2 Golden Snapshots (Item Magnitudes, Tinctures, Socketed Reservation, Coiling Whisper & Ephemeral Edge) ───
  {
    id: 'poe1_r2_helical_catalyst_tailoring_magnitude',
    title: 'PoE 1 (R2) — Helical Ring (+50% Suffix Magnitudes + 20% Intrinsic Catalyst = 1.70x) + Tailoring Orb (+8% Defence Magnitudes)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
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
Spiral Band
Helical Ring
Crafted: true
Catalyst: Intrinsic
CatalystQuality: 20
Implicits: 2
50% increased Suffix Modifier magnitudes
50% reduced Prefix Modifier magnitudes
{tags:resource,life}{prefix}+80 to maximum Life
{tags:attribute}{suffix}+60 to Intelligence
{tags:elemental,fire,resistance}{suffix}+40% to Fire Resistance
    </Item>
    <Item id="2">
Rarity: RARE
Tailored Shroud
Vaal Regalia
Crafted: true
EnergyShieldBasePercentile: 1
Quality: 20
Implicits: 1
{enchant}8% increased Explicit Defence Modifier magnitudes
{tags:defences,energy_shield}{prefix}+100 to maximum Energy Shield
{tags:defences,energy_shield}{prefix}100% increased Energy Shield
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r2_micro_distillery_tincture_fifth_slot',
    title: 'PoE 1 (R2) — Micro-Distillery Belt blocks Flask 5 when Flask equipped while allowing Tincture in Fifth Slot',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Reave">
        <Gem gemId="Metadata/Items/Gems/SkillGemReave" skillId="Reave" nameSpec="Reave" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Alchemist Cord
Micro-Distillery Belt
Implicits: 2
Flasks applied to you have 30% increased Effect
Can't use Flask in Fifth Slot
+90 to maximum Life
+35% to Fire Resistance
    </Item>
    <Item id="2">
Rarity: RARE
Storm Foil
Jewelled Foil
Quality: 20
Implicits: 1
+25% to Global Critical Strike Multiplier
Adds 25 to 50 Fire Damage
Adds 10 to 80 Lightning Damage
18% increased Attack Speed
    </Item>
    <Item id="3">
Rarity: MAGIC
Bismuth Flask
Quality: 20
Implicits: 0
    </Item>
    <Item id="4">
Rarity: MAGIC
Prismatic Tincture
Quality: 20
Implicits: 1
100% increased Elemental Damage with Melee Weapons
Inflicts Mana Burn every 0.7 Seconds
8 Second Cooldown when Deactivated
35% increased effect
32% increased Cooldown Recovery Rate
    </Item>
    <ItemSet id="1">
      <Slot name="Belt" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
      <Slot name="Flask 1" itemId="3" active="true"/>
      <Slot name="Flask 5" itemId="4" active="true"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r2_socketed_90_cost_res_essence_worm',
    title: 'PoE 1 (R2) — Helmet 90% Socketed Cost & Reservation Multiplier + Essence Worm zero-reservation Aura',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Discipline">
        <Gem gemId="Metadata/Items/Gems/SkillGemDiscipline" skillId="Discipline" nameSpec="Discipline" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Ring 1" label="Wrath">
        <Gem gemId="Metadata/Items/Gems/SkillGemWrath" skillId="Wrath" nameSpec="Wrath" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Mind Crown
Hubris Circlet
EnergyShieldBasePercentile: 1
Quality: 20
Implicits: 1
Socketed Skill Gems get a 90% Cost &amp; Reservation Multiplier
+250 to maximum Mana
+90 to maximum Life
    </Item>
    <Item id="2">
Rarity: UNIQUE
Essence Worm
Unset Ring
Implicits: 1
Has 1 Socket
+2 to Level of Socketed Aura Gems
Socketed Gems have no Reservation
Your Blessing Skills are Disabled
80% reduced Reservation Efficiency of Skills
    </Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
      <Slot name="Ring 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r2_coiling_whisper_hex_zero_mark_intact',
    title: 'PoE 1 (R2) — Coiling Whisper zeroes Hex Curse Effect while keeping EnemyCursed active and Sniper Mark at 100%',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Lightning Arrow">
        <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrow" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Mark">
        <Gem gemId="Metadata/Items/Gems/SkillGemProjectileWeakness" skillId="SnipersMark" nameSpec="Sniper's Mark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Bow
Imperial Bow
Quality: 20
Implicits: 1
20% increased Elemental Damage with Attack Skills
Adds 30 to 90 Lightning Damage
16% increased Attack Speed
    </Item>
    <Item id="2">
Rarity: UNIQUE
Coiling Whisper
Amethyst Ring
Implicits: 1
+17% to Chaos Resistance
35% reduced Area of Effect of Hex Skills
Targets are Unaffected by your Hexes
When 90% of your Hex's Duration Expires on an Enemy, Eat 1 Soul per Enemy Power
    </Item>
    <Item id="3">
Rarity: RARE
Hex Band
Coral Ring
Implicits: 1
+25 to maximum Life
Curse Enemies with Elemental Weakness on Hit
+1 to Maximum Curses
40% increased Damage with Hits against Cursed Enemies
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Ring 1" itemId="2"/>
      <Slot name="Ring 2" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyIsBoss" string="Pinnacle"/>
      <Input name="customMods" string="You can apply an additional Curse"/>
    </ConfigSet>
  </Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r2_ephemeral_edge_dual_wield_malediction',
    title: 'PoE 1 (R2) — Dual-wield single Ephemeral Edge (Main Hand only ES Lightning Max) + binary Malediction',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Shadow" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="6" ascendClassId="0" nodes="44683"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Reave">
        <Gem gemId="Metadata/Items/Gems/SkillGemReave" skillId="Reave" nameSpec="Reave" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Ephemeral Edge
Dusk Blade
Quality: 20
Implicits: 1
40% increased Global Accuracy Rating
+10 to Intelligence
Adds 1 to 75 Lightning Damage
50% increased Global Critical Strike Chance
50% increased maximum Energy Shield
25% reduced maximum Life
Attacks with this Weapon have Added Maximum Lightning Damage equal to 15% of Player's Maximum Energy Shield
    </Item>
    <Item id="2">
Rarity: RARE
Offhand Foil
Jewelled Foil
Quality: 20
Implicits: 1
+25% to Global Critical Strike Multiplier
140% increased Physical Damage
16% increased Attack Speed
    </Item>
    <Item id="3">
Rarity: RARE
Arcane Garb
Vaal Regalia
EnergyShieldBasePercentile: 1
Quality: 20
Implicits: 0
+350 to maximum Energy Shield
100% increased Energy Shield
Nearby Enemies have Malediction
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
      <Slot name="Body Armour" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  // ─── PoE 1 Parity Campaign Round 3 Golden Benchmarks (Golems, Viscera/Phrecia Auras, SRS, HoT Frequency & % Block/Molten Shell EHP) ───
  {
    id: 'poe1_r3_elementalist_326_golem_buff_scaling',
    title: 'PoE 1 (R3) — 3.26+ Chaos/Stone Golem BuffEffect quality + Dialla Green Socket +30% Quality + LightningGolemWrath default-off',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Golems">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonChaosGolem" skillId="SummonChaosGolem" nameSpec="Summon Chaos Golem" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonRockGolem" skillId="SummonRockGolem" nameSpec="Summon Stone Golem" level="20" quality="20" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonLightningGolem" skillId="SummonLightningGolem" nameSpec="Summon Lightning Golem" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Dialla's Malefaction
Simple Robe
Sockets: G-G-B
Implicits: 0
Gems can be Socketed in this Item ignoring Socket Colour
Gems Socketed in Red Sockets have +2 to Level
Gems Socketed in Green Sockets have +20% to Quality
Gems Socketed in Blue Sockets gain 100% increased Experience
Gems Socketed always have the Quality bonus from Socket Colour
Has no Attribute Requirements
    </Item>
    <Item id="2">
Rarity: RARE
Primordial Band
Coral Ring
Implicits: 1
+25 to maximum Life
+2 to maximum number of Summoned Golems
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Ring 1" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r3_viscera_item_aura_hand_of_phrecia_linked',
    title: 'PoE 1 (R3) — 3_30 Arm Viscera unmounted Purity of Ice + The Hand of Phrecia linked-target +40% Aura Effect on Spell build',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Spark">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="Spark" nameSpec="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Solar Shield
Solar Shield
Implicits: 0
Grants Level 20 Purity of Ice
    </Item>
    <Item id="2">
Rarity: UNIQUE
The Hand of Phrecia
Mesh Gloves
Quality: 20
Implicits: 0
60% increased Armour and Energy Shield
+20% to Fire and Cold Resistances
40% increased Effect of Non-Curse Auras from your Skills while you have a Linked Target
Linked Targets always Count as in Range of Non-Curse Auras from your Skills
Non-Curse Auras from your Skills only apply to you and Linked Targets
    </Item>
    <Item id="3">
Rarity: RARE
Aura Amulet
Onyx Amulet
Implicits: 1
+16 to all Attributes
60% increased effect of Non-Curse Auras from your Skills
    </Item>
    <ItemSet id="1">
      <Slot name="Arm" itemId="1"/>
      <Slot name="Gloves" itemId="2"/>
      <Slot name="Amulet" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyIsBoss" string="Pinnacle"/>
      <Input name="multiplierLinkedTargets" number="1"/>
    </ConfigSet>
  </Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r3_summon_raging_spirit_melee_phys_hatred',
    title: 'PoE 1 (R3) — Summon Raging Spirit physical base damage before 100% Fire conversion + Melee Physical Damage + Hatred',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="SRS">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonRagingSpirit" skillId="SummonRagingSpirit" nameSpec="Summon Raging Spirit" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMeleePhysicalDamage" skillId="SupportMeleePhysicalDamage" nameSpec="Melee Physical Damage" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemMinionDamage" skillId="SupportMinionDamage" nameSpec="Minion Damage" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Hatred">
        <Gem gemId="Metadata/Items/Gems/SkillGemHatred" skillId="Hatred" nameSpec="Hatred" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r3_herald_of_thunder_storm_secret_frequency',
    title: 'PoE 1 (R3) — Herald of Thunder base 4.0/s storm bolt frequency scaled by dual 50% Storm Secret rings to 8.0/s',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Herald of Thunder">
        <Gem gemId="Metadata/Items/Gems/SkillGemHeraldOfThunder" skillId="HeraldOfThunder" nameSpec="Herald of Thunder" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemElementalFocus" skillId="SupportElementalFocus" nameSpec="Elemental Focus" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Storm Secret
Topaz Ring
Implicits: 1
+30% to Lightning Resistance
+20 to Intelligence
30% increased Lightning Damage
15% chance to Shock
Herald of Thunder also creates a Storm when you Shock an Enemy
Herald of Thunder's Storms hit Enemies with 50% increased Frequency
Take 250 Lightning Damage when Herald of Thunder hits an Enemy
    </Item>
    <Item id="2">
Rarity: UNIQUE
Storm Secret
Topaz Ring
Implicits: 1
+30% to Lightning Resistance
+20 to Intelligence
30% increased Lightning Damage
15% chance to Shock
Herald of Thunder also creates a Storm when you Shock an Enemy
Herald of Thunder's Storms hit Enemies with 50% increased Frequency
Take 250 Lightning Damage when Herald of Thunder hits an Enemy
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
      <Slot name="Ring 2" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r3_percent_life_es_on_block_molten_shell_ehp',
    title: 'PoE 1 (R3) — 5% Life & 5% ES on Block per-modifier ceiling rounding + socketed Molten Shell default Guard TotalEHP',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Templar" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="5" ascendClassId="0" nodes="61834"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Helmet" label="Guard">
        <Gem gemId="Metadata/Items/Gems/SkillGemMoltenShell" skillId="MoltenShell" nameSpec="Molten Shell" level="20" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SkillGemDetermination" skillId="Determination" nameSpec="Determination" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Aegis Bulwark
Titanium Spirit Shield
EnergyShieldBasePercentile: 1
Quality: 20
Implicits: 0
+25% Chance to Block
+30% Chance to Block Spell Damage
+120 to maximum Energy Shield
Recover 5% of Life when you Block
Recover 5% of Energy Shield when you Block
    </Item>
    <Item id="2">
Rarity: RARE
Sanctum Plate
Saintly Chainmail
ArmourBasePercentile: 1
EnergyShieldBasePercentile: 1
Quality: 20
Implicits: 0
120% increased Armour and Energy Shield
+120 to maximum Life
+150% to all Elemental Resistances
+75% to Chaos Resistance
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 2" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_ref_boss_explicit_zero_pen_uber',
    title: 'PoE 1 — Exported Uber reference boss preset with explicit 0% elemental penetration inputs',
    game: 'poe1',
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" slot="Body Armour">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Ring
Iron Ring
Implicits: 0
+135% to all Elemental Resistances
    </Item>
    <ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Uber"/>
    <Input name="bossSkillPreset" string="uber_sirus_die_beam"/>
    <Input name="enemyDamageType" string="SpellProjectile"/>
    <Input name="enemyPhysicalDamage" number="2880"/>
    <Input name="enemyFireDamage" number="2880"/>
    <Input name="enemyColdDamage" number="2880"/>
    <Input name="enemyLightningDamage" number="2880"/>
    <Input name="enemyChaosDamage" number="0"/>
    <Input name="enemyFirePen" number="0"/>
    <Input name="enemyColdPen" number="0"/>
    <Input name="enemyLightningPen" number="0"/>
    <Input name="enemyCritChance" number="0"/>
  </ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_uber_tier_default_pen_control',
    title: 'PoE 1 — Uber boss hit omitting elemental penetration inputs applies generic 8% Uber penetration',
    game: 'poe1',
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="1" ascendClassId="0" nodes="47175"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" slot="Body Armour">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Ring
Iron Ring
Implicits: 0
+135% to all Elemental Resistances
    </Item>
    <ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Uber"/>
    <Input name="enemyDamageType" string="SpellProjectile"/>
    <Input name="enemyPhysicalDamage" number="2880"/>
    <Input name="enemyFireDamage" number="2880"/>
    <Input name="enemyColdDamage" number="2880"/>
    <Input name="enemyLightningDamage" number="2880"/>
    <Input name="enemyChaosDamage" number="0"/>
    <Input name="enemyCritChance" number="0"/>
  </ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_ref_boss_explicit_zero_pen_uber_arbiter',
    title: 'PoE 2 — Exported Uber Arbiter reference preset with explicit 0% elemental penetration inputs',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="1" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Ring
Ruby Ring
Implicits: 0
+150% to all Elemental Resistances
    </Item>
    <ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Uber"/>
    <Input name="bossSkillPreset" string="poe2_uber_arbiter_flame_corridor"/>
    <Input name="enemyDamageType" string="Spell"/>
    <Input name="enemyPhysicalDamage" number="0"/>
    <Input name="enemyFireDamage" number="13200"/>
    <Input name="enemyColdDamage" number="0"/>
    <Input name="enemyLightningDamage" number="0"/>
    <Input name="enemyChaosDamage" number="0"/>
    <Input name="enemyFirePen" number="0"/>
    <Input name="enemyColdPen" number="0"/>
    <Input name="enemyLightningPen" number="0"/>
    <Input name="enemyCritChance" number="0"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_desktop_saved_arbiter_pen_override',
    title: 'PoE 2 — Desktop PoB 2 SaveDB with explicit 15% Fire Pen override drops stale bossSkillPreset tag',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
    <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="1" quality="0" enabled="true"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Ring
Ruby Ring
Implicits: 0
+150% to all Elemental Resistances
    </Item>
    <ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="bossSkillPreset" string="poe2_arbiter_flame_corridor"/>
    <Input name="enemyDamageType" string="Spell"/>
    <Input name="enemyPhysicalDamage" number="0"/>
    <Input name="enemyFireDamage" number="8200"/>
    <Input name="enemyColdDamage" number="0"/>
    <Input name="enemyLightningDamage" number="0"/>
    <Input name="enemyChaosDamage" number="0"/>
    <Input name="enemyFirePen" number="15"/>
    <Input name="enemyCritChance" number="0"/>
    <Placeholder name="enemyColdPen" number="3"/>
    <Placeholder name="enemyLightningPen" number="3"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe1_r2_micro_distillery_witchfire_blocked_fifth_slot',
    title: 'PoE 1 (R2) — Micro-Distillery Belt blocks Replica Witchfire Brew curse in Flask 5 while standalone Mana Burn stacks apply degen',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Reave">
        <Gem gemId="Metadata/Items/Gems/SkillGemReave" skillId="Reave" nameSpec="Reave" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Alchemist Cord
Micro-Distillery Belt
Implicits: 2
Flasks applied to you have 30% increased Effect
Can't use Flask in Fifth Slot
+90 to maximum Life
+35% to Fire Resistance
    </Item>
    <Item id="2">
Rarity: RARE
Brutal Foil
Jewelled Foil
Quality: 20
Implicits: 1
+25% to Global Critical Strike Multiplier
150% increased Physical Damage
18% increased Attack Speed
    </Item>
    <Item id="3">
Rarity: MAGIC
Bismuth Flask
Quality: 20
Implicits: 0
    </Item>
    <Item id="4">
Rarity: UNIQUE
Replica Witchfire Brew
Stibnite Flask
Quality: 20
Implicits: 1
Creates a Smoke Cloud on Use
Grants Level 21 Vulnerability Curse Aura during Effect
    </Item>
    <ItemSet id="1">
      <Slot name="Belt" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
      <Slot name="Flask 1" itemId="3" active="true"/>
      <Slot name="Flask 5" itemId="4" active="true"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Pinnacle"/>
    <Input name="multiplierManaBurnStacks" number="10"/>
  </ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r2_micro_distillery_witchfire_allowed_fourth_slot',
    title: 'PoE 1 (R2) — Micro-Distillery Belt allows Replica Witchfire Brew curse in Flask 4 and caps/reduces Mana Burn stacks',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Reave">
        <Gem gemId="Metadata/Items/Gems/SkillGemReave" skillId="Reave" nameSpec="Reave" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Alchemist Cord
Micro-Distillery Belt
Implicits: 2
Flasks applied to you have 30% increased Effect
Can't use Flask in Fifth Slot
+90 to maximum Life
+35% to Fire Resistance
    </Item>
    <Item id="2">
Rarity: RARE
Brutal Foil
Jewelled Foil
Quality: 20
Implicits: 1
+25% to Global Critical Strike Multiplier
150% increased Physical Damage
18% increased Attack Speed
    </Item>
    <Item id="3">
Rarity: MAGIC
Bismuth Flask
Quality: 20
Implicits: 0
    </Item>
    <Item id="4">
Rarity: UNIQUE
Replica Witchfire Brew
Stibnite Flask
Quality: 20
Implicits: 1
Creates a Smoke Cloud on Use
Grants Level 21 Vulnerability Curse Aura during Effect
    </Item>
    <ItemSet id="1">
      <Slot name="Belt" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
      <Slot name="Flask 1" itemId="3" active="true"/>
      <Slot name="Flask 4" itemId="4" active="true"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Pinnacle"/>
    <Input name="multiplierManaBurnStacks" number="15"/>
    <Input name="customMods" string="The first 6 Mana Burn applied to you have no effect
Tinctures deactivate when you have 12 or more Mana Burn"/>
  </ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r3_animate_guardian_smiting_melee_idx1',
    title: 'PoE 1 (R3) — Animate Guardian of Smiting asymmetric dual-wield ItemSet 2 selects Melee at skillMinionSkill=1',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Boots">
    <Gem gemId="Metadata/Items/Gems/SkillGemAnimateGuardianAltX" skillId="AnimateGuardianAltX" nameSpec="Animate Guardian of Smiting" level="20" quality="0" enabled="true" skillMinion="AnimatedArmour" skillMinionItemSet="2" skillMinionItemSetCalcs="2" skillMinionSkill="1" skillMinionSkillCalcs="1"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Oracle Foil
Jewelled Foil
Quality: 0
Implicits: 0
300% increased Physical Damage
Adds 25 to 45 Physical Damage
30% increased Attack Speed
50% increased Critical Strike Chance
    </Item>
    <Item id="2">
Rarity: NORMAL
Driftwood Club
Quality: 0
Implicits: 0
    </Item>
    <ItemSet id="1"/>
    <ItemSet id="2"><Slot name="Weapon 1" itemId="1"/><Slot name="Weapon 2" itemId="2"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r3_animate_guardian_smiting_smite_idx2',
    title: 'PoE 1 (R3) — Animate Guardian of Smiting asymmetric dual-wield ItemSet 2 selects Smite at skillMinionSkill=2',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Boots">
    <Gem gemId="Metadata/Items/Gems/SkillGemAnimateGuardianAltX" skillId="AnimateGuardianAltX" nameSpec="Animate Guardian of Smiting" level="20" quality="0" enabled="true" skillMinion="AnimatedArmour" skillMinionItemSet="2" skillMinionItemSetCalcs="2" skillMinionSkill="2" skillMinionSkillCalcs="2"/>
  </Skill></SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Oracle Foil
Jewelled Foil
Quality: 0
Implicits: 0
300% increased Physical Damage
Adds 25 to 45 Physical Damage
30% increased Attack Speed
50% increased Critical Strike Chance
    </Item>
    <Item id="2">
Rarity: NORMAL
Driftwood Club
Quality: 0
Implicits: 0
    </Item>
    <ItemSet id="1"/>
    <ItemSet id="2"><Slot name="Weapon 1" itemId="1"/><Slot name="Weapon 2" itemId="2"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_issue73_fallen_formation_enduring_legacy_banners',
    title: 'PoE 2 (Issue #73) — The Fallen Formation Enduring Legacy Lv19 + 3 Banners + Expanse + Uhtred Omen',
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemLightningArrow" skillId="LightningArrowPlayer" nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" slot="Body Armour" source="Item:1:The Fallen Formation, Lamellar Mail" set1="true" set2="true">
      <Gem skillId="EnduringLegacyReservationPlayer" nameSpec="Enduring Legacy" level="19" quality="0" enabled="true" fromItem="true"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemDefianceBanner" skillId="DefianceBannerPlayer" nameSpec="Defiance Banner" level="19" quality="20" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemWarBanner" skillId="WarBannerPlayer" nameSpec="War Banner" level="19" quality="20" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemDreadBanner" skillId="DreadBannerPlayer" nameSpec="Dread Banner" level="19" quality="20" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SupportGemExpanse" skillId="SupportExpansePlayer" nameSpec="Expanse" level="1" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SupportGemUhtredsOmen" skillId="SupportUhtredsOmenPlayer" nameSpec="Uhtred's Omen" level="1" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
The Fallen Formation
Lamellar Mail
Quality: 20
Implicits: 2
Grants Skill: Level 19 Enduring Legacy
17% increased Cooldown Recovery Rate
107% increased Armour and Evasion
+60 to Spirit
+15 to Strength and Dexterity
10 Life Regeneration per second
    </Item>
    <Item id="2">
Rarity: RARE
Test Bow
Dualstring Bow
Quality: 0
Implicits: 0
Adds 20 to 40 Physical Damage
    </Item>
    <Item id="3">
Rarity: RARE
Spirit Amulet
Solar Amulet
Implicits: 1
+15 to Spirit
+50 to Spirit
+30% to all Elemental Resistances
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
      <Slot name="Amulet" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="bannerPlanted" boolean="true"/>
    <Input name="customMods" string="+200 to Spirit
Banners also grant +20% to all Elemental Resistances"/>
  </ConfigSet></Config>
</PathOfBuilding2>`,
  },
);

function eternalDamnationXml(bossSkill?: string, extraConfigXml = '', enemyIsBoss = 'Uber'): string {
  return `<PathOfBuilding>
  <Build level="100" targetVersion="3_0" bandit="None" className="Marauder" ascendClassName="Juggernaut" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="1" ascendClassId="1" nodes="47175,17765,49153,1734,23972,56789,51998,53816"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" slot="Body Armour">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" slot="Helmet">
      <Gem gemId="Metadata/Items/Gems/SkillGemDetermination" skillId="Determination" nameSpec="Determination" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemArcticArmour" skillId="ArcticArmour" nameSpec="Arctic Armour" level="21" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Eternal Damnation
Agate Amulet
Implicits: 1
+20 to Strength and Intelligence
+59 to maximum Mana
+13% to Chaos Resistance
-5% to all maximum Resistances
Gain additional Elemental Damage Reduction equal to half your Chaos Resistance
    </Item>
    <Item id="2">
Rarity: UNIQUE
The Brass Dome
Gladiator Plate
ArmourBasePercentile: 1
Quality: 20
Implicits: 0
380% increased Armour
+5% to all maximum Elemental Resistances
Strength provides no bonus to Maximum Life
Take no Extra Damage from Critical Strikes
    </Item>
    <Item id="3">
Rarity: UNIQUE
Emperor's Vigilance
Steel Kite Shield
ArmourBasePercentile: 1
EnergyShieldBasePercentile: 1
Quality: 20
Implicits: 0
22% Chance to Block Spell Damage
1000% increased Armour and Energy Shield
Damage taken from Blocked Hits cannot bypass Energy Shield
Damage taken from Unblocked hits always bypasses Energy Shield
Glancing Blows
    </Item>
    <Item id="4">
Rarity: RARE
Bastion Crown
Eternal Burgonet
ArmourBasePercentile: 1
Quality: 20
Implicits: 0
+120 to maximum Life
+180% to all Elemental Resistances
+86% to Chaos Resistance
+4 to Maximum Endurance Charges
    </Item>
    <Item id="5">
Rarity: UNIQUE
Progenesis
Amethyst Flask
Quality: 20
Implicits: 2
{enchant}{crafted}63% increased effect
{enchant}{crafted}Gains no Charges during Effect
When Hit during effect, 25% of Life loss from Damage taken occurs over 4 seconds instead
    </Item>
    <ItemSet id="1">
      <Slot name="Amulet" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
      <Slot name="Weapon 2" itemId="3"/>
      <Slot name="Helmet" itemId="4"/>
      <Slot name="Flask 1" itemId="5" active="true"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    ${enemyIsBoss !== 'Pinnacle' ? `<Input name="enemyIsBoss" string="${enemyIsBoss}"/>` : ''}${bossSkill ? `\n    <Input name="presetBossSkills" string="${bossSkill}"/>` : ''}${extraConfigXml}
    <Input name="useEnduranceCharges" boolean="true"/>
    <Input name="conditionStationary" number="1"/>
    <Input name="customMods" string="+15% to all maximum Elemental Resistances
+4% to maximum Chaos Resistance
25% increased effect of Non-Curse Auras from your Skills"/>
  </ConfigSet></Config>
</PathOfBuilding>`;
}

function uhtredSupportOrderXml(first: 'Exodus' | 'Omen', second: 'Exodus' | 'Omen'): string {
  const support = (name: 'Exodus' | 'Omen') =>
    `<Gem gemId="Metadata/Items/Gem/SupportGemUhtreds${name}" skillId="SupportUhtred${name}Player" nameSpec="Uhtred's ${name}" level="1" quality="0" enabled="true"/>`;
  const orderedSupports = `${support(first)}\n      ${support(second)}`;
  return `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gem/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="19" quality="0" enabled="true"/>
      ${orderedSupports}
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemArcticArmour" skillId="ArcticArmourPlayer" nameSpec="Arctic Armour" level="19" quality="0" enabled="true"/>
      ${orderedSupports}
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="+100 to Spirit"/></ConfigSet></Config>
</PathOfBuilding2>`;
}

ORACLE_BENCHMARKS.push(
  {
    id: 'poe1_r4_animate_guardian_smiting_kris_facebreaker',
    title: 'PoE 1 (R4) — Animate Guardian of Smiting Platinum Kris + 600% Facebreaker unarmed main-hand fallback',
    game: 'poe1',
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Boots">
      <Gem gemId="Metadata/Items/Gems/SkillGemAnimateArmour" variantId="AnimateGuardianAltX" skillId="AnimateGuardianAltX" nameSpec="Animate Guardian of Smiting" level="20" quality="0" enabled="true" skillMinion="AnimatedArmour" skillMinionItemSet="2" skillMinionItemSetCalcs="2" skillMinionSkill="2" skillMinionSkillCalcs="2"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Platinum Kris
Quality: 0
Implicits: 1
50% increased Global Critical Strike Chance
    </Item>
    <Item id="2">
Rarity: UNIQUE
Facebreaker
Strapped Mitts
Quality: 0
Implicits: 0
+30% to Global Critical Strike Multiplier
600% more Physical Damage with Unarmed Melee Attacks
    </Item>
    <ItemSet id="1"/>
    <ItemSet id="2">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Gloves" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r4_micro_distillery_blocks_flask5_saved_curse',
    title: 'PoE 1 (R4) — Micro-Distillery Belt suppresses Flask 5 Witchfire Brew item mods and saved Flask 5 Despair skill group',
    game: 'poe1',
    xml: `<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" slot="Body Armour">
      <Gem gemId="Metadata/Items/Gems/SkillGemForbiddenRite" skillId="ForbiddenRite" nameSpec="Forbidden Rite" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" slot="Flask 5" source="Item:2:Witchfire Brew, Stibnite Flask">
      <Gem skillId="Despair" nameSpec="Despair" level="21" quality="0" enabled="true" fromItem="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Alchemist Cord
Micro-Distillery Belt
Implicits: 2
Flasks applied to you have 30% increased Effect
Can't use Flask in Fifth Slot
+50 to maximum Life
    </Item>
    <Item id="2">
Rarity: UNIQUE
Witchfire Brew
Stibnite Flask
Implicits: 0
Grants Level 21 Despair Curse Aura during Effect
    </Item>
    <ItemSet id="1">
      <Slot name="Belt" itemId="1"/>
      <Slot name="Flask 5" itemId="2" active="true"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="Pinnacle"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_r4_uhtred_exodus_then_omen_order',
    title: 'PoE 2 (R4) — Equal-tier Uhtred supports (Exodus then Omen): last-socket Omen wins at Lv19',
    game: 'poe2',
    xml: uhtredSupportOrderXml('Exodus', 'Omen'),
  },
  {
    id: 'poe2_r4_uhtred_omen_then_exodus_order',
    title: 'PoE 2 (R4) — Equal-tier Uhtred supports (Omen then Exodus): last-socket Exodus wins and grants +3 levels (Lv22)',
    game: 'poe2',
    xml: uhtredSupportOrderXml('Omen', 'Exodus'),
  },
  // The Rage and Wither sources activate both configured stack counts in PoB2.
  {
    id: 'poe2_1_0_issue74_gas_grenade_poison_cloud',
    title: "PoE 2 1.0 — Gas Grenade Poison Cloud with Deadly Poison II, Tacati's Ire and Withered",
    game: 'poe2',
    xml: issue74GasGrenadePoisonCloudXml(),
  },
  {
    id: 'poe2_1_0_issue74_gas_grenade_poison_cloud_20stack_festering_equiv',
    title: 'PoE 2 1.0 — Gas Grenade Poison Cloud with 20-stack Festering Wounds equivalent',
    game: 'poe2',
    // PoB2 exposes the equivalent multiplier through Poison Magnitude.
    xml: issue74GasGrenadePoisonCloudXml('\n40% more Magnitude of Poison you inflict'),
  },
  {
    id: 'poe2_1_0_issue3_ws3_defiance_banner_snapshot',
    title: 'PoE 2 1.0 — Master at Arms WS1 with planted WS3 Defiance Banner, WS3 weapon+passive magnitude & WS1 exclusion',
    game: 'poe2',
    xml: issue3MasterAtArmsDefianceBannerXml({
      activeSet: 1,
      mainSets: 'set1="true" set2="false" set3="false"',
      ws1: [65439],
      ws3: [6623],
      extraShared: [4661],
      ws3BannerMod: true,
    }),
  },
  {
    id: 'poe2_1_0_issue3_ws3_defiance_banner_active_ws3',
    title: 'PoE 2 1.0 — Master at Arms active WS3 with Defiance Banner, WS3 Inspiring Leader & 30 Spirit reserved',
    game: 'poe2',
    xml: issue3MasterAtArmsDefianceBannerXml({
      activeSet: 3,
      mainSets: 'set1="true" set2="true" set3="true"',
      ws3: [6623, 4661],
    }),
  },
  {
    id: 'poe2_1_0_issue3_ws3_defiance_enduring_legacy',
    title: 'PoE 2 1.0 — Master at Arms WS1 with planted WS3 Defiance Banner + Enduring Legacy (-50% MORE)',
    game: 'poe2',
    xml: issue3MasterAtArmsDefianceBannerXml({
      activeSet: 1,
      mainSets: 'set1="true" set2="false" set3="false"',
      ws3: [6623],
      enduringLegacy: true,
    }),
  },
  {
    id: 'poe2_1_0_issue3_ws3_defiance_second_active_skill',
    title: 'PoE 2 1.0 — Master at Arms WS1 two-active group (Unearth #1, Eviscerate #2 selected) keeps UsedMinionSkillRecently false',
    game: 'poe2',
    xml: issue3MasterAtArmsDefianceBannerXml({
      activeSet: 1,
      mainSets: 'set1="true" set2="false" set3="false"',
      prependUnearthAndSelectSecond: true,
      customMods: "50% increased Armour if you've used a Minion Skill Recently",
    }),
  },
  {
    id: 'poe2_1_0_issue75_skyfall_comet_hit_lv21',
    title: 'PoE 2 1.0 — Skyfall Comet hit + Lich Necromantic Conduit & Blackened Heart + Chaos & Cold Attunement',
    game: 'poe2',
    xml: issue75SkyfallCometLichXml(),
  },
  {
    id: 'poe2_1_0_issue76_wardbound_lich_unholy_might_runic_ward_mom',
    title: 'PoE 2 1.0 — Wardbound Minions + Lich Necromantic Conduit & Blackened Heart + Runic Ward + MoM + Midnight Braid',
    game: 'poe2',
    xml: issue76WardboundLichRunicWardXml(),
  },
  {
    id: 'poe2_1_0_issue77_lethal_draw_waistgate_doomfletch',
    title: "PoE 2 1.0 — Spiral Volley + Doomfletch + The Lethal Draw + Waistgate dual Life Flasks + Leopold's Applause",
    game: 'poe2',
    xml: issue77LethalDrawDoomfletchXml(false, false),
  },
  {
    id: 'poe2_1_0_issue77_onslaught_110_movement_and_attack_speed',
    title: 'PoE 2 1.0 — Spiral Volley + Doomfletch + The Lethal Draw + PoE 2 Onslaught (+20% Attack Speed, 110% Movement Speed)',
    game: 'poe2',
    xml: issue77LethalDrawDoomfletchXml(false, true),
  },
  {
    id: 'poe2_1_0_issue77_lethal_draw_trinity_300_frenzy_retreat',
    title: 'PoE 2 1.0 — Spiral Volley + Doomfletch + The Lethal Draw + Trinity (300 Resonance) + 4 Frenzy + Retreat III',
    game: 'poe2',
    xml: issue77LethalDrawDoomfletchXml(true, false),
  },
  {
    id: 'poe2_1_0_spectre_surgical_experimentalist_ball_lightning',
    title: 'PoE 2 1.0 (#3133/#3200) — Bind Spectre Surgical Experimentalist Ball Lightning (84 Spirit, 0.2s hit interval / 5 hits/s)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1">
    <Spectre id="Metadata/Monsters/VaalMonsters/Living/VaalStormcaller"/>
  </Build>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Surgical Experimentalist">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonSpectre" skillId="SummonSpectrePlayer" nameSpec="Spectre: Surgical Experimentalist" variantId="SummonSpectre" level="20" quality="0" enabled="true" skillMinion="Metadata/Monsters/VaalMonsters/Living/VaalStormcaller" skillMinionSkill="2"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="+200 to Spirit"/></ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_1_0_spectre_faithful_archer_rain_of_arrows',
    title: 'PoE 2 1.0 (#3133/#3200) — Bind Spectre Faithful Archer Rain of Arrows Explosion (37 Spirit, 12s cooldown)',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1">
    <Spectre id="Metadata/Monsters/TwilightOrderStigmata/TwilightOrderStigmataArcher_"/>
  </Build>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Faithful Archer">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonSpectre" skillId="SummonSpectrePlayer" nameSpec="Spectre: Faithful Archer" variantId="SummonSpectre" level="20" quality="0" enabled="true" skillMinion="Metadata/Monsters/TwilightOrderStigmata/TwilightOrderStigmataArcher_" skillMinionSkill="2"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="+200 to Spirit"/></ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_1_0_issue80_pale_sovereigns_demand_affinities',
    title: "PoE 2 1.0 (#80) — Pale Sovereign's Demand counts distinct items and excludes Charms and Jewels",
    game: 'poe2',
    xml: issue80PaleSovereignsDemandXml(1),
  },
  {
    id: 'poe2_1_0_issue80_pale_sovereigns_demand_ignore_res_and_ws2',
    title: "PoE 2 1.0 (#80) — Fulmination ignores Lightning Resistance with five tagged items in weapon set 2",
    game: 'poe2',
    xml: issue80PaleSovereignsDemandXml(2),
  },
  {
    id: 'poe2_1_0_issue80_pale_sovereigns_demand_compound_tags',
    title: "PoE 2 1.0 (#80) — Pale Sovereign's Demand preserves every tag on compound {tags:a}{tags:b} item prefixes",
    game: 'poe2',
    xml: issue80PaleSovereignsDemandCompoundTagsXml(),
  },
  {
    id: 'poe2_1_0_kalandra_affinity_enchant_reflection',
    title: "PoE 2 1.0 (#3104) — Kalandra's Touch reflects corrupted speed+cold Rare Ring & corruption enchant counts toward Affinity",
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Gale Loop
Iron Ring
Implicits: 0
{tags:speed}10% increased Cast Speed
{tags:cold}+20% to Cold Resistance
Corrupted
    </Item>
    <Item id="2">
Rarity: UNIQUE
Kalandra's Touch
Ring
Implicits: 0
Reflects opposite Ring
Mirrored
    </Item>
    <Item id="3">
Rarity: RARE
Ward Girdle
Rawhide Belt
Implicits: 1
{enchant}{tags:defences,energy_shield}20% increased maximum Energy Shield
+100 to maximum Energy Shield
Corrupted
    </Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
      <Slot name="Ring 2" itemId="2"/>
      <Slot name="Belt" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="20% increased Spell Damage for each Equipped Corrupted Item
+10% to Cold Resistance per Equipped Item with a Cold Resistance Modifier
Grants Greater Celerity Affinity"/>
    </ConfigSet>
  </Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_1_0_iron_will_soul_eater_50_covered_in_ash_frenzy_consumed',
    title: 'PoE 2 1.0 (#3105/#3158/#3168/#3190) — Spark + Iron Will + Soul Eater (60->50) + Covered in Ash (+100% Ignite chance) + Consumed Frenzy Extra Damage',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
        <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Titan Wand
Dueling Wand
Implicits: 0
+200 to Strength
Adds 40 to 60 Fire Damage to Spells
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="useFrenzyCharges" boolean="true"/>
      <Input name="multiplierSoulEater" number="60"/>
      <Input name="conditionEnemyCoveredInAsh" boolean="true"/>
      <Input name="customMods" string="Iron Will
Eat a Soul when you Hit an enemy with an Open Weakness
Skills that have consumed a Frenzy Charge Gain 15% of Damage as Extra Cold Damage"/>
    </ConfigSet>
  </Config>
</PathOfBuilding2>`,
  },
);

function issue80PaleSovereignsDemandXml(weaponSet: 1 | 2): string {
  const swap = weaponSet === 2;
  const gear: readonly (readonly [string, string, ...string[]])[] = swap ? [
    ['Weapon 1', 'Attuned Wand', '{tags:lightning}+8% to Lightning Resistance'],
    ['Weapon 2', 'Sacred Focus', '{tags:lightning}+8% to Lightning Resistance'],
    ['Weapon 1 Swap', 'Attuned Wand', '{tags:lightning}+8% to Lightning Resistance', 'Adds 100 to 100 Lightning Damage to Spells'],
    ['Weapon 2 Swap', 'Sacred Focus', '{tags:lightning}+8% to Lightning Resistance'],
    ['Body Armour', 'Silk Robe', '{tags:lightning}+8% to Lightning Resistance'],
    ['Ring 1', 'Gold Ring', '{tags:lightning}+8% to Lightning Resistance'],
    ['Ring 2', 'Gold Ring', '{tags:lightning}+8% to Lightning Resistance'],
  ] : [
    ['Ring 1', 'Gold Ring', '{tags:fire,resistance}+8% to Fire Resistance', '{tags:fire,life}+12 to maximum Life'],
    ['Ring 2', 'Gold Ring', '{tags:fire,resistance}+8% to Fire Resistance', '{tags:life}+12 to maximum Life'],
    ['Amulet', 'Gold Amulet', '{tags:fire,resistance}+8% to Fire Resistance'],
    ['Body Armour', 'Silk Robe', '{tags:fire,resistance}+8% to Fire Resistance'],
    ['Belt', 'Rawhide Belt', '{tags:fire}+8% to Fire Resistance'],
    ['Charm 1', 'Ruby Charm', '{tags:fire,life}10% increased Charges Gained'],
  ];
  const nodes = '54447,4739,22419,18407,47555,53697,3041,19240,46358,30979,44733,57373,38300,39716,31326,25970,50423,56547,12189,32859,15114,71,60028';
  return `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="${weaponSet}"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="${nodes},${campaignNodes}">
    <Sockets><Socket nodeId="25970" itemId="1"/>${swap ? '' : '<Socket nodeId="60028" itemId="2"/>'}</Sockets>
  </Spec></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Pale Sovereign's Demand
Diamond
Limited to: 1
Implicits: 0
Grants Lesser Vitae Affinity
Grants Moderate Scorching Affinity
Grants Greater ${swap ? 'Fulmination' : 'Defiance'} Affinity
    </Item>${swap ? '' : `
    <Item id="2">
Rarity: RARE
Test Jewel
Sapphire
Implicits: 0
{tags:fire,life}5% increased Mana Regeneration Rate
    </Item>`}
    ${gear.map(([, base, ...mods], index) => `<Item id="${index + 3}">
Rarity: RARE
Test Affinity Equipment
${base}
Implicits: 0
${mods.join('\n')}
    </Item>`).join('\n    ')}
    <ItemSet id="1" weaponSet="${weaponSet}">
      ${gear.map(([slot], index) => `<Slot name="${slot}" itemId="${index + 3}"/>`).join('\n      ')}
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    ${swap ? '<Input name="enemyLightningResist" number="50"/>' : '<Input name="enemyFireResist" number="50"/><Input name="conditionEnemyIgnited" boolean="true"/>'}
  </ConfigSet></Config>
</PathOfBuilding2>`;
}

function issue80PaleSovereignsDemandCompoundTagsXml(): string {
  const gear: readonly (readonly [string, string, ...string[]])[] = [
    ['Ring 1', 'Gold Ring', '{tags:attribute}{tags:fire}{tags:resistance}+10 to Strength', '{tags:mana}{tags:life}+12 to maximum Life'],
    ['Ring 2', 'Gold Ring', '{tags:attribute}{tags:fire}{tags:resistance}+10 to Strength', '{tags:mana}{tags:life}+12 to maximum Life'],
    ['Amulet', 'Gold Amulet', '{tags:attribute}{tags:fire}{tags:resistance}+10 to Strength'],
    ['Body Armour', 'Silk Robe', '{tags:attribute}{tags:fire}{tags:resistance}+10 to Strength'],
    ['Belt', 'Rawhide Belt', '{tags:attribute}{tags:fire}+10 to Strength'],
  ];
  const nodes = '54447,4739,22419,18407,47555,53697,3041,19240,46358,30979,44733,57373,38300,39716,31326,25970,50423,56547,12189,32859,15114,71,60028';
  return `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="${nodes},${campaignNodes}">
    <Sockets><Socket nodeId="25970" itemId="1"/></Sockets>
  </Spec></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemFireball" skillId="FireballPlayer" nameSpec="Fireball" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Pale Sovereign's Demand
Diamond
Limited to: 1
Implicits: 0
Grants Lesser Vitae Affinity
Grants Moderate Scorching Affinity
Grants Greater Defiance Affinity
    </Item>
    ${gear.map(([, base, ...mods], index) => `<Item id="${index + 2}">
Rarity: RARE
Compound Affinity Equipment
${base}
Implicits: 0
${mods.join('\n')}
    </Item>`).join('\n    ')}
    <ItemSet id="1" weaponSet="1">
      ${gear.map(([slot], index) => `<Slot name="${slot}" itemId="${index + 2}"/>`).join('\n      ')}
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyFireResist" number="50"/><Input name="conditionEnemyIgnited" boolean="true"/>
  </ConfigSet></Config>
</PathOfBuilding2>`;
}

function issue75SkyfallCometLichXml(): string {
  return `<PathOfBuilding2>
  <Build level="95" targetVersion="0_1" className="Witch" ascendClassName="Lich" ascendancyName="Lich" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="3" ascendancyInternalId="Witch3" nodes="54447,23710,51142,26085,20772,2877,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemSkyfall" skillId="SkyfallPlayer" nameSpec="Skyfall" level="21" quality="20" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SupportGemChaosInfusion" skillId="SupportAddedChaosDamagePlayer" nameSpec="Chaos Attunement" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Wand
Dueling Wand
Quality: 20
Implicits: 0
+200 to maximum Mana
42% more Spell Damage
+5 to Level of all Cold Spell Skills
    </Item>
    <Item id="2">
Rarity: RARE
Test Tiara
Runeforged Ancestral Tiara
Quality: 20
Energy Shield: 200
Ward: 300
Implicits: 0
+400 to maximum Mana
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Helmet" itemId="2"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyLevel" number="85"/>
    <Input name="enemyIsBoss" string="Boss"/>
    <Input name="conditionEnemyShocked" boolean="true"/>
    <Input name="conditionShockEffect" number="20"/>
    <Input name="customMods" string="+2500 to maximum Mana"/>
  </ConfigSet></Config>
</PathOfBuilding2>`;
}

function issue76WardboundLichRunicWardXml(): string {
  return `<PathOfBuilding2>
  <Build level="95" targetVersion="0_1" className="Witch" ascendClassName="Lich" ascendancyName="Lich" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="3" ascendancyInternalId="Witch3" nodes="54447,23710,51142,26085,20772,2877,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemWardboundMinions" skillId="WardboundMinionsPlayer" nameSpec="Wardbound Minions" level="21" quality="20" count="27" enabled="true"/>
      <Gem gemId="Metadata/Items/Gem/SupportGemConsideredCasting" skillId="SupportConsideredCastingPlayer" nameSpec="Considered Casting" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SupportGemControlledDestruction" skillId="SupportControlledDestructionPlayer" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Wand
Dueling Wand
Quality: 20
Implicits: 0
+200 to maximum Mana
42% more Spell Damage
Minions deal 70% increased Damage
    </Item>
    <Item id="2">
Rarity: RARE
Test Sceptre
Stoic Sceptre
Quality: 20
LevelReq: 64
Spirit: 100
Implicits: 4
{rune}Gain 15% of maximum Life as Extra maximum Runic Ward
{rune}60% less Mana Regeneration Rate
{rune}15% less maximum Life
{rune}Mana Recovery from Regeneration is also applied to Runic Ward
+300 to maximum Mana
Allies in your Presence have 20% increased Cast Speed
Allies in your Presence deal 100% increased Damage
+5 to Level of all Minion Skills
    </Item>
    <Item id="3">
Rarity: RARE
Test Tiara
Runeforged Ancestral Tiara
Quality: 20
Energy Shield: 200
Ward: 300
Implicits: 0
+400 to maximum Mana
60% of Damage is taken from Mana before Life
    </Item>
    <Item id="4">
Rarity: UNIQUE
Midnight Braid
Linen Belt
Implicits: 1
Has 2 Charm Slots
+46 to maximum Mana
+15% to all Elemental Resistances
50% of Damage taken Recouped as Mana
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
      <Slot name="Helmet" itemId="3"/>
      <Slot name="Belt" itemId="4"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyLevel" number="85"/>
    <Input name="enemyIsBoss" string="Boss"/>
    <Input name="conditionEnemyShocked" boolean="true"/>
    <Input name="conditionShockEffect" number="20"/>
    <Input name="customMods" string="+2500 to maximum Mana"/>
  </ConfigSet></Config>
</PathOfBuilding2>`;
}

function issue77LethalDrawDoomfletchXml(withRotation: boolean, withOnslaught = false): string {
  const trinityGroup = withRotation
    ? `\n    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gem/SkillGemTrinity" skillId="TrinityPlayer" nameSpec="Trinity" level="17" quality="20" enabled="true"/>
    </Skill>`
    : '';
  const rotationInputs = withRotation
    ? `\n    <Input name="useFrenzyCharges" boolean="true"/>
    <Input name="overrideFrenzyCharges" number="4"/>
    <Input name="configResonanceCount" number="300"/>
    <Input name="conditionHitMeleeRecently" boolean="true"/>`
    : '';
  return `<PathOfBuilding2>
  <Build level="95" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemSpiralVolley" skillId="SpiralVolleyPlayer" nameSpec="Spiral Volley" level="21" quality="20" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SupportGemPrimalArmamentTwo" skillId="SupportElementalArmamentPlayerTwo" nameSpec="Elemental Armament II" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SupportGemChaosInfusion" skillId="SupportAddedChaosDamagePlayer" nameSpec="Chaos Attunement" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gem/SupportGemRetreatThree" skillId="SupportRetreatPlayerThree" nameSpec="Retreat III" level="20" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SupportGemCloseCombatTwo" skillId="SupportCloseCombatPlayerTwo" nameSpec="Close Combat II" level="20" quality="0" enabled="true"/>
    </Skill>${trinityGroup}
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Doomfletch
Composite Bow
Quality: 20
Physical Damage: 31-49
Critical Strike Chance: 5%
Attacks per Second: 1.2
Implicits: 0
Adds 7 to 10 Physical Damage
+10 to Dexterity
40% increased Mana Regeneration Rate
Attacks with this Weapon Gain 100% of Physical damage as extra damage of each Element
    </Item>
    <Item id="2">
Rarity: UNIQUE
The Lethal Draw
Sacral Quiver
Implicits: 0
10% increased Attack Speed
Gain 5 Life per Enemy Hit with Attacks
+23% Surpassing chance to Pierce a target
Bow Attacks consume 10% of your maximum Life Flask Charges if possible to deal added Physical damage equal to 10% of Flask's Life Recovery amount
    </Item>
    <Item id="3">
Rarity: UNIQUE
Waistgate
Heavy Belt
Implicits: 1
Has 2 Charm Slots
+72 to maximum Life
+52 to maximum Mana
28% increased Flask Life Recovery rate
24% increased Flask Mana Recovery rate
Life and Mana Flasks can be equipped in either slot
    </Item>
    <Item id="4">
Rarity: MAGIC
Ultimate Life Flask
Quality: 20
Implicits: 0
71% increased Amount Recovered
    </Item>
    <Item id="5">
Rarity: UNIQUE
Opportunity
Ultimate Life Flask
Quality: 20
Implicits: 0
Effect is not removed when Unreserved Life is Filled
Cannot be Used manually
Used when you release a skill with Perfect Timing
Skills have 87% longer Perfect Timing window during effect
150% increased Amount Recovered
48% reduced Recovery rate
52% reduced Charges per use
    </Item>
    <Item id="7">
Rarity: UNIQUE
Leopold's Applause
Embroidered Gloves
Quality: 20
Energy Shield: 88
Implicits: 1
{enchant}+1 to Maximum Frenzy Charges
88% increased Energy Shield
+86 to maximum Mana
Damage Penetrates 10% Elemental Resistances
Your Hits can Penetrate Elemental Resistances down to a minimum of -50%
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
      <Slot name="Belt" itemId="3"/>
      <Slot name="Flask 1" itemId="4" active="false"/>
      <Slot name="Flask 2" itemId="5" active="false"/>
      <Slot name="Gloves" itemId="7"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyLevel" number="85"/>
    <Input name="enemyIsBoss" string="Boss"/>
    <Input name="buffOnslaught" boolean="${withOnslaught ? 'true' : 'false'}"/>
    <Input name="conditionEnemyShocked" boolean="true"/>
    <Input name="conditionShockEffect" number="20"/>
    <Input name="customMods" string="+120 to Spirit"/>${rotationInputs}
  </ConfigSet></Config>
</PathOfBuilding2>`;
}

function issue3MasterAtArmsDefianceBannerXml(opts: {
  activeSet: 1 | 3;
  mainSets: string;
  ws1?: number[];
  ws3?: number[];
  extraShared?: number[];
  ws3BannerMod?: boolean;
  enduringLegacy?: boolean;
  prependUnearthAndSelectSecond?: boolean;
  customMods?: string;
}): string {
  const ws1 = opts.ws1 ?? [];
  const ws3 = opts.ws3 ?? [];
  const mainIdx = opts.prependUnearthAndSelectSecond ? '2' : '1';
  const bannerSharedPath = '59779,42350,61438,28510,45969,25374,53589,48670,51299,35265,31903,37258,28304,21762,28175,48026,20842';
  const nodes = [50986, 62386, 34463, 50042, campaignNodes, bannerSharedPath, ...(opts.extraShared ?? []), ...ws1, ...ws3].join(',');
  return `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="Master at Arms" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="1_0" classId="4" classInternalId="3" ascendClassId="1" nodes="${nodes}">
      ${ws1.length ? `<WeaponSet1 nodes="${ws1.join(',')}"/>` : ''}
      ${ws3.length ? `<WeaponSet3 nodes="${ws3.join(',')}"/>` : ''}
    </Spec>
  </Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="${mainIdx}" mainActiveSkillCalcs="${mainIdx}" ${opts.mainSets}>${opts.prependUnearthAndSelectSecond ? '\n      <Gem gemId="Metadata/Items/Gems/SkillGemUnearth" skillId="UnearthPlayer" nameSpec="Unearth" level="20" quality="0" enabled="true"/>' : ''}
      <Gem gemId="Metadata/Items/Gems/SkillGemEviscerate" skillId="EvisceratePlayer" nameSpec="Eviscerate" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="false" set2="false" set3="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemDefianceBanner" skillId="DefianceBannerPlayer" nameSpec="Defiance Banner" level="20" quality="0" enabled="true"/>
      ${opts.enduringLegacy ? '<Gem gemId="Metadata/Items/Gems/SkillGemEnduringLegacyReservation" skillId="EnduringLegacyReservationPlayer" nameSpec="Enduring Legacy" level="20" quality="0" enabled="true"/>' : ''}
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1" weaponSet="${opts.activeSet}" useSecondWeaponSet="false">
    <Item id="1">
Rarity: RARE
Test Plate
Champion Cuirass
Implicits: 0
+1000 to Armour
+1000 to Evasion Rating
+100 to Spirit
    </Item>
    <Item id="2">
Rarity: RARE
WS1 Blade
Twilight Longsword
Implicits: 0
    </Item>
    <Item id="3">
Rarity: RARE
WS3 Banner Blade
Twilight Longsword
Implicits: 0
${opts.ws3BannerMod ? 'Banner Skills have 50% increased Aura Magnitudes' : ''}
    </Item>
    <ItemSet id="1" weaponSet="${opts.activeSet}" useSecondWeaponSet="false">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
      <Slot name="Weapon 1 Set 3" itemId="3"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="bannerPlanted" boolean="true"/>${opts.customMods ? `\n    <Input name="customMods" string="${opts.customMods}"/>` : ''}
  </ConfigSet></Config>
</PathOfBuilding2>`;
}

function issue74GasGrenadePoisonCloudXml(extraCustomMods = ''): string {
  return `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="9" classInternalId="9" ascendClassId="0" nodes="50986,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" includeInFullDPS="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemToxicGrenade" skillId="ToxicGrenadePlayer" nameSpec="Gas Grenade" level="20" quality="0" enabled="true">
        <StatSetIndex grantedEffect="ToxicGrenadePlayer" index="2"/>
        <StatSetCalcsIndex grantedEffect="ToxicGrenadePlayer" index="2"/>
      </Gem>
      <Gem gemId="Metadata/Items/Gems/SkillGemDeadlyPoisonSupportTwo" skillId="SupportDeadlyPoisonPlayerTwo" nameSpec="Deadly Poison II" level="1" quality="0" enabled="true"/>
      <Gem gemId="Metadata/Items/Gems/SkillGemTacatisIreSupport" skillId="SupportTacatisIrePlayer" nameSpec="Tacati's Ire" level="1" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Test Crossbow
Trarthan Cannon
Implicits: 0
Adds 100 to 100 Physical Damage
Adds 20 to 350 Lightning Damage
Adds 120 to 210 Cold Damage
    </Item>
    <Item id="2">
Rarity: UNIQUE
Original Sin
Amethyst Ring
Implicits: 1
+10% to Chaos Resistance
100% of Elemental Damage Converted to Chaos Damage
+20% to Chaos Resistance
Chaos Resistance of Enemies in your Presence is 0
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Ring 1" itemId="2"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyArmour" number="0"/>
    <Input name="enemyEvasion" number="0"/>
    <Input name="enemyChaosResist" number="0"/>
    <Input name="multiplierWitheredStackCount" number="10"/>
    <Input name="multiplierRage" number="48"/>
    <Input name="customMods" string="+18 to Maximum Rage
Gain 1 Rage on Hit
25% chance to inflict Withered for 4 seconds on Hit${extraCustomMods}"/>
  </ConfigSet></Config>
</PathOfBuilding2>`;
}

ORACLE_BENCHMARKS.push(
  ...LOCALIZED_ORACLE_BENCHMARKS,
  {
    id: 'poe1_r6_discharge_ralakesh_zero_removable',
    title: "PoE 1 (R6) — Discharge + Ralakesh's Impatience with 0 removable charges deals 0 DPS",
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec title="Ralakesh" treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Discharge">
        <Gem gemId="Metadata/Items/Gems/SkillGemDischarge" skillId="Discharge" nameSpec="Discharge" level="20" quality="0" enabled="true"/>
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
    <ItemSet id="1"><Slot name="Boots" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r6_discharge_one_power_charge_intrinsic',
    title: 'PoE 1 (R6) — Discharge with 1 removable Power Charge uses unscaled intrinsic charge base damage (756.45 DPS)',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec title="Discharge" treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Discharge">
        <Gem gemId="Metadata/Items/Gems/SkillGemDischarge" skillId="Discharge" nameSpec="Discharge" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="usePowerCharges" boolean="true"/><Input name="overridePowerCharges" number="1"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe1_r6_discharge_one_power_charge_plus_600pct_added_fire',
    title: 'PoE 1 (R6) — Discharge with 1 removable Power Charge + external flat Added Spell Fire Damage scaled at 600%',
    game: 'poe1',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" targetVersion="3_0" bandit="None" className="Duelist" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec title="Discharge" treeVersion="3_30" classId="4" ascendClassId="0" nodes="50986"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" slot="Body Armour" label="Discharge">
        <Gem gemId="Metadata/Items/Gems/SkillGemDischarge" skillId="Discharge" nameSpec="Discharge" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="usePowerCharges" boolean="true"/><Input name="overridePowerCharges" number="1"/><Input name="customMods" string="Adds 100 to 100 Fire Damage to Spells"/></ConfigSet></Config>
</PathOfBuilding>`,
  },
  {
    id: 'poe2_r6_spiral_volley_frenzy_override_4_in_combat',
    title: 'PoE 2 1.0 (R6) — Spiral Volley with overrideFrenzyCharges=4 in Combat uses 4 removable Frenzy Charges while maximum stays 3',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemSpiralVolley" skillId="SpiralVolleyPlayer" nameSpec="Spiral Volley" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Composite Bow
Physical Damage: 31-49
Critical Strike Chance: 5%
Attacks per Second: 1.2
Implicits: 0
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="useFrenzyCharges" boolean="true"/><Input name="overrideFrenzyCharges" number="4"/></ConfigSet></Config>
</PathOfBuilding2>`,
  },
  {
    id: 'poe2_r6_spiral_volley_frenzy_override_3_in_combat',
    title: 'PoE 2 1.0 (R6) — Spiral Volley with overrideFrenzyCharges=3 uses 3 removable Frenzy Charges',
    game: 'poe2',
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemSpiralVolley" skillId="SpiralVolleyPlayer" nameSpec="Spiral Volley" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Composite Bow
Physical Damage: 31-49
Critical Strike Chance: 5%
Attacks per Second: 1.2
Implicits: 0
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="useFrenzyCharges" boolean="true"/><Input name="overrideFrenzyCharges" number="3"/></ConfigSet></Config>
</PathOfBuilding2>`,
  },
  ...POE1_ROUND4_BENCHMARKS,
  ...POE2_ROUND4_BENCHMARKS,
);

function leylinesSpark(onLeyline: boolean, quality: number): OracleBenchmarkCase {
  return {
    id: `poe2_1_0_leylines_spark_${onLeyline ? 'on' : 'off'}_q${quality}`,
    title: `PoE 2 1.0 — Spark with Leylines ${onLeyline ? 'active' : 'inactive'} at level 20 Q${quality}`,
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="6" ascendClassId="0" nodes="60398"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" level="20" quality="0" enabled="true"/>
    </Skill>
    <Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemLeylines" skillId="LeylinesPlayer" nameSpec="Leylines" level="20" quality="${quality}" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: NORMAL
Rusted Greathammer
Implicits: 0
  </Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="onLeyline" boolean="${onLeyline}"/></ConfigSet></Config>
</PathOfBuilding2>`,
  };
}

ORACLE_BENCHMARKS.push(leylinesSpark(false, 0), leylinesSpark(true, 0), leylinesSpark(true, 20));

function poe2Fcd1c180Benchmarks(): OracleBenchmarkCase[] {
  const daggerStab = '<Gem skillId="MeleeDaggerPlayer" nameSpec="Dagger Stab" enabled="true" level="20" quality="0"/>';
  const spark = '<Gem gemId="Metadata/Items/Gems/SkillGemSpark" skillId="SparkPlayer" nameSpec="Spark" enabled="true" level="1" quality="0"/>';
  const stealth = '<Input name="conditionInStealth" boolean="true"/>';
  function entry(id: string, title: string, gear: readonly (readonly [string, string])[], inputs = '', gem = spark): OracleBenchmarkCase {
    return {
      id: `poe2_fcd1c180_${id}`, title, game: 'poe2',
      xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" set1="true" set2="true">${gem}</Skill></SkillSet></Skills>
  <Items activeItemSet="1">${gear.map(([, raw], index) => `<Item id="${index + 1}">\nRarity: NORMAL\n${raw}\n</Item>`).join('')}
  <ItemSet id="1">${gear.map(([slot], index) => `<Slot name="${slot}" itemId="${index + 1}" active="true"/>`).join('')}</ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0"/><Input name="enemyEvasion" number="0"/>${inputs}</ConfigSet></Config>
</PathOfBuilding2>`,
    };
  }
  return [
    entry('shrine_sceptre', 'Quality on Shrine Sceptre grants Purity of Ice',
      [['Weapon 1', 'Shrine Sceptre (Purity of Cold)\nQuality: 20\nImplicits: 1\nGrants Skill: Level 1 Purity of Ice']]),
    entry('engraved_knife', 'Engraved Knife makes Ambushing Hits lucky',
      [['Weapon 1', 'Engraved Knife\nImplicits: 1\nDamage of Ambushing Hits with this Weapon is Lucky']], stealth, daggerStab),
    entry('obsidian_dagger', 'Obsidian Dagger inflicts Bleeding on Ambushing Hits',
      [['Weapon 1', 'Obsidian Dagger\nImplicits: 1\nAmbushing Hits with this Weapon inflict Bleeding']], stealth, daggerStab),
    entry('moon_dagger', 'Moon Dagger boosts Ambushing Strikes',
      [['Weapon 1', 'Moon Dagger\nImplicits: 1\nAmbushing Strikes are Lunaris Boosted']], stealth, daggerStab),
    entry('lucky_block', 'Lucky block applies across damage categories', [['Weapon 2', 'Splintered Tower Shield']],
      `<Input name="customMods" string="Gain 40% base chance to block from equipped shield instead of the shield's value\nChance to Block Damage is Lucky"/>`),
    entry('empty_charms', 'Ruby Charm effect scales with empty charm slots',
      [['Belt', 'Rawhide Belt\nImplicits: 1\nHas 3 Charm Slots'], ['Charm 1', 'Ruby Charm']],
      '<Input name="customMods" string="Charms applied to you have 100% increased Effect per Empty Charm Slot"/>'),
    entry('crit_ailments_split', 'Crit-only poison bonus scales only the critical hit portion',
      [['Weapon 1', 'Glass Shank\nImplicits: 0']],
      '<Input name="customMods" string="Your Hits can\'t be Evaded\n+40% to Critical Hit Chance\n100% chance to Poison on Hit\nPoison you inflict with Critical Hits deals 100% more Damage"/>', daggerStab),
    entry('crit_ailments_never_from_crit', 'AilmentsAreNeverFromCrit suppresses crit-only poison bonus',
      [['Weapon 1', 'Glass Shank\nImplicits: 0']],
      '<Input name="customMods" string="Your Hits can\'t be Evaded\n+40% to Critical Hit Chance\n100% chance to Poison on Hit\nPoison you inflict with Critical Hits deals 100% more Damage\nAilments never count as being from Critical Hits"/>', daggerStab),
    {
      id: 'poe2_fcd1c180_skeletal_cleric_plus1',
      title: 'Skeletal Cleric Lv20 with +1 to Level of all Minion Skills (Lv21 Spirit 19 & heal 31336)',
      game: 'poe2',
      xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459,${campaignNodes}"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" set1="true" set2="true">${spark}</Skill>
    <Skill enabled="true" set1="true" set2="true"><Gem gemId="Metadata/Items/Gems/SkillGemSummonSkeletalCleric" skillId="SummonSkeletalClericsPlayer" nameSpec="Skeletal Cleric" enabled="true" level="20" quality="0" count="1"/></Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1"><Item id="1">
Rarity: NORMAL
Attuned Wand
Implicits: 0
+1 to Level of all Minion Skills
</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1" active="true"/></ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyArmour" number="0"/><Input name="enemyEvasion" number="0"/></ConfigSet></Config>
</PathOfBuilding2>`,
    },
  ];
}

ORACLE_BENCHMARKS.push(...poe2Fcd1c180Benchmarks());

for (const [index, bench] of ORACLE_BENCHMARKS.entries()) {
  if (bench.game === 'poe2') {
    ORACLE_BENCHMARKS[index] = { ...bench, xml: migrateBenchmarkXml(bench.id, bench.xml) };
  }
}
