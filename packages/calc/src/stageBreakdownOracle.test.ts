import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { getGemById } from '@webpob/data';
import { createActorModBuses } from './actorBusRuntime.js';
import { resolveActiveSkill } from './activeSkillResolver.js';
import { calculateBuild, runCalcSetup } from './index.js';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';

interface StageSnapshot {
  id: string;
  stageBreakdown: {
    speed: { base?: number; inc: number; more: number; actionSpeed: number; skillAsm: number; total: number };
    crit: { base?: number; inc: number; sheet: number; effective: number; multi: number };
    hit: { accuracy?: number; hitChance: number };
    appliedSupports: string[];
  };
}

const fixture = JSON.parse(readFileSync(new URL('../../../fixtures/oracle/stage-snapshots.json', import.meta.url), 'utf8')) as {
  snapshots: StageSnapshot[];
};

function compare(actual: number | undefined, expected: number, label: string) {
  expect(actual, label).toBeTypeOf('number');
  expect(Math.abs(actual! - expected), label).toBeLessThanOrEqual(Math.abs(expected) * .01);
}

describe('LuaJIT calculation stages', () => {
  beforeAll(registerOracleData);

  it.each(fixture.snapshots)('$id', ({ id, stageBreakdown: oracle }) => {
    const snap = snapshots.find(s => s.id === id)!;
    const build = xmlToBuild(snap.xml);
    const out = calculateBuild(build);
    const summary = out.offence.offenceSummary!;
    const speed = out.breakdowns.find(row => row.label === 'Attack Speed' || row.label === 'Cast Speed')!;
    const actionSpeed = speed.sources.find(source => source.source === 'Action Speed Total');
    const asm = speed.sources.find(source => source.source.startsWith('Skill Base Attack Speed:'));
    const speedMore = speed.sources.filter(source => source.type === 'MORE' && typeof source.value === 'number' &&
      !['Action Speed Total', 'Crossbow Reload Cycle', 'Speed Multiplier Rounding', 'Alternating Weapon Speed'].includes(source.source))
      .reduce((product, source) => product * (1 + (source.value as number) / 100), 1);

    if (oracle.speed.base !== undefined) compare(speed.base, oracle.speed.base, 'base speed');
    compare(speed.incPct, oracle.speed.inc, 'increased speed');
    compare(speedMore, oracle.speed.more, 'more speed');
    compare(1 + Number(actionSpeed?.value ?? 0) / 100, oracle.speed.actionSpeed, 'action speed');
    compare(asm ? Number(String(asm.value).match(/^×([\d.]+)%/)?.[1]) / 100 : 1, oracle.speed.skillAsm, 'skill attack speed multiplier');
    compare(speed.total, oracle.speed.total, 'final speed');
    if (oracle.crit.base !== undefined) compare(summary.baseCritChance, oracle.crit.base, 'base crit');
    compare(summary.incCritChancePct, oracle.crit.inc, 'increased crit');
    compare(summary.preEffectiveCritChance, oracle.crit.sheet, 'sheet crit');
    compare(summary.effectiveCritChance, oracle.crit.effective, 'effective crit');
    compare(out.offence.critMultiplier, oracle.crit.multi, 'crit multiplier');
    if (out.offence.skillType === 'Attack') compare(summary.accuracyRating, oracle.hit.accuracy!, 'accuracy');
    compare(out.offence.hitChance, oracle.hit.hitChance, 'hit chance');

    const setup = runCalcSetup(build);
    const resolved = resolveActiveSkill({
      build,
      mainGroup: build.skills.find(group => group.id === build.mainSkillGroupId)!,
      baseBuses: createActorModBuses({ playerDb: setup.db, minionDb: setup.auraMinionDb, enemyDb: setup.auraEnemyDb }),
      squireBridgedSupports: [],
      uniqueGearResult: setup.uniqueGearResult,
      _defence: out.defence,
    });
    const aliases = [...resolved.supportEffectiveLevels.keys()].map(id => {
      const gem = getGemById(build.game, id)!;
      return [id, ...gem.altIds ?? []].map(alias => alias.split('/').at(-1)!.toLowerCase());
    });
    expect(aliases).toHaveLength(oracle.appliedSupports.length);
    for (const support of oracle.appliedSupports) {
      expect(aliases.some(ids => ids.includes(support.toLowerCase())), support).toBe(true);
    }
  });
});
