import type { OracleBenchmarkCase } from '../benchmarks.js';

// PoB2 76a451c474, Data/Skills/other.lua. Each case selects a single stat set.
function acidicConcoction(part: number, name: string, poisons = 1): OracleBenchmarkCase {
  return {
    id: `poe2_v1_acidic_concoction_${name.toLowerCase().replace(' ', '_')}_${poisons}`,
    title: `PoE 2 1.0 Pathfinder Acidic Concoction (${name}, enemy poison count ${poisons})`,
    game: 'poe2',
    xml: `<PathOfBuilding2>
<Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="Pathfinder" bandit="None" mainSocketGroup="1"/>
<Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="2" nodes="50459,1583,49503,57141"><Overrides><VariantOverride nodeId="57141" effectId="58379"/></Overrides></Spec></Tree>
<Skills activeSkillSet="1"><SkillSet id="1"><Skill source="Tree:57141" enabled="true" mainActiveSkill="1" set1="true" set2="true">
<Gem skillId="AcidicConcoctionPlayer" nameSpec="Acidic Concoction" level="20" quality="0" statSetIndex="${part}" statSetIndexCalcs="${part}" enabled="true">
<StatSetIndex grantedEffect="AcidicConcoctionPlayer" index="${part}"/><StatSetCalcsIndex grantedEffect="AcidicConcoctionPlayer" index="${part}"/>
</Gem></Skill></SkillSet></Skills>
<Items activeItemSet="1"><ItemSet id="1"/></Items>
<Config activeConfigSet="1"><ConfigSet id="1"><Input name="multiplierPoisonOnEnemy" number="${poisons}"/></ConfigSet></Config></PathOfBuilding2>`,
  };
}

export const acidicConcoctionBenchmarks: OracleBenchmarkCase[] = [
  acidicConcoction(1, 'Flask'),
  acidicConcoction(2, 'Gas Cloud'),
  acidicConcoction(2, 'Gas Cloud', 3),
  acidicConcoction(3, 'Explosion'),
];
