import type { OracleBenchmarkCase } from '../benchmarks.js';

// Six available stacks keep 1.1 hits/s over four seconds below the cap and
// make PoB2 expose TotalPoisonDPS for both the guaranteed and legacy rolls.
function vineArrow(id: string, title: string, implicit: string, guaranteedPoison: boolean): OracleBenchmarkCase {
  return {
    id: `poe2_v1_toxic_quiver_${id}`,
    title: `PoE 2 1.0 Ranger Vine Arrow, Toxic Quiver (${title})`,
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459"/></Tree>
<Skills activeSkillSet="1"><SkillSet id="1">
<Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
<Gem gemId="Metadata/Items/Gems/SkillGemVineArrow" skillId="VineArrowPlayer" nameSpec="Vine Arrow" level="20" quality="0" enabled="true"/>
</Skill>
</SkillSet></Skills>
<Items activeItemSet="1">
<Item id="1">
Rarity: RARE
Test Bow
Recurve Bow
Implicits: 0
Adds 100 to 100 Physical Damage
</Item>
<Item id="2">
Rarity: RARE
Test Quiver
Toxic Quiver
Implicits: ${implicit ? `1\n${implicit}` : '0'}
</Item>
<ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Weapon 2" itemId="2"/></ItemSet>
</Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="customMods" string="Your Hits can't be Evaded
Targets can be affected by +5 of your Poisons at the same time${guaranteedPoison ? '\n100% chance to Poison on Hit' : ''}"/></ConfigSet></Config>
</PathOfBuilding2>`,
  };
}

const magnitude = '20% increased Magnitude of Poison you inflict';
export const toxicQuiverBenchmarks: OracleBenchmarkCase[] = [
  vineArrow('blank', 'blank, guaranteed poison', '', true),
  vineArrow('magnitude', '20% magnitude, guaranteed poison', magnitude, true),
  vineArrow('no_chance', '20% magnitude, no poison chance', magnitude, false),
  vineArrow('legacy', 'legacy 25% chance only', '25% chance to Poison on Hit with Attacks', false),
];
