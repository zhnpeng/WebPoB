import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { registerGemsData } from '@webpob/data';
import { buildToPobXml, encodeBuildToPobCode, importBuildFromCode, xmlToBuild } from '../pobCode.js';

beforeAll(() => registerGemsData('poe2', JSON.parse(readFileSync(
  new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8'))));

function skill(id: string, attrs: string, children: string, enabled = true) {
  return `<Skill enabled="${enabled}"><Gem nameSpec="${id.replace(/Player$/, '')}" skillId="${id}" ${attrs}>${children}</Gem></Skill>`;
}
function build(groups: string) {
  return xmlToBuild(`<PathOfBuilding2><Build targetVersion="0_1" mainSocketGroup="1"/><Skills>${groups}</Skills></PathOfBuilding2>`);
}
const selections = (id: string, main: number, calcs: number) =>
  `<StatSetIndex grantedEffect="${id}" index="${main}"/><StatSetCalcsIndex grantedEffect="${id}" index="${calcs}"/>`;

it.each(['RollingSlamPlayer', 'BitterDeadPlayer', 'ElementalSunderingPlayer', 'FrostflameNovaPlayer',
  'VolatileDeadPlayer', 'FungalTerrainPlayer', 'SandblastPlayer'])('%s exports desktop effect selections through share codes', id => {
  const input = build(skill(id, '', selections(id, 2, 2)));
  const saved = importBuildFromCode(encodeBuildToPobCode(input));
  expect(saved.build.skills[0]!.gems[0]).toMatchObject({ skillIdAttr: id, statSetIndex: 2, statSetIndexCalcs: 2 });
  expect(buildToPobXml(saved.build)).toContain(selections(id, 2, 2));
});

it.each([true, false])('edits only the selected effect across both tabs and disabled groups, reversed = %s', reverse => {
  const children = [selections('RollingSlamPlayer', 2, 1), selections('SecondGrant', 1, 2)];
  if (reverse) children.reverse();
  const input = build(skill('RollingSlamPlayer', 'statSetIndex="1" statSetIndexCalcs="2"', children.join('')) +
    skill('RollingSlamPlayer', '', selections('RollingSlamPlayer', 2, 1), false));
  const active = input.skills[0]!.gems[0]!;
  expect(active).toMatchObject({ statSetIndex: 2, statSetIndexCalcs: 1 });
  active.statSetIndex = 1;
  active.statSetIndexCalcs = 2;
  const result = importBuildFromCode(encodeBuildToPobCode(input)).build;
  expect(result.skills[0]!.gems[0]).toMatchObject({
    statSetByEffect: { RollingSlamPlayer: 1, SecondGrant: 1 },
    statSetCalcsByEffect: { RollingSlamPlayer: 2, SecondGrant: 2 },
  });
  expect(active.statSetByEffect!.RollingSlamPlayer).toBe(2);
  expect(result.skills[1]).toMatchObject({ enabled: false, gems: [{ statSetIndex: 2, statSetIndexCalcs: 1 }] });
});

it('ignores unrelated and invalid selections, and accepts an unambiguous child without skillId', () => {
  const other = selections('Other', 2, 2);
  const group = skill('RollingSlamPlayer', 'statSetIndex="1"', other + selections('RollingSlamPlayer', 0, -1));
  expect(build(group).skills[0]!.gems[0]).toMatchObject({ statSetIndex: 1, statSetByEffect: { Other: 2 } });
  const noId = skill('RollingSlamPlayer', '', selections('RollingSlamPlayer', 2, 1))
    .replace('skillId="RollingSlamPlayer"', '').replace('nameSpec="RollingSlam"', 'nameSpec="Rolling Slam"');
  expect(build(noId).skills[0]!.gems[0]!.statSetIndex).toBe(2);
  expect(build(noId.replace('</Gem>', other + '</Gem>')).skills[0]!.gems[0]!.statSetIndex).toBeUndefined();
  expect(buildToPobXml(build(noId))).toContain(selections('RollingSlamPlayer', 2, 1));
});

it('keeps legacy scalars and map-only selections independent', () => {
  const source = build(skill('RollingSlamPlayer', 'statSetIndex="2" statSetIndexCalcs="1"', selections('Other', 1, 2)));
  const gem = source.skills[0]!.gems[0]!;
  expect(gem).toMatchObject({ statSetIndex: 2, statSetIndexCalcs: 1 });
  delete gem.statSetIndex;
  delete gem.statSetIndexCalcs;
  gem.statSetByEffect!.RollingSlamPlayer = 1;
  gem.statSetCalcsByEffect!.RollingSlamPlayer = 2;
  const copy = importBuildFromCode(encodeBuildToPobCode(source)).build.skills[0]!.gems[0]!;
  expect(copy.statSetByEffect).toEqual({ Other: 1, RollingSlamPlayer: 1 });
  expect(copy.statSetCalcsByEffect).toEqual({ Other: 2, RollingSlamPlayer: 2 });
  expect(buildToPobXml(build(skill('RollingSlamPlayer', '', '')))).toMatch(/<Gem [^>]+\/>/);
});
