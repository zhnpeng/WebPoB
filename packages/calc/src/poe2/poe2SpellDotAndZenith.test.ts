import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build } from '@webpob/core';
import {
  createEmptyBuild, getGemById, hydrateCompactTree, registerGemsData, registerTreeData,
  type CompactGemsPayload, type CompactTreePayload,
} from '@webpob/data';
import { runCalcDefence } from '../calcDefence.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { parseModLine } from '../modParser.js';
import { parseConditionalSuffix } from '../modTagEval.js';

const json = <T>(name: string): T => JSON.parse(fs.readFileSync(
  new URL(`../../../../apps/web/public/data/${name}`, import.meta.url), 'utf8')) as T;

beforeAll(() => {
  registerTreeData(hydrateCompactTree(json<CompactTreePayload>('poe2-tree-1_0.json')));
  registerGemsData('poe2', json<CompactGemsPayload>('poe2-gems.json'));
});

function buildFor(gemId: string, skillPart = 1, fullMana?: boolean): Build {
  const build = createEmptyBuild('poe2');
  build.id = 'spell-dot-zenith-regression';
  build.tree = { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [],
    weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} };
  build.items = {};
  build.equipped = {};
  build.skills = [{ id: 'main', label: 'Spell regression', enabled: true, skillPart,
    gems: [{ instanceId: 'active', gemId, level: 20, quality: 0, enabled: true, skillPart }] }];
  build.mainSkillGroupId = 'main';
  build.config = { ...build.config, enemyIsBoss: 'None', enemyLevel: 1,
    enemyArmour: 0, enemyEvasion: 0, enemyFireResist: 0, enemyColdResist: 0,
    enemyLightningResist: 0, enemyChaosResist: 0, enemyShocked: false, shockValue: 0,
    witheredStacks: 0, usePowerCharges: false, useFrenzyCharges: false, useEnduranceCharges: false,
    powerCharges: 0, frenzyCharges: 0, enduranceCharges: 0, rage: 0, customMods: '',
    rawInputs: fullMana === undefined ? {} : { conditionFullMana: fullMana } };
  return build;
}

function expectRatio(actual: number, baseline: number, ratio: number) {
  expect(baseline).toBeGreaterThan(0);
  expect(Math.abs(actual / baseline - ratio)).toBeLessThanOrEqual(ratio * 0.001);
}

function dpsFor(build: Build, metric: 'hitDps' | 'spellDotDps') {
  const offence = calculateBuild(build).offence;
  if (metric === 'spellDotDps') {
    // Soulrend retains a hit component; isolate intrinsic DoT from total DPS.
    // No ailments, impale, culling or other damage sources exist in these builds.
    expect(offence.igniteDps + offence.bleedDps + offence.poisonDps + (offence.impaleDps ?? 0)).toBe(0);
    return offence.totalDps - offence.hitDps;
  }
  return offence.hitDps;
}

const spellCases = [
  { name: 'Essence Drain DoT', id: 'poe2_essencedrain', part: 2, metric: 'spellDotDps' },
  { name: 'Essence Drain hit', id: 'poe2_essencedrain', part: 1, metric: 'hitDps' },
  { name: 'Contagion', id: 'poe2_contagion', part: 1, metric: 'spellDotDps' },
  { name: 'Profane Ritual', id: 'poe2_profaneritual', part: 1, metric: 'spellDotDps' },
  { name: 'Soulrend DoT', id: 'poe2_soulrend', part: 2, metric: 'spellDotDps' },
  { name: 'Tornado', id: 'poe2_tornado', part: 1, metric: 'spellDotDps' },
  { name: 'Dark Effigy', id: 'poe2_darkeffigy', part: 1, metric: 'hitDps' },
] as const;

describe('PoE 2 real Spell damage and Zenith mechanism regressions', () => {
  it('defaults Dark Effigy to the projectile while preserving explicit placement and zero count', () => {
    const build = buildFor('poe2_darkeffigy');
    const group = build.skills[0]!;
    group.includeInFullDps = true;
    const gem = group.gems[0]!;
    const implicit = calculateBuild(build).offence;
    expect(implicit.hitDps).toBeGreaterThan(0);
    expect(implicit.activeTotemLimit).toBe(1);
    gem.count = 0;
    expect(calculateBuild(build).offence.fullDps).toBe(0);
    gem.count = 1;
    gem.enableGlobal2 = true;
    group.mainActiveSkillIndex = 1;
    expect(calculateBuild(build).offence.hitDps).toBe(0);
    group.mainActiveSkillIndex = 2;
    expect(calculateBuild(build).offence.hitDps).toBe(implicit.hitDps);
  });

  it.each(spellCases)('$name retains its Spell tag and doubles DPS with 100% increased Spell Damage', ({ id, part, metric }) => {
    const def = getGemById('poe2', id)!;
    expect(def.tags).toContain('spell');
    expect(def.modFlags & ModFlag.Spell).not.toBe(0);
    const build = buildFor(id, part);
    expect(runCalcSetup(build).db.sum('INC', 'Damage', ModFlag.Spell)).toBe(0);
    const baseline = dpsFor(build, metric);
    build.config.customMods = '100% increased Spell Damage';
    expectRatio(dpsFor(build, metric), baseline, 2);
  });

  describe.each([
    { name: 'Zenith I', id: 'poe2_zenithsupport' },
    { name: 'Zenith II', id: 'poe2_zenithsupporttwo' },
  ])('$name', support => {
    describe.each([
      { name: 'Essence Drain DoT', id: 'poe2_essencedrain', part: 2 },
      { name: 'Contagion', id: 'poe2_contagion', part: 1 },
    ])('$name', skill => {
      it.each([undefined, false, true])('requires explicit FullMana (conditionFullMana=%s)', fullMana => {
        const build = buildFor(skill.id, skill.part, fullMana);
        const baseline = dpsFor(build, 'spellDotDps');
        build.skills[0]!.gems.push({ instanceId: 'zenith', gemId: support.id,
          level: 1, quality: 0, enabled: true });
        expectRatio(dpsFor(build, 'spellDotDps'), baseline, fullMana ? 1.3 : 1);
      });
    });
  });

  it.each([undefined, false, true])('keeps FullMana and conditional Energy Shield consistent before and after defence (%s)', fullMana => {
    const conditionalMod = '20% increased Energy Shield while on Full Mana';
    // The generic parser does not compose FullMana with ES yet; construct the
    // synthetic mod from the existing suffix parser and unconditional ES rule.
    const { baseLine, tags } = parseConditionalSuffix(conditionalMod);
    const mods = parseModLine(baseLine, 'Regression', { game: 'poe2' })
      .map(mod => ({ ...mod, tags }));
    expect(mods).toEqual([
      expect.objectContaining({ name: 'EnergyShield', type: 'INC', value: 20,
        tags: [{ type: 'Condition', var: 'FullMana' }] }),
    ]);
    const build = buildFor('poe2_contagion', 1, fullMana);
    build.config.customMods = '+1000 to maximum Energy Shield';
    const baseline = calculateBuild(build).defence.energyShield;
    build.config.customMods += '\n20% increased Energy Shield';
    const unconditional = calculateBuild(build).defence.energyShield;
    expect(unconditional).toBeGreaterThan(baseline);
    build.config.customMods = '+1000 to maximum Energy Shield';
    const setup = runCalcSetup(build);
    const baseInc = setup.db.sum('INC', 'EnergyShield');
    setup.db.addMods(mods);
    expect(setup.db.getEvalContext().conditions.FullMana).toBe(Boolean(fullMana));
    expect(setup.db.sum('INC', 'EnergyShield')).toBe(baseInc + (fullMana ? 20 : 0));
    const defence = runCalcDefence(build, setup);
    expect(setup.db.getEvalContext().conditions.FullMana).toBe(Boolean(fullMana));
    expect(defence.defence.manaUnreserved).toBe(defence.mana);
    expect(defence.energyShield).toBe(fullMana ? unconditional : baseline);
  });
});
