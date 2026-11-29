import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  registerPassiveMods,
  registerStatMatcher,
  type CompactStatMatcherPayload,
  type PassiveStructuredModsPayload,
} from '@webpob/data';
import { interpolatePobRanges } from '@webpob/i18n';
import {
  getStructuredPassiveMods,
  matchCompiledStatLine,
  parseModLine,
} from './index.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(currentDir, '../../../apps/web/public/data');

describe('Compiled CSD + WeGame CN Stat Matcher & Passive Mods', () => {
  beforeAll(() => {
    for (const game of ['poe1', 'poe2'] as const) {
      const matcher = JSON.parse(
        fs.readFileSync(path.join(dataDir, `${game}-stat-matcher.json`), 'utf8'),
      ) as CompactStatMatcherPayload;
      registerStatMatcher(matcher);
      const pm = JSON.parse(
        fs.readFileSync(path.join(dataDir, `${game}-passive-mods.json`), 'utf8'),
      ) as PassiveStructuredModsPayload;
      registerPassiveMods(pm);
    }
  });

  it('interpolates PoB XML {range:r} item ranges accurately', () => {
    expect(interpolatePobRanges('{range:0.5}+(27-37)% to Chaos Resistance')).toBe(
      '{range:0.5}+32% to Chaos Resistance',
    );
    expect(interpolatePobRanges('{range:1}(10-20)% increased Spell Damage')).toBe(
      '{range:1}20% increased Spell Damage',
    );
    expect(interpolatePobRanges('{range:0}+(10-20)% to all Elemental Resistances')).toBe(
      '{range:0}+10% to all Elemental Resistances',
    );
    const mods = parseModLine('{range:0.5}+(27-37)% to Chaos Resistance', 'Item', { game: 'poe1' });
    expect(mods).toHaveLength(1);
    expect(mods[0]?.name).toBe('ChaosResist');
    expect(mods[0]?.value).toBe(32);
  });

  it('matches PoE 2 0.5 EN, zh-CN, and zh-TW CSD stats with negate & scope isolation', () => {
    const negMaxRes = parseModLine('-1% 元素抗性上限', 'Item', { game: 'poe2' });
    expect(negMaxRes.map((m) => [m.name, m.value])).toEqual([
      ['FireResistMax', -1],
      ['ColdResistMax', -1],
      ['LightningResistMax', -1],
    ]);

    const lessLife = parseModLine('生命上限总降 45%', 'Item', { game: 'poe2' });
    expect(lessLife).toHaveLength(1);
    expect(lessLife[0]?.name).toBe('Life');
    expect(lessLife[0]?.type).toBe('MORE');
    expect(lessLife[0]?.value).toBe(-45);

    const extraWard = parseModLine('获得相当于生命上限 45% 的额外符文结界上限', 'Item', { game: 'poe2' });
    expect(extraWard).toHaveLength(1);
    expect(extraWard[0]?.name).toBe('LifeAsExtraWard');
    expect(extraWard[0]?.value).toBe(45);

    const skillSpeed = parseModLine('3% increased Skill Speed', 'Tree', { game: 'poe2' });
    expect(skillSpeed.filter((m) => m.name === 'Speed' && m.type === 'INC' && m.value === 3).length).toBeGreaterThanOrEqual(2);
    const csdSkillSpeed = matchCompiledStatLine('3% increased Skill Speed', 'poe2', 'global', 'Tree');
    expect(csdSkillSpeed.length).toBeGreaterThanOrEqual(2);
    expect(csdSkillSpeed.every((m) => m.name === 'Speed' && m.type === 'INC' && m.value === 3)).toBe(true);

    const critBonus = parseModLine('33% increased Critical Spell Damage Bonus', 'Item', { game: 'poe2' });
    expect(critBonus).toHaveLength(1);
    expect(critBonus[0]?.name).toBe('CritDamageBonusInc');
    expect(critBonus[0]?.value).toBe(33);

    const deflectEn = parseModLine('Gain Deflection Rating equal to 4% of Evasion Rating', 'Tree', { game: 'poe2' });
    const deflectZh = parseModLine('获得相当于闪避值 26% 的偏转值', 'Item', { game: 'poe2' });
    expect(deflectEn[0]?.name).toBe('DeflectionPerEvasionPct');
    expect(deflectEn[0]?.value).toBe(4);
    expect(deflectZh[0]?.name).toBe('DeflectionPerEvasionPct');
    expect(deflectZh[0]?.value).toBe(26);

    // Traditional Chinese CSD direct match with negate
    const twReducedLife = parseModLine('減少10%最大生命', 'Tree', { game: 'poe2' });
    expect(twReducedLife).toHaveLength(1);
    expect(twReducedLife[0]?.name).toBe('Life');
    expect(twReducedLife[0]?.type).toBe('INC');
    expect(twReducedLife[0]?.value).toBe(-10);
  });

  it('isolates local armour/weapon modifiers from global modifiers cleanly', () => {
    const localArmour = matchCompiledStatLine('护甲提高 527%', 'poe2', 'armour', 'Body');
    expect(localArmour).toHaveLength(1);
    expect(localArmour[0]?.name).toBe('LocalArmourInc');
    expect(localArmour[0]?.value).toBe(527);

    const globalArmour = matchCompiledStatLine('护甲提高 20%', 'poe2', 'global', 'Ring');
    expect(globalArmour).toHaveLength(1);
    expect(globalArmour[0]?.name).toBe('Armour');
    expect(globalArmour[0]?.value).toBe(20);

    const localWeaponPhys = matchCompiledStatLine('该装备的物理伤害提高 145%', 'poe1', 'weapon', 'Weapon');
    expect(localWeaponPhys).toHaveLength(1);
    expect(localWeaponPhys[0]?.name).toBe('LocalWeaponPhysInc');
    expect(localWeaponPhys[0]?.value).toBe(145);
  });

  it('provides zero-regex structured PassiveSkills.datc64 mods for PoE 1 and PoE 2', () => {
    // PoE 1 notable 30439 (Lava Lash) or any registered node
    const poe1Pm = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'poe1-passive-mods.json'), 'utf8'),
    ) as PassiveStructuredModsPayload;
    const poe2Pm = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'poe2-passive-mods.json'), 'utf8'),
    ) as PassiveStructuredModsPayload;

    expect(Object.keys(poe1Pm.nodes).length).toBeGreaterThan(1000);
    expect(Object.keys(poe2Pm.nodes).length).toBeGreaterThan(1500);

    const samplePoe1Id = Number(Object.keys(poe1Pm.nodes)[0]);
    const samplePoe2Id = Number(Object.keys(poe2Pm.nodes)[0]);
    expect(getStructuredPassiveMods('poe1', samplePoe1Id, 'Tree')?.mods.length).toBeGreaterThan(0);
    expect(getStructuredPassiveMods('poe2', samplePoe2Id, 'Tree')?.mods.length).toBeGreaterThan(0);
  });
});
