import { expect, it } from 'vitest';
import { buildToPobXml, xmlToBuild } from './pobCode.js';

it.each(['PathOfBuilding', 'PathOfBuilding2'])('round trips sparse global switches in %s', root => {
  const build = xmlToBuild(`<${root}><Build level="90"/><Tree><Spec nodes=""/></Tree>
    <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true">
    <Gem nameSpec="${root === 'PathOfBuilding' ? 'Arc' : 'Spark'}" level="20" quality="0" enabled="true" enableGlobal3="false" enableGlobal5="true"/>
    </Skill></SkillSet></Skills><Items/><Config/></${root}>`);
  const gem = build.skills[0]!.gems[0]!;
  expect(gem.enableGlobalSlots).toEqual({ 3: false, 5: true });
  expect([gem.enableGlobal1, gem.enableGlobal2]).toEqual([true, false]);
  const xml = buildToPobXml(build);
  expect(xml.match(/enableGlobal\d+="\w+"/g)).toEqual(['enableGlobal3="false"', 'enableGlobal5="true"']);
  gem.enableGlobalSlots = { 1: false, 2: true, 4: false };
  const explicit = buildToPobXml(build);
  expect(explicit.match(/enableGlobal\d+=/g)).toHaveLength(3);
  expect(xmlToBuild(explicit).skills[0]!.gems[0]).toMatchObject({
    enableGlobal1: false, enableGlobal2: true, enableGlobalSlots: { 1: false, 2: true, 4: false },
  });
});

it('keeps omitted defaults sparse when editing legacy switches beside higher slots', () => {
  const build = xmlToBuild(`<PathOfBuilding2><Build level="90"/><Tree><Spec nodes=""/></Tree>
    <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true">
    <Gem nameSpec="Spark" level="20" quality="0" enabled="true" enableGlobal4="false" enableGlobal10="true"/>
    </Skill></SkillSet></Skills><Items/><Config/></PathOfBuilding2>`);
  const gem = build.skills[0]!.gems[0]!;
  gem.enableGlobal2 = true;
  const xml = buildToPobXml(build);
  expect(xml.match(/enableGlobal\d+="\w+"/g)).toEqual([
    'enableGlobal2="true"', 'enableGlobal4="false"', 'enableGlobal10="true"',
  ]);
  expect(xmlToBuild(xml).skills[0]!.gems[0]!.enableGlobalSlots).toEqual({ 2: true, 4: false, 10: true });
});
