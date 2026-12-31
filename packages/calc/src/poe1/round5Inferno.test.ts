import { beforeAll, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { getGemById } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { resolveOffencePresentation } from '../offencePresentation.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

// PoB 1 55021d3 glove.lua. CombinedDPS uses AverageDamage, while TotalDPS
// and IgniteDPS retain their own clocks.
it.each([
  ['', 103.525, 103.53, 10.32, 2.72],
  ['2', 468.68125, 468.68, 46.72, 12.31],
  ['3', 1163.8875, 1163.89, 116.02, 30.56],
  ['4', 2200.41875, 2200.42, 219.34, 57.78],
] as const)('presents Inferno tier %s as one average hit', (suffix, lua, displayed, hitDps, igniteDps) => {
  const activeDef = getGemById('poe1', 'poe1_enchantmentofinfernoonkill' + suffix)!;
  const build = xmlToBuild(`<PathOfBuilding>
    <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" bandit="None" mainSocketGroup="1"/>
    <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
    <Skills><Skill enabled="true" mainActiveSkill="1"><Gem skillId="EnchantmentOfInfernoOnKill${suffix}"
      nameSpec="${activeDef.name.en}" level="20" enabled="true"/></Skill></Skills>
    <Items><Item id="1">Rarity: RARE
Matrix Attributes
Paua Amulet
Implicits: 0
+400 to all Attributes</Item><Slot name="Amulet" itemId="1"/></Items>
  </PathOfBuilding>`);
  const { offence } = calculateBuild(build);
  const display = resolveOffencePresentation({
    game: 'poe1', activeDef, isAttack: false, externalPreview: false, effCooldown: 10,
    effectiveSkillTypeSet: new Set(activeDef.skillTypes), hitRateForDps: offence.speed,
    defaultDisplaySpeed: offence.speed, defaultShowAverage: false,
  });
  expect(display.showAverage).toBe(true);
  expect(offence).toMatchObject({ averageHit: displayed, hitDps, igniteDps });
  expect(Math.round(lua * 100) / 100).toBe(displayed);
});
