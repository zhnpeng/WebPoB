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
  // Historical PoB2 v0.25.0 (9a094f8085), 0_5 tree and second stat set.
  // These naked cases lock the real stat-set base. They do not exercise damage
  // from a previously applied poison, which this upstream does not calculate.
  {
    "id": "poe2_v05_acidic_concoction_acidic_burst_l20",
    "title": "PoE 2 0.5 Pathfinder Acidic Concoction — Level 20 Acidic Burst (PoB2 v0.25.0)",
    "game": "poe2",
    "xml": "<PathOfBuilding2>\n<Build level=\"90\" targetVersion=\"0_1\" className=\"Ranger\" ascendClassName=\"Pathfinder\" bandit=\"None\" mainSocketGroup=\"1\"/>\n<Tree activeSpec=\"1\"><Spec treeVersion=\"0_5\" classId=\"2\" classInternalId=\"2\" ascendClassId=\"2\" nodes=\"50459,1583,49503,57141,58379\"/></Tree>\n<Skills activeSkillSet=\"1\"><SkillSet id=\"1\"><Skill source=\"Tree:58379\" enabled=\"true\" mainActiveSkill=\"1\" set1=\"true\" set2=\"true\">\n<Gem skillId=\"AcidicConcoctionPlayer\" nameSpec=\"Acidic Concoction\" level=\"20\" quality=\"0\" statSetIndex=\"2\" statSetIndexCalcs=\"2\" enabled=\"true\">\n<StatSetIndex grantedEffect=\"AcidicConcoctionPlayer\" index=\"2\"/><StatSetCalcsIndex grantedEffect=\"AcidicConcoctionPlayer\" index=\"2\"/>\n</Gem></Skill></SkillSet></Skills>\n<Items activeItemSet=\"1\"><ItemSet id=\"1\"/></Items>\n<Config activeConfigSet=\"1\"><ConfigSet id=\"1\"><Input name=\"multiplierPoisonOnEnemy\" number=\"1\"/></ConfigSet></Config></PathOfBuilding2>"
  },
  {
    "id": "poe2_v05_acidic_concoction_flask_l20",
    "title": "PoE 2 0.5 Pathfinder Acidic Concoction — Level 20 Flask (PoB2 v0.25.0)",
    "game": "poe2",
    "xml": "<PathOfBuilding2>\n<Build level=\"90\" targetVersion=\"0_1\" className=\"Ranger\" ascendClassName=\"Pathfinder\" bandit=\"None\" mainSocketGroup=\"1\"/>\n<Tree activeSpec=\"1\"><Spec treeVersion=\"0_5\" classId=\"2\" classInternalId=\"2\" ascendClassId=\"2\" nodes=\"50459,1583,49503,57141,58379\"/></Tree>\n<Skills activeSkillSet=\"1\"><SkillSet id=\"1\"><Skill source=\"Tree:58379\" enabled=\"true\" mainActiveSkill=\"1\" set1=\"true\" set2=\"true\">\n<Gem skillId=\"AcidicConcoctionPlayer\" nameSpec=\"Acidic Concoction\" level=\"20\" quality=\"0\" statSetIndex=\"1\" statSetIndexCalcs=\"1\" enabled=\"true\">\n<StatSetIndex grantedEffect=\"AcidicConcoctionPlayer\" index=\"1\"/><StatSetCalcsIndex grantedEffect=\"AcidicConcoctionPlayer\" index=\"1\"/>\n</Gem></Skill></SkillSet></Skills>\n<Items activeItemSet=\"1\"><ItemSet id=\"1\"/></Items>\n<Config activeConfigSet=\"1\"><ConfigSet id=\"1\"><Input name=\"multiplierPoisonOnEnemy\" number=\"1\"/></ConfigSet></Config></PathOfBuilding2>"
  },
];
