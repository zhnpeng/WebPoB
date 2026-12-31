import { readFileSync } from 'node:fs';
import { getGemById, registerGemsData } from '@webpob/data';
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

it('preserves empty imported maps and the selected effect when adding a support to a sparse XML group', () => {
  registerGemsData('poe2', JSON.parse(readFileSync(
    new URL('../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8')));
  const build = xmlToBuild(`<PathOfBuilding2><Build level="90"/><Tree><Spec treeVersion="1_0"/></Tree>
    <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1">
    <Gem gemId="poe2_spark" nameSpec="Spark" level="20" enabled="true"/>
    <Gem gemId="poe2_darkeffigy" nameSpec="Dark Effigy" level="20" enabled="true"
      enableGlobal1="false" enableGlobal2="true" enableGlobal5="false"/>
    </Skill></SkillSet></Skills><Items/><Config/></PathOfBuilding2>`);
  const group = build.skills[0]!;
  expect(group.gems[0]!.enableGlobalSlots).toEqual({});
  group.gems.splice(1, 0, { instanceId: 'new', gemId: 'poe2_decayinghexsupport', level: 1, quality: 0, enabled: true });
  group.gems[2]!.enableGlobal1 = true;
  group.mainActiveSkillIndex = 3;
  const effect = (g: typeof group) => g.gems.flatMap(gem =>
    getGemById('poe2', gem.gemId)!.grants!.filter(grant => !grant.support &&
      (!grant.global || (gem.enableGlobalSlots?.[grant.slot] ?? (gem.enableGlobalSlots === undefined || grant.slot === 1))))
      .map(grant => grant.effectId))[g.mainActiveSkillIndex! - 1];
  expect(effect(group)).toBe('DarkEffigyProjectilePlayer');
  const xml = buildToPobXml(build);
  expect(xml.match(/enableGlobal\d+="\w+"/g)).toEqual([
    'enableGlobal2="true"', 'enableGlobal1="false"', 'enableGlobal2="true"', 'enableGlobal5="false"',
  ]);
  const restored = xmlToBuild(xml).skills[0]!;
  expect(restored.gems.map(gem => gem.enableGlobalSlots)).toEqual([{}, { 2: true }, { 1: false, 2: true, 5: false }]);
  expect(effect(restored)).toBe(effect(group));
});
