import { beforeAll, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { prepareTriggerActivation } from '../calcOffence.js';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

it('separates identical Balefire grants by physical ID and rejects a conflicting owner', () => {
  const hands = [1, 2];
  const build = xmlToBuild(`<PathOfBuilding><Build level="90" className="Witch" mainSocketGroup="1"/>
    <Tree><Spec treeVersion="3_30" nodes=""/></Tree>
    <Skills activeSkillSet="1"><SkillSet id="1">${hands.map(id => `
      <Skill enabled="true" source="Item:${id}:Balefire, Opal Sceptre" slot="Weapon ${id}" includeInFullDPS="true">
        <Gem skillId="ScorchingRay" fromItem="true" nameSpec="Scorching Ray" level="20" enabled="true"/>
      </Skill>`).join('')}</SkillSet></Skills>
    <Items activeItemSet="1">${hands.map(id => `<Item id="${id}">
Rarity: UNIQUE
Balefire
Opal Sceptre
Implicits: 1
Grants Level 20 Scorching Ray Skill
    </Item>`).join('')}
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Weapon 2" itemId="2"/></ItemSet>
    </Items><Config/></PathOfBuilding>`);
  const nodes = () => {
    const setup = runCalcSetup(build);
    const graph = prepareTriggerActivation(build, setup, runCalcDefence(build, setup));
    return Object.values(graph.byKey).filter(node => node.grantOwnerKey);
  };
  expect(new Set(nodes().filter(node => node.usable).map(node => node.grantOwnerKey)).size).toBe(2);
  const second = build.skills[1]!;
  second.sourceItemId = build.equipped['Weapon 1'];
  expect(nodes().map(node => node.reason)).toContain('missing_grant');
  second.source = build.skills[0]!.source;
  build.equipped['Weapon 2'] = build.equipped['Weapon 1'];
  const mirrored = nodes();
  expect(mirrored.filter(node => node.usable)).toHaveLength(1);
  expect(mirrored.map(node => node.reason)).toContain('duplicate_grant');
});
