import { beforeAll, expect, it } from 'vitest';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { createEmptyBuild } from '@webpob/data';
import { resolveGroupActiveCandidates } from '../activeSkillResolver.js';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';
import { computeOffence } from '../calcOffence.js';
import { runCalcDefence } from '../calcDefence.js';
import { discoverGrantedSkills } from '../grantedSkills.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

const discharge = 'TriggeredElementalDischargeOnConsumeIgnitePlayer';

function single(gemId: string) {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = '1_0';
  build.skills = [{ id: 'group', enabled: true, includeInFullDps: true, label: '',
    gems: [{ instanceId: 'gem', gemId, enabled: true, level: 20, quality: 0 }] }];
  build.mainSkillGroupId = 'group';
  return build;
}

it.each(['poe2_triggeredbloodnovafromlifeflask', 'poe2_triggeredmoonbeamfrompowercharge'])(
  'keeps an unsourced %s hit preview out of active events and Full DPS', id => {
    const { offence } = calculateBuild(single(id));
    expect(offence).toMatchObject({ triggerRate: 0, speed: 0, hitDps: 0, fullDps: 0, showAverage: true });
    expect(offence.averageHit).toBeGreaterThan(0);
    expect(offence.totalDps).toBeGreaterThan(0);
  },
);

it('selects the lightning grant ahead of conflicting cold aliases and uses its own damage curve', () => {
  const build = single('poe2_stormcaster');
  const group = build.skills[0]!;
  Object.assign(group.gems[0]!, { skillIdAttr: 'ByrnabasTornadoColdPlayer', variantId: 'ByrnabasTornadoLightning' });
  expect(resolveGroupActiveCandidates(build, group).primary?.grant?.effectId).toBe('ByrnabasTornadoLightningPlayer');
  const { offence } = calculateBuild(build);
  expect(offence.damageByType.Lightning.average).toBeGreaterThan(0);
  expect(offence.damageByType.Cold.average).toBe(0);
  expect(offence.hitDps / offence.averageHit).toBeCloseTo(5, 2);
});

it.each([0, 1])('gates Storm Caster by weapon set and separates capacity +%i from hit frequency', limit => {
  const build = single('poe2_stormcaster');
  build.level = 90;
  build.config = xmlToBuild('<PathOfBuilding2><Build level="90"/><Tree><Spec treeVersion="1_0"/></Tree><Config/></PathOfBuilding2>').config;
  const group = build.skills[0]!;
  group.slot = 'Body Armour';
  group.gems[0]!.skillIdAttr = 'ByrnabasTornadoColdPlayer';
  build.config.rawInputs = { ...build.config.rawInputs, conditionEnemyInYourStorm: true };
  group.weaponSets = [2];
  expect(runCalcSetup(build).db.getEvalContext().conditions.EnemyInYourStorm).toBeFalsy();
  group.weaponSets = [1];
  const setup = runCalcSetup(build);
  for (const db of [setup.db, setup.auraEnemyDb]) expect(db.getEvalContext().conditions.EnemyInYourStorm).toBe(true);
  setup.db.addMod({ name: 'ActiveStormLimit', type: 'BASE', value: limit, source: 'Storm Limit', flags: 0, keywordFlags: 0 });
  const result = computeOffence(build, setup.db, runCalcDefence(build, setup).defence);
  expect(result).toMatchObject({ speed: 0, showAverage: true, totalDps: 59.64, hitDps: 298.2, fullDps: 298.2 });
  expect(result.hitDps / result.averageHit).toBeCloseTo(5, 2);
  group.enabled = false;
  expect(runCalcSetup(build).auraEnemyDb.getEvalContext().conditions.EnemyInYourStorm).toBeFalsy();
});

it.each(['item', 'custom', 'tree'])('routes %s storm penalties to the enemy only, once per condition', source => {
  const build = single('poe2_stormcaster');
  build.level = 90;
  build.config = xmlToBuild('<PathOfBuilding2><Build level="90"/><Tree><Spec treeVersion="1_0"/></Tree><Config/></PathOfBuilding2>').config;
  build.skills[0]!.gems[0]!.skillIdAttr = 'ByrnabasTornadoColdPlayer';
  const before = calculateBuild(build).defence;
  const line = 'Enemies in your Storms have -22% to all Elemental Resistances';
  if (source === 'item') {
    build.items.ring = { id: 'ring', name: 'Test', baseName: 'Amethyst Ring', rarity: 'RARE',
      slotType: 'Ring 1', quality: 0, implicits: [], explicits: [line] };
    build.equipped['Ring 1'] = 'ring';
  } else if (source === 'custom') {
    build.config.customMods = line;
  } else {
    build.tree.allocatedNodeIds.push(44871);
    build.tree.nodeOverrides = { 44871: { stats: [line] } };
  }
  for (const active of [true, false]) {
    build.config.rawInputs = { ...build.config.rawInputs, conditionEnemyInYourStorm: active };
    const { db, auraEnemyDb } = runCalcSetup(build);
    for (const stat of ['FireResist', 'ColdResist', 'LightningResist']) {
      expect(db.rawMods(stat).some(mod => mod.target === 'enemy')).toBe(false);
      expect(auraEnemyDb.sum('BASE', stat)).toBe(active ? -22 : 0);
    }
    const { defence, offence } = calculateBuild(build);
    expect(defence).toMatchObject({ fireResist: -50, coldResist: -50, lightningResist: -50,
      effectiveHitPool: before.effectiveHitPool });
    expect(offence).toMatchObject(active ? { averageHit: 85.88, hitDps: 429.41 } : { averageHit: 59.64, hitDps: 298.2 });
  }
});

it('recovers an unmounted trigger even if the wand only carries the fractured line', () => {
  const build = single('poe2_spark');
  build.items.wand = { id: 'wand', name: 'Rare Wand', baseName: 'Dueling Wand', rarity: 'RARE',
    slotType: 'Weapon 1', quality: 0, implicits: ['Grants Skill: Level 20 Spellslinger'],
    explicits: ['{fractured}Trigger Elemental Discharge when you Consume Ignite'] };
  build.equipped['Weapon 1'] = 'wand';
  expect(discoverGrantedSkills(build).map(g => g.gem?.id)).toEqual(['poe2_spellslinger', discharge]);
});

it('repairs only the support-only row, retains both wand grants and preserves the linked support across XML', () => {
  const imported = xmlToBuild(diagnostic);
  for (const build of [imported, xmlToBuild(buildToPobXml(imported))]) {
    const wand = build.skills[1]!;
    expect(wand.slot).toBe('Weapon 1');
    expect(wand.source).toMatch(/^Item:/);
    expect(wand.gems).toHaveLength(6);
    expect(wand.gems[0]).toMatchObject({ gemId: discharge, fromItem: true, skillIdAttr: discharge, level: 20 });
    const grants = discoverGrantedSkills(build).filter(g => g.slot === 'Weapon 1');
    expect(grants.map(g => g.alreadyLinkedGroupId)).toEqual([build.skills[0]!.id, wand.id]);
    const { offence } = calculateBuild(build);
    // PoB2 1c42e596 after item-source repair. Fire Mastery cannot raise a non-gem grant.
    expect(offence).toMatchObject({ mainSkillLevel: 26, averageHit: 182396.64, hitDps: 0 });
    const storm = calculateBuild({ ...build, mainSkillGroupId: build.skills[3]!.id }).offence;
    expect(storm).toMatchObject({ mainSkillLevel: 29, averageHit: 19657.21, hitDps: 98286.05 });
    expect(storm.offenceSummary).toMatchObject({ dominantIncDamagePct: 581, dominantEnemyResistPct: 4,
      dominantEnemyDamageTakenPct: 26 });
    expect(offence.damageByType.Fire.average).toBe(0);
    expect(offence.damageByType.Cold.average).toBeGreaterThan(0);
    expect(offence.totalDps).toBeGreaterThan(0);
    const gloves = build.skills[2]!;
    expect(gloves.gems[1]?.gemId).toBe('poe2_elementaldischarge');
    const effects = resolveGroupActiveCandidates(build, gloves).effectiveActiveCandidates;
    expect(effects.map(c => c.grant?.effectId)).toContain('TriggeredFrostflamePlayer');
    gloves.mainActiveSkillIndex = effects.findIndex(c => c.grant?.effectId === 'TriggeredElementalDischargePlayer') + 1;
    build.mainSkillGroupId = gloves.id;
    expect(calculateBuild(build).offence.averageHit).toBeGreaterThan(0);
  }
});

it('keeps item level bonuses and removes precisely the Blasphemy resistance penalty', () => {
  const build = xmlToBuild(diagnostic);
  build.skills[8]!.enabled = false;
  const { offence } = calculateBuild(build);
  expect(offence).toMatchObject({ mainSkillLevel: 26, averageHit: 132997.55 });
  expect(offence.offenceSummary?.dominantEnemyResistPct).toBe(30);
});

it.each([false, true])('calculates the linked storm, wand hit and explosion with Infernalist = %s', infernalist => {
  const build = xmlToBuild(diagnostic);
  if (infernalist) {
    build.classId = 'Witch';
    build.ascendancyId = 'Infernalist';
    build.tree.allocatedNodeIds.push(25239, 34419);
    build.skills.push({ id: 'demon', enabled: true, label: '', gems: [{
      instanceId: 'demon', gemId: 'poe2_demonform', enabled: true, level: 20, quality: 0,
    }] });
    build.config.rawInputs = { ...build.config.rawInputs, inDemonForm: true };
  }
  expect(calculateBuild(build).offence.averageHit).toBeGreaterThan(0);
  const storm = build.skills[3]!;
  build.mainSkillGroupId = storm.id;
  const linked = calculateBuild(build).offence;
  expect(linked.mainSkillName.en).toBe('Storm Caster');
  expect(linked.averageHit).toBeGreaterThan(0);
  expect(linked.hitDps / linked.averageHit).toBeCloseTo(5, 2);
  storm.gems = storm.gems.slice(0, 1);
  const unlinked = calculateBuild(build).offence;
  expect(linked.hitDps).toBeGreaterThan(unlinked.hitDps);
  if (!infernalist) expect(unlinked).toMatchObject({ averageHit: 17075.84, hitDps: 85379.19 });
  const buff = build.skills[10]!;
  build.mainSkillGroupId = buff.id;
  expect(calculateBuild(build).offence.averageHit).toBe(0);
  buff.mainActiveSkillIndex = 2;
  expect(resolveGroupActiveCandidates(build, buff).primary?.grant?.effectId).toBe('TriggeredExplosiveTransmutationExplosionPlayer');
  expect(calculateBuild(build).offence.averageHit).toBeGreaterThan(0);
});

// Sanitized eleven-group regression. Preserve socket order, stat lines and tree selection.
const diagnostic = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="97" targetVersion="0_1" className="Ranger" ascendClassName="Pathfinder" ascendancyName="Pathfinder" mainSocketGroup="2" activeWeaponSet="1" bandit="None" buildName="Issue 78 Diagnostic Build" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" classId="2" ascendClassId="2" classInternalId="2" ascendancyInternalId="Ranger3" nodes="50459,1583,16,1506,2335,2955,3251,3567,3688,3823,4059,4739,4828,4959,5257,5314,5703,6008,7855,8569,8982,9654,9798,10131,10159,10192,10382,11672,12183,12412,13294,14231,14354,14446,14952,15838,15969,16367,16433,16499,17386,17796,18407,19044,19125,19722,19955,20718,21985,22185,22219,22419,22713,22820,23382,24868,25026,25557,25827,26135,28002,28800,29009,29240,29652,30762,30979,31238,31977,32009,32194,32763,32951,33242,33254,33736,34058,34570,36130,36379,36639,36676,36814,38338,38614,38856,39280,39567,39886,39990,40783,41029,41669,42339,43281,44455,44495,44669,45319,45885,45918,46034,46213,46358,46554,47168,47177,47270,47359,47555,47614,47759,48343,48552,48581,48736,48925,49123,49308,49357,50104,50121,50423,50755,50864,51184,51934,52660,52799,53975,54425,54521,55104,55241,55308,55507,55625,55668,56935,57513,57710,58096,59362,59376,60230,60692,60974,61403,61559,61963,61991,62677,64768" weaponSet1Nodes="" weaponSet2Nodes="" webpobVariantEffects="{7855,28411},{16433,12795},{22820,59392},{30762,27836},{52660,23584},{61559,29191},{61963,53541},{64768,57480}">
      <Sockets>
        <Socket nodeId="32763" itemId="16" />
        <Socket nodeId="36130" itemId="17" />
        <Socket nodeId="50864" itemId="18" />
      </Sockets>
      <Overrides>
        <AttributeOverride strNodes="18407,22419,34058,40783,47555,56935,57710" dexNodes="" intNodes="3251,4059,5314,8569,10131,10382,11672,14446,23382,25557,28002,29009,29240,30979,31238,32194,38856,39886,41029,44495,45885,46034,46358,46554,47168,47177,48552,48736,49357,50104,50423,54521,55668,59362,59376,61403,62677" />
        <VariantOverride nodeId="7855" effectId="28411" />
        <VariantOverride nodeId="16433" effectId="12795" />
        <VariantOverride nodeId="22820" effectId="59392" />
        <VariantOverride nodeId="30762" effectId="27836" />
        <VariantOverride nodeId="52660" effectId="23584" />
        <VariantOverride nodeId="61559" effectId="29191" />
        <VariantOverride nodeId="61963" effectId="53541" />
        <VariantOverride nodeId="64768" effectId="57480" />
      </Overrides>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1" title="Default">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" source="Item:5:Rare Dueling Wand, Dueling Wand" label="法术节魔" slot="Weapon 1" weaponSets="1" set1="true" set2="false" set3="false">
        <Gem skillId="MetaSpellslingerPlayer" fromItem="true" nameSpec="Spellslinger" level="20" quality="0" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" includeInFullDPS="true" label="元素解放" weaponSets="1,2,3" set1="true" set2="true" set3="true">
        <Gem gemId="poe2_elementaldischarge" nameSpec="Elemental Discharge" level="21" quality="0" enabled="true" />
        <Gem gemId="poe2_voranassiegesupport" nameSpec="Vorana&apos;s Siege" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_zenithsupporttwo" nameSpec="Zenith II" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_firemasterysupport" nameSpec="Fire Mastery" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_executesupportthree" nameSpec="Execute III" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_morrigansinsightsupport" nameSpec="Morrigan&apos;s Insight" level="20" quality="0" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" includeInFullDPS="true" source="Item:3:Blueflame Bracers, Goldcast Cuffs" label="霜焰" slot="Gloves" weaponSets="1,2,3" set1="true" set2="true" set3="true">
        <Gem skillId="TriggeredFrostflamePlayer" fromItem="true" nameSpec="Frostflame" level="18" quality="0" enabled="true" />
        <Gem gemId="poe2_elementaldischarge" nameSpec="Elemental Discharge" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_embittersupport" nameSpec="Embitter" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_zenithsupporttwo" nameSpec="Zenith II" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_coldmasterysupport" nameSpec="Cold Mastery" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_executesupportthree" nameSpec="Execute III" level="20" quality="0" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" includeInFullDPS="true" source="Item:1:Byrnabas, Wide Belt" label="风暴歌者" slot="Belt" weaponSets="1,2,3" set1="true" set2="true" set3="true">
        <Gem skillId="ByrnabasTornadoColdPlayer" fromItem="true" nameSpec="Storm Caster" level="18" quality="0" enabled="true" />
        <Gem gemId="poe2_lundarasgalesupport" nameSpec="Lundara&apos;s Gale" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_embittersupport" nameSpec="Embitter" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_wildshardssupportthree" nameSpec="Sione&apos;s Temper" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_controlleddestructionsupport" nameSpec="Controlled Destruction" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_executesupportthree" nameSpec="Execute III" level="20" quality="0" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" includeInFullDPS="true" label="汲取元素" weaponSets="1,2,3" set1="true" set2="true" set3="true">
        <Gem gemId="poe2_siphonelements" nameSpec="Siphon Elements" level="18" quality="0" enabled="true" />
        <Gem gemId="poe2_remnantpotencysupport" nameSpec="Remnant Potency" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_claritysupporttwo" nameSpec="Clarity II" level="20" quality="0" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" includeInFullDPS="true" label="元素汇流" weaponSets="1,2,3" set1="true" set2="true" set3="true">
        <Gem gemId="poe2_elementalconflux" nameSpec="Elemental Conflux" level="21" quality="20" enabled="true" />
        <Gem gemId="poe2_coldmasterysupport" nameSpec="Cold Mastery" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_uhtredomensupport" nameSpec="Uhtred&apos;s Omen" level="20" quality="0" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" includeInFullDPS="true" label="大法师" weaponSets="1,2,3" set1="true" set2="true" set3="true">
        <Gem gemId="poe2_archmage" nameSpec="Archmage" level="19" quality="20" enabled="true" />
        <Gem gemId="poe2_atziriscommunionsupport" nameSpec="Atziri&apos;s Communion" level="20" quality="0" enabled="true" />
      </Skill>
      <Skill enabled="false" mainActiveSkill="1" mainActiveSkillCalcs="1" label="寒霜爆" weaponSets="1,2,3" set1="true" set2="true" set3="true">
        <Gem gemId="poe2_frostbomb" nameSpec="Frost Bomb" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_potentexposuresupport" nameSpec="Potent Exposure" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_coldmasterysupport" nameSpec="Cold Mastery" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_efficiencysupporttwo" nameSpec="Efficiency II" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_longfusesupporttwo" nameSpec="Long Fuse II" level="20" quality="0" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="2" mainActiveSkillCalcs="2" includeInFullDPS="true" label="诅咒光环" weaponSets="1,2,3" set1="true" set2="true" set3="true">
        <Gem gemId="poe2_blasphemy" nameSpec="Blasphemy" level="18" quality="20" enabled="true" />
        <Gem gemId="poe2_elementalweakness" nameSpec="Elemental Weakness" level="19" quality="20" enabled="true" />
        <Gem gemId="poe2_magnifiedareasupporttwo" nameSpec="Magnified Area II" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_ritualisticcursesupport" nameSpec="Ritualistic Curse" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_cursedgroundsupport" nameSpec="Cursed Ground" level="20" quality="0" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" includeInFullDPS="true" label="魔力残片" weaponSets="1,2,3" set1="true" set2="true" set3="true">
        <Gem gemId="poe2_manaremnants" nameSpec="Mana Remnants" level="18" quality="20" enabled="true" />
        <Gem gemId="poe2_abundantremnantsiisupport" nameSpec="Abundant Remnants II" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_remnantpotencysupport" nameSpec="Remnant Potency" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_khatalsrejuvenationsupport" nameSpec="Khatal&apos;s Rejuvenation" level="20" quality="0" enabled="true" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="烈性转化" weaponSets="1,2,3" set1="true" set2="true" set3="true">
        <Gem skillId="ExplosiveTransmutationPlayer" nameSpec="Explosive Transmutation" level="20" quality="20" enabled="true" />
        <Gem gemId="poe2_spellcascadesupport" nameSpec="Spell Cascade" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_zenithsupporttwo" nameSpec="Zenith II" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_magnifiedareasupporttwo" nameSpec="Magnified Area II" level="20" quality="0" enabled="true" />
        <Gem gemId="poe2_efficiencysupporttwo" nameSpec="Efficiency II" level="20" quality="0" enabled="true" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1" weaponSet="1" useSecondWeaponSet="false">
    <Item id="1">
Rarity: UNIQUE
Byrnabas
Wide Belt
LevelReq: 14
ItemLevel: 80
Implicits: 3
Has 2 Charm Slots
28% increased Flask Charges gained
Grants Skill: Level 18 Storm Caster
+56 to maximum Mana
+31% to Cold Resistance
Regenerate 7.9 Life per second
Cannot be Chilled
风暴技能的上限 +1
    </Item>
    <Item id="2">
Rarity: UNIQUE
Lavianga&apos;s Spirits
Gargantuan Mana Flask
Quality: 20
LevelReq: 49
ItemLevel: 80
Implicits: 0
This Flask cannot be used, but its Effect is always active
71% reduced Amount Recovered
    </Item>
    <Item id="3">
Rarity: UNIQUE
Blueflame Bracers
Goldcast Cuffs
Quality: 20
Sockets: S S
Rune: Thane Grannell&apos;s Rune of Mastery
Rune: Snake Idol
LevelReq: 50
ItemLevel: 80
Armour: 149
Energy Shield: 46
Implicits: 5
{rune}8% increased Curse Magnitudes
{rune}30% increased Magnitude of Non-Damaging Ailments you inflict
{rune}Bonded: 15% increased Duration of Elemental Ailments on Enemies
{rune}Bonded: Remnants you create have 15% increased effect
Grants Skill: Level 18 Frostflame
153% increased Armour and Energy Shield
100% of Fire Damage Converted to Cold Damage
+28% to Fire Resistance
+21% to Cold Resistance
Cold Damage from Hits also Contributes to Flammability and Ignite Magnitudes
Corrupted
    </Item>
    <Item id="4">
Rarity: MAGIC
Golden Charm
LevelReq: 60
ItemLevel: 80
Implicits: 1
Used when you Kill a Rare or Unique Enemy
Recover 237 Mana when Used
29% reduced Charges per use
    </Item>
    <Item id="5">
Rarity: RARE
Rare Dueling Wand
Dueling Wand
Quality: 20
Sockets: S
Rune: Hedgewitch Assandra&apos;s Rune of Wisdom
LevelReq: 63
ItemLevel: 81
Implicits: 4
{rune}+1 to Level of all Spell Skills
{rune}Bonded: Archon recovery period expires 30% faster
Grants Skill: Level 20 Spellslinger
Grants Skill: Level 20 Elemental Discharge
{fractured}Trigger Elemental Discharge when you Consume Ignite
{desecrated}34% more Spell Damage
{desecrated}Minions deal 63% increased Damage
+4 to Level of all Cold Spell Skills
62% increased Mana Regeneration Rate
{crafted}+171 to maximum Mana
{crafted}+1 to Level of all Spell Skills
    </Item>
    <Item id="6">
Rarity: MAGIC
Stone Charm
LevelReq: 62
ItemLevel: 80
Implicits: 1
Used when you become Stunned
Gains 0.20 Charges per Second
39% increased Duration
    </Item>
    <Item id="7">
Rarity: MAGIC
Thawing Charm
LevelReq: 60
ItemLevel: 80
Implicits: 1
Used when you become Frozen
Also grants 463 Guard
27% reduced Charges per use
    </Item>
    <Item id="8">
Rarity: MAGIC
Ultimate Life Flask
Quality: 23
LevelReq: 60
ItemLevel: 80
Implicits: 0
Gains 0.25 Charges per Second
74% increased Amount Recovered
Corrupted
    </Item>
    <Item id="9">
Rarity: RARE
Rare Sekhema Sandals
Sekhema Sandals
Sockets: S
Rune: Uhtred&apos;s Sidereus
LevelReq: 80
ItemLevel: 80
Energy Shield: 220
Implicits: 2
{rune}Can roll Chronomancy modifiers
{rune}Bonded: 10% increased Cooldown Recovery Rate
{desecrated}25% increased Movement Speed
{desecrated}+45 to maximum Energy Shield
{desecrated}72% increased Energy Shield
{desecrated}+33% to Fire Resistance
{desecrated}+33% to Cold Resistance
{desecrated}26% increased Cooldown Recovery Rate
{desecrated}14% reduced Slowing Potency of Debuffs on You
Corrupted
    </Item>
    <Item id="10">
Rarity: RARE
Rare Azure Amulet
Azure Amulet
Catalyst: Sibilant
CatalystQuality: 37
LevelReq: 60
ItemLevel: 81
Implicits: 2
{enchant}Allocates Multitasking
23% increased Mana Regeneration Rate
{fractured}+4 to Level of all Spell Skills
{fractured}+20% to Maximum Quality
{desecrated}11% increased Cooldown Recovery Rate
+175 to maximum Mana
+47 to Spirit
+21 to Intelligence
    </Item>
    <Item id="11">
Rarity: RARE
Rare Vile Robe
Vile Robe
Quality: 20
Sockets: S S
Rune: Perfect Iron Rune
Rune: Perfect Iron Rune
LevelReq: 65
ItemLevel: 81
Energy Shield: 635
Implicits: 3
{rune}40% increased Armour, Evasion and Energy Shield
{rune}Bonded: +40 to maximum Life
{rune}Bonded: +40 to maximum Mana
{fractured}+56 to maximum Energy Shield
{desecrated}+27% to Chaos Resistance
93% increased Energy Shield
+56 to Spirit
+32 to Intelligence
+36% to Lightning Resistance
    </Item>
    <Item id="12">
Rarity: RARE
Rare Amethyst Ring
Amethyst Ring
Catalyst: Neural
CatalystQuality: 20
LevelReq: 60
ItemLevel: 80
Implicits: 1
+12% to Chaos Resistance
{fractured}Enemies in your Storms have -22% to all Elemental Resistances
Adds 13 to 20 Fire Damage to Attacks
+213 to maximum Mana
+16% to all Elemental Resistances
+29% to Fire Resistance
{crafted}4% increased maximum Mana
    </Item>
    <Item id="13">
Rarity: RARE
Rare Amethyst Ring
Amethyst Ring
Catalyst: Neural
CatalystQuality: 20
LevelReq: 57
ItemLevel: 79
Implicits: 1
+10% to Chaos Resistance
{desecrated}+15% to Cold and Chaos Resistances
+113 to Evasion Rating
+190 to maximum Mana
+37% to Cold Resistance
+39% to Lightning Resistance
{crafted}6% increased maximum Mana
    </Item>
    <Item id="14">
Rarity: RARE
Rare Ancestral Tiara
Ancestral Tiara
Quality: 20
Sockets: S
Rune: Quipolatl&apos;s Soul Core of Flow
LevelReq: 80
ItemLevel: 82
Energy Shield: 383
Implicits: 2
{rune}8% increased Skill Effect Duration
{rune}8% increased Cooldown Recovery Rate
{fractured}+44% to Cold Resistance
{fractured}+36% to Lightning Resistance
+54 to maximum Energy Shield
96% increased Energy Shield
+132 to maximum Mana
+27% to Fire Resistance
    </Item>
    <Item id="15">
Rarity: RARE
Rare Druidic Focus
Druidic Focus
Quality: 20
Sockets: S S S
Rune: Owl Idol
Rune: Owl Idol
Rune: Owl Idol
LevelReq: 65
ItemLevel: 82
Energy Shield: 413
Implicits: 2
{rune}36% increased Cooldown Recovery Rate
{rune}Bonded: 60% increased Effect of Archon Buffs on you
{desecrated}40% increased Energy Shield
{desecrated}+37 to maximum Mana
+89 to maximum Energy Shield
88% increased Energy Shield
+32% to Cold Resistance
+33% to Lightning Resistance
{crafted}50% increased Critical Hit Chance for Spells
Corrupted
    </Item>
    <Item id="16">
Rarity: UNIQUE
Heart of the Well
Diamond
Implicits: 5
{enchant}2% increased Movement Speed
{enchant}Gain 15% of Damage as Extra Cold Damage
{enchant}8% increased Life Regeneration rate
{enchant}Damaging Ailments deal damage 4% faster
{enchant}14% increased Cooldown Recovery Rate
    </Item>
    <Item id="17">
Rarity: RARE
Rare Sapphire
Sapphire
Implicits: 0
8% increased Spell Damage
29% increased Freeze Threshold
11% increased Elemental Damage
{crafted}Recover 1% of maximum Mana on Kill
    </Item>
    <Item id="18">
Rarity: UNIQUE
Undying Hate
Timeless Jewel
Radius: Very Large
Implicits: 0
Glorifying the defilement of 25532 souls in tribute to Kurgal
Passives in radius are Conquered by the Abyssals
Desecration makes this item unstable
    </Item>
    <ItemSet id="1" title="Default" weaponSet="1" useSecondWeaponSet="false">
      <Slot name="Belt" itemId="1" />
      <Slot name="Flask 2" itemId="2" active="true" />
      <Slot name="Gloves" itemId="3" />
      <Slot name="Charm 1" itemId="4" active="true" />
      <Slot name="Weapon 1" itemId="5" />
      <Slot name="Charm 2" itemId="6" active="true" />
      <Slot name="Charm 3" itemId="7" active="true" />
      <Slot name="Flask 1" itemId="8" active="true" />
      <Slot name="Boots" itemId="9" />
      <Slot name="Amulet" itemId="10" />
      <Slot name="Body Armour" itemId="11" />
      <Slot name="Ring 1" itemId="12" />
      <Slot name="Ring 2" itemId="13" />
      <Slot name="Helmet" itemId="14" />
      <Slot name="Weapon 2" itemId="15" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyLevel" number="85" />
      <Input name="enemyIsBoss" string="Boss" />
      <Input name="usePowerCharges" boolean="true" />
      <Input name="overridePowerCharges" number="3" />
      <Input name="useFrenzyCharges" boolean="false" />
      <Input name="overrideFrenzyCharges" number="3" />
      <Input name="useEnduranceCharges" boolean="false" />
      <Input name="overrideEnduranceCharges" number="3" />
      <Input name="buffOnslaught" boolean="false" />
      <Input name="configBossFaceBroken" number="64" />
      <Input name="adhesiveGrenadesStationary" number="0" />
      <Input name="decayInflictedPerSecond" number="0" />
      <Input name="conditionEnemyAlwaysDecayed" boolean="false" />
      <Input name="conditionEnemyShocked" boolean="true" />
      <Input name="conditionShockEffect" number="20" />
    </ConfigSet>
  </Config>
  <Notes></Notes>
</PathOfBuilding2>`;
