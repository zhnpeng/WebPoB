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

const gem = (skillId: string, name: string, options = '') =>
  `<Gem skillId="${skillId}" nameSpec="${name}" level="20" quality="0" enabled="true" ${options}/>`;

const group = (gems: string, options = '') =>
  `<Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" ${options}>${gems}</Skill>`;

const sword = (id: number, extra = '') => `<Item id="${id}">Rarity: RARE
Test Sword
Rusted Sword
Quality: 0
Implicits: 0
${extra}</Item>`;

const build = (skills: string, items = '', slots = '', config = '', champion = false) => `<PathOfBuilding>
<Build level="90" targetVersion="3_0" className="${champion ? 'Duelist' : 'Witch'}" ascendClassName="${champion ? 'Champion' : 'None'}" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="3_30" classId="${champion ? 4 : 3}" ascendClassId="${champion ? 3 : 0}" nodes="${champion ? '50986,43725,27604' : '54447'}"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1">${skills}</SkillSet></Skills>
<Items activeItemSet="1">${items}<ItemSet id="1">${slots}</ItemSet></Items>
<Config activeConfigSet="1"><ConfigSet id="1">${config}</ConfigSet></Config>
</PathOfBuilding>`;

const mainHand = '<Slot name="Weapon 1" itemId="1"/>';
const cyclone = group(gem('Cyclone', 'Cyclone'));

POE1_P95_MELEE_BENCHMARKS.push(
  {
    id: 'poe1_p95_champion_intimidate_triple_damage',
    title: 'PoE 1 Champion default Intimidate and generic triple damage',
    game: 'poe1',
    xml: build(cyclone, sword(1), mainHand, '<Input name="customMods" string="100% chance to deal Triple Damage"/>', true),
  },
  {
    id: 'poe1_p95_dual_wield_local_accuracy',
    title: 'PoE 1 dual-wield attacks confirm hits and critical strikes with each weapon',
    game: 'poe1',
    xml: build(cyclone, sword(1, '+125 to Accuracy Rating') + sword(2), mainHand + '<Slot name="Weapon 2" itemId="2"/>'),
  },
  {
    id: 'poe1_p95_spider_web_resistance',
    title: 'PoE 1 Spider Web resistance penalty applies with configured stacks',
    game: 'poe1',
    xml: build(
      group(gem('Fireball', 'Fireball')) + group(gem('AspectOfTheSpider', 'Aspect of the Spider')),
      '', '',
      `<Input name="aspectOfTheSpiderWebStacks" number="3"/><Input name="customMods" string="Enemies affected by your Spider's Webs have -15% to All Resistances"/>`,
    ),
  },
  {
    id: 'poe1_p95_holy_relic_attack_trigger',
    title: 'PoE 1 Eclipse-supported Holy Relic triggers at the player attack rate',
    game: 'poe1',
    xml: build(
      group(gem('SummonHolyRelicAltX', 'Summon Holy Relic of Conviction', 'skillMinion="HolyLivingRelic" skillMinionSkill="1"') +
        '<Gem skillId="SupportEclipse" nameSpec="Eclipse" level="4" quality="0" enabled="true"/>') +
      group(gem('LancingSteelAltX', 'Lancing Steel of Spraying')),
      sword(1), mainHand,
    ),
  },
);

POE1_P95_MELEE_BENCHMARKS.push(
  {
    id: 'poe1_p95_minion_guardian_party_culling',
    title: 'PoE 1 minions receive Animate Guardian and party buffs and apply culling to combined DPS',
    game: 'poe1',
    xml: build(
      group(gem('SummonHolyRelicAltX', 'Summon Holy Relic of Conviction', 'skillMinion="HolyLivingRelic" skillMinionSkill="1"')) +
      group(gem('LancingSteelAltX', 'Lancing Steel of Spraying')) +
      group(gem('AnimateGuardian', 'Animate Guardian', 'skillMinion="AnimatedArmour" skillMinionItemSet="2"'), 'slot="Helmet"'),
      sword(1) + `<Item id="2">Rarity: UNIQUE
Kingmaker
Despot Axe
Implicits: 0
300% increased Physical Damage
nearby Allies have Culling Strike
nearby Allies have +50% to Critical Strike Multiplier</Item>`, mainHand,
    ).replace('</Items>', '<ItemSet id="2"><Slot name="Weapon 1" itemId="2"/></ItemSet></Items>')
      .replace('</PathOfBuilding>', `<Party destination="All"><ImportedBuffs name="Aura">otherEffects
Kingmaker|100|50|Kingmaker|CritMultiplier|BASE|-|-|-
Kingmaker|100|10|Kingmaker|CullPercent|MAX|-|-|-
---
</ImportedBuffs></Party></PathOfBuilding>`),
  },
  {
    id: 'poe1_p95_matching_socket_quality_offset',
    title: 'PoE 1 matching socket quality follows gem position across linked groups in one item',
    game: 'poe1',
    xml: build(
      group(gem('Fireball', 'Fireball'), 'slot="Body Armour"') +
      group(gem('Cyclone', 'Cyclone') + gem('SupportBrutality', 'Brutality'), 'slot="Body Armour"'),
      sword(1) + `<Item id="2">Rarity: NORMAL
Simple Robe
Sockets: R R-B
Implicits: 0
</Item>`, mainHand + '<Slot name="Body Armour" itemId="2"/>',
    ).replace('mainSocketGroup="1"', 'mainSocketGroup="2"'),
  },
);
