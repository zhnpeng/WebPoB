import { beforeAll, expect, it, vi } from 'vitest';
import { getGemById } from '@webpob/data';
import { xmlToBuild } from '@webpob/codec';
import * as dots from '../ailmentAndDotEngine.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { resolveOffencePresentation } from '../offencePresentation.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

it('samples one Toxic Pustules attack without borrowing the spell cooldown', () => {
  const activeDef = getGemById('poe2', 'poe2_triggeredtoxicpustuleonpoison')!;
  const build = xmlToBuild(`<PathOfBuilding2>
    <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
    <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0"
      nodes="54447,9654,14354,17386,34570,46213,48343,49123,49308,55625"/></Tree>
    <Skills><Skill enabled="true" mainActiveSkill="1"><Gem skillId="TriggeredToxicPustuleOnPoisonPlayer"
      nameSpec="Toxic Pustules" level="20" enabled="true"/></Skill></Skills>
    <Items><Item id="1">Rarity: NORMAL
Gothic Sword
Implicits: 0</Item><Item id="2">Rarity: RARE
Matrix Attributes
Azure Amulet
Implicits: 0
+400 to all Attributes</Item>
    <Slot name="Weapon 1" itemId="1"/><Slot name="Amulet" itemId="2"/></Items>
  </PathOfBuilding2>`);
  const capture = vi.spyOn(dots, 'computeAuthenticAilmentAndSkillDots');
  try {
    const { offence } = calculateBuild(build);
    expect(offence).toMatchObject({ hitDps: 0, speed: 0, averageHit: 12.71 });
    const [input] = capture.mock.calls.at(-1)!;
    const preview = resolveOffencePresentation({
      game: 'poe2', activeDef, isAttack: true, externalPreview: true, effCooldown: 1.023,
      effectiveSkillTypeSet: new Set(activeDef.skillTypes), hitRateForDps: 0,
      defaultDisplaySpeed: 0, defaultShowAverage: false,
    });
    const { poison } = dots.computeAuthenticAilmentAndSkillDots({ ...input,
      speed: preview.ailmentRate, singleApplicationPreview: preview.ailmentSinglePreview });
    expect(poison.effectiveStacks).toBe(1);
    expect(poison.totalDps).toBe(10.16);
    expect(Math.abs(poison.totalDps / 10.185 - 1)).toBeLessThan(0.003);
  } finally {
    capture.mockRestore();
  }
});

it('caps roll potential before crit weighting and keeps fractional hit chance and multi-hit stacks', () => {
  const skillDb = new ModDB();
  for (const name of ['PoisonChance', 'BleedChance', 'IgniteChance']) {
    skillDb.addMod({ name, type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: 'Test' });
  }
  const roll = { min: 10, max: 90, average: 50 };
  const input = {
    game: 'poe2' as const, skillDb, enemyDb: new ModDB(), baseDamageByType: { Physical: 50, Fire: 50 },
    hitDamageRangeByType: { Physical: roll, Fire: roll }, isAttack: true, critChancePct: 20, speed: 5,
  };
  const sustained = dots.computeAuthenticAilmentAndSkillDots(input);
  const one = dots.computeAuthenticAilmentAndSkillDots({ ...input, speed: 0 });
  const preview = dots.computeAuthenticAilmentAndSkillDots({ ...input, singleApplicationPreview: true, hitsPerUse: 8 });
  for (const key of ['poison', 'bleed', 'ignite'] as const) {
    expect(one[key].totalDps).toBeGreaterThan(0);
    expect(preview[key].totalDps).toBe(one[key].totalDps);
    expect(sustained[key].totalDps).toBeGreaterThan(one[key].totalDps);
  }
  const multi = dots.computeAuthenticAilmentAndSkillDots({ ...input, singleApplicationPreview: true,
    hitsPerUse: 3, hitChancePct: 50, skillData: { maxPoisonStacks: 2 } });
  expect(multi.poison.effectiveStacks).toBe(1.5);
  const gas = dots.computeAuthenticAilmentAndSkillDots({ ...input, skillData: { gasCloudPoison: true } });
  expect(gas.poison.totalDps).toBe(one.poison.totalDps);
});
