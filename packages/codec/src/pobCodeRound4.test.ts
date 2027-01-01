import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { registerGemsData } from '@webpob/data';
import { buildToPobXml, encodeBuildToPobCode, importBuildFromCode, xmlToBuild } from './pobCode.js';

beforeAll(() => registerGemsData('poe1', JSON.parse(readFileSync(
  new URL('../../../apps/web/public/data/poe1-gems.json', import.meta.url), 'utf8'))));

const corpus: Array<{ caseId: string; xml: string }> = JSON.parse(readFileSync(
  new URL('../../../fixtures/oracle/localized/poe1/3_30.json', import.meta.url), 'utf8'));
const spiders = corpus.find(row => row.caseId === 'poe1_loc_spider_squire_set')!.xml;

it('keeps the desktop weapon flag local to each item set including after a switch back', () => {
  const xml = spiders.replace('<ItemSet id="1">', '<ItemSet id="1" useSecondWeaponSet="true">')
    .replace('</Items>', '<ItemSet id="2" useSecondWeaponSet="false"/></Items>');
  const build = xmlToBuild(xml);
  expect(build.activeWeaponSet).toBe(2);
  const swapped = importBuildFromCode(encodeBuildToPobCode(build));
  expect(swapped.xml).toMatch(/<Items [^>]*useSecondWeaponSet="true"/);
  expect(swapped.xml).toMatch(/<ItemSet id="1"[^>]*useSecondWeaponSet="true"/);
  expect(swapped.build.itemSets!.map(set => set.weaponSet)).toEqual([2, 1]);
  swapped.build.activeWeaponSet = 1;
  swapped.build.itemSets![1]!.weaponSet = 2;
  const restored = buildToPobXml(swapped.build);
  expect(restored.match(/useSecondWeaponSet="true"/g)).toHaveLength(1);
  expect(restored).toMatch(/<ItemSet id="2"[^>]*useSecondWeaponSet="true"/);
  expect(xmlToBuild(restored).activeWeaponSet).toBe(1);
  expect(xmlToBuild(spiders.replace('<Items ', '<Items useSecondWeaponSet="true" ')).activeWeaponSet).toBe(2);
});

it('preserves the spider grant, minion action and count without a local gemId', () => {
  const source = xmlToBuild(spiders);
  const { xml, build } = importBuildFromCode(encodeBuildToPobCode(source));
  for (const text of [buildToPobXml(source), xml, buildToPobXml(build)]) {
    const grant = text.match(/<Gem [^>]*skillId="RaiseSpiders"[^>]*>/)![0];
    expect(grant).not.toContain('gemId=');
    expect(grant).toContain('fromItem="true"');
    expect(grant).toContain('count="20"');
    expect(grant).toContain('skillMinion="SpiderMinion"');
    expect(grant).toContain('skillMinionSkill="1"');
    expect(text).not.toContain('gemId="poe1_');
  }
  delete source.skills[1]!.gems[0]!.skillIdAttr;
  expect(buildToPobXml(source)).toContain('skillId="RaiseSpiders"');
  expect(build.skills[1]!.source).toBe(source.skills[1]!.source);
  expect(build.skills[1]!.gems[0]).toMatchObject({ gemId: 'poe1_raisespiders', fromItem: true });
});

it('preserves real socketed game and variant IDs without mistaking catalogue aliases for metadata', () => {
  const id = 'Metadata/Items/Gems/SkillGemSpark';
  const xml = corpus.find(row => row.caseId === 'poe1_loc_weapon_trigger_rotation')!.xml
    .replace('skillId="Spark"', 'skillId="Spark" variantId="Spark"');
  const { build, xml: saved } = importBuildFromCode(encodeBuildToPobCode(xmlToBuild(xml)));
  expect(build.skills[0]!.gems[0]).toMatchObject({ upstreamGemId: id, variantId: 'Spark', skillIdAttr: 'Spark' });
  expect(saved).toContain('gemId="' + id + '"');
  expect(xmlToBuild(xml.replace(id, 'poe1_spark')).skills[0]!.gems[0]!.upstreamGemId).toBeUndefined();
});
