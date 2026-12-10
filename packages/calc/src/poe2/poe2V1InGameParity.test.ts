import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type CalcOutput } from '@webpob/core';
import { createEmptyBuild, registerGemsData } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { computeAuthenticAilmentAndSkillDots } from '../ailmentAndDotEngine.js';
import { ModDB } from '../modDb.js';

export interface InGameCharacterSheet {
  life: number;
  energyShield: number;
  mana: number;
  spirit: number;
  armour: number;
  evasion: number;
  fireResist: number;
  coldResist: number;
  lightningResist: number;
  chaosResist: number;
  critChance: number;
  hitDps: number;
  poisonDps: number;
  igniteDps: number;
}

export interface InGameParityCase {
  id: string;
  source: { kind: 'analytical' | 'in-game'; evidence: string };
  createBuild: () => Build;
  expected: Partial<InGameCharacterSheet>;
  /** Fractional relative tolerance: 0.005 means 0.5%; zero requests exact math parity. */
  relativeTolerance?: number;
  /** Explicit allowance for character sheet display rounding, in the metric's units. */
  absoluteTolerance?: number;
}

export function assertWithinRelativeTolerance(
  actual: number, expected: number, relativeTolerance = 0.005, absoluteTolerance = 0, label = 'sheet metric',
): void {
  for (const [name, value] of Object.entries({ actual, expected, relativeTolerance, absoluteTolerance })) {
    expect(Number.isFinite(value), `${label}: finite ${name}`).toBe(true);
  }
  expect(relativeTolerance, label).toBeGreaterThanOrEqual(0);
  expect(absoluteTolerance, label).toBeGreaterThanOrEqual(0);
  // Zero and negative sheet values (notably chaos resistance) use the same absolute-error rule.
  expect(Math.abs(actual - expected), label).toBeLessThanOrEqual(
    Math.max(Math.abs(expected) * relativeTolerance, absoluteTolerance),
  );
}

export function assertInGameParity(testCase: InGameParityCase): CalcOutput {
  const build = testCase.createBuild();
  expect(build.game).toBe('poe2');
  expect(build.tree.treeVersion).toBe('1_0');
  expect(testCase.source.evidence.trim().length).toBeGreaterThan(0);
  expect(Object.keys(testCase.expected).length).toBeGreaterThan(0);
  const out = calculateBuild(build);
  const sheet: InGameCharacterSheet = {
    life: out.defence.life, energyShield: out.defence.energyShield, mana: out.defence.mana,
    spirit: out.defence.spirit, armour: out.defence.armour, evasion: out.defence.evasion,
    fireResist: out.defence.fireResist, coldResist: out.defence.coldResist,
    lightningResist: out.defence.lightningResist, chaosResist: out.defence.chaosResist,
    critChance: out.offence.critChance, hitDps: out.offence.hitDps,
    poisonDps: out.offence.poisonDps, igniteDps: out.offence.igniteDps,
  };
  for (const metric of Object.keys(testCase.expected) as (keyof InGameCharacterSheet)[]) {
    assertWithinRelativeTolerance(sheet[metric], testCase.expected[metric]!,
      testCase.relativeTolerance, testCase.absoluteTolerance, `${testCase.id}: ${metric}`);
  }
  return out;
}

beforeAll(() => {
  registerGemsData('poe2', { game: 'poe2', count: 3, gems: [
    { id: 'parity_v1_crit', en: 'Synthetic Critical Spell', cat: 'active', color: 'blue',
      tags: ['spell'], stypes: ['Spell', 'Damage', 'Hit'], ct: 1, cc: 7, bd: { Physical: [100, 100] } },
    { id: 'parity_v1_phys', en: 'Synthetic Physical Spell', cat: 'active', color: 'blue',
      tags: ['spell'], stypes: ['Spell', 'Damage', 'Hit'], ct: 1, cc: 0, bd: { Physical: [100, 100] } },
    { id: 'parity_v1_chaos', en: 'Synthetic Chaos Spell', cat: 'active', color: 'blue',
      tags: ['spell'], stypes: ['Spell', 'Damage', 'Hit'], ct: 1, cc: 0, bd: { Chaos: [100, 100] } },
  ] });
});

function analyticalBuild(gemId = 'parity_v1_phys'): Build {
  const build = createEmptyBuild('poe2');
  build.id = 'synthetic-parity-v1';
  build.tree = { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [] };
  build.skills = [{ id: 'main', label: 'Synthetic parity', enabled: true,
    gems: [{ instanceId: 'main', gemId, enabled: true, level: 20, quality: 0 }] }];
  build.mainSkillGroupId = 'main';
  build.config = { ...build.config, customMods: '', enemyIsBoss: 'None', enemyArmour: 0,
    enemyEvasion: 0, enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0,
    enemyChaosResist: 0, enemyShocked: false, witheredStacks: 0, rawInputs: {},
    powerCharges: 0, frenzyCharges: 0, enduranceCharges: 0 };
  return build;
}

// These are mathematical controls, not live captures. Add the 12 Day-1 character sheets
// as source.kind='in-game' cases with public, anonymized evidence and explicit measured fields.
const analyticalCases: InGameParityCase[] = [
  ...[1, 10, 15].map(stacks => ({
    id: `critical-weakness-${stacks}`,
    source: { kind: 'analytical' as const, evidence: '7% base × (1 + 200% increased) + min(stacks, 10) × 1%.' },
    createBuild: () => {
      const build = analyticalBuild('parity_v1_crit');
      build.config.customMods = '200% increased Critical Hit Chance';
      build.config.rawInputs = { conditionEnemyCriticalWeakness: true, enemyCriticalWeaknessStacks: stacks };
      return build;
    },
    expected: { critChance: 21 + Math.min(stacks, 10) }, relativeTolerance: 0,
  })),
  ...[1, 10, 15].map(stacks => ({
    id: `withered-dot-only-${stacks}`,
    source: { kind: 'analytical' as const, evidence: '100 chaos hit is unchanged; 20 poison DPS × (1 + min(stacks, 10) × 5%).' },
    createBuild: () => {
      const build = analyticalBuild('parity_v1_chaos');
      build.config.customMods = '100% chance to Poison on Hit';
      build.config.witheredStacks = stacks;
      return build;
    },
    expected: { hitDps: 100, poisonDps: 20 * (1 + Math.min(stacks, 10) * 0.05) }, relativeTolerance: 1e-12,
  })),
  {
    id: 'fully-broken-armour-physical-hit',
    source: { kind: 'analytical', evidence: '100 physical damage × 1 cast/sec × (1 + 25% physical hit taken) = 125 DPS.' },
    createBuild: () => {
      const build = analyticalBuild();
      build.config.rawInputs = { conditionEnemyArmourBroken: true };
      return build;
    },
    expected: { hitDps: 125 }, relativeTolerance: 0,
  },
  {
    id: 'poison-base-damage',
    source: { kind: 'analytical', evidence: '100 physical damage × 20% poison magnitude × 1 maximum stack = 20 poison DPS.' },
    createBuild: () => {
      const build = analyticalBuild();
      build.config.customMods = '100% chance to Poison on Hit';
      return build;
    },
    expected: { poisonDps: 20 }, relativeTolerance: 0,
  },
  ...[0, 1, 5, 6].map(occupied => ({
    id: `six-charm-slots-${occupied}-occupied`,
    source: { kind: 'analytical' as const, evidence: '100 campaign Spirit + (6 − occupied) × 40 Spirit per empty slot.' },
    createBuild: () => {
      const build = analyticalBuild();
      build.config.customMods = '+40 to Spirit for each of your empty Charm slots';
      build.config.rawInputs = { __questCharmSlots: 6 };
      build.activeFlaskSlots = {};
      const slots = ['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'] as const;
      for (const slot of slots.slice(0, occupied)) {
        build.items[slot] = { id: slot, name: 'Synthetic Charm', baseName: 'Synthetic Charm',
          rarity: 'NORMAL', slotType: slot, quality: 0, implicits: [], explicits: [] };
        build.equipped[slot] = slot;
        build.activeFlaskSlots[slot] = true;
      }
      return build;
    },
    expected: { spirit: 100 + (6 - occupied) * 40 }, relativeTolerance: 0,
  })),
];

describe('PoE 2 1.0 Day-0 analytical controls for the in-game parity harness', () => {
  it.each(analyticalCases)('$id', testCase => { assertInGameParity(testCase); });

  it('locks poison base duration to 3.0 seconds independently of DPS', () => {
    const skillDb = new ModDB();
    skillDb.addMod({ name: 'PoisonChance', type: 'BASE', value: 100,
      flags: 0, keywordFlags: 0, source: 'Synthetic parity' });
    const out = computeAuthenticAilmentAndSkillDots({ game: 'poe2', skillDb, enemyDb: new ModDB(),
      flags: ModFlag.Spell | ModFlag.Hit, speed: 1,
      baseDamageByType: { Physical: 100 }, preMitigationHitByType: { Physical: 100 } });
    assertWithinRelativeTolerance(out.poison.effectiveDurationSec, 3.0, 0);
  });
});

describe('In-game parity tolerance contract', () => {
  it('accepts the tolerance boundary, negative resistance, exact zero, and explicit sheet rounding', () => {
    assertWithinRelativeTolerance(100.5, 100);
    assertWithinRelativeTolerance(-60.3, -60);
    assertWithinRelativeTolerance(0, 0);
    assertWithinRelativeTolerance(1, 0, 0, 1);
  });

  it.each([
    [100.51, 100, 0.005, 0], [0.01, 0, 0.005, 0], [NaN, 100, 0.005, 0],
    [Infinity, 100, 0.005, 0], [100, NaN, 0.005, 0], [100, 100, -0.005, 0],
    [100, 100, Infinity, 0], [100, 100, 0.005, -1],
  ])('rejects invalid or divergent measurement %s expected %s tolerance %s absolute %s',
    (actual, expected, relative, absolute) => {
      expect(() => assertWithinRelativeTolerance(actual, expected, relative, absolute)).toThrow();
    });
});
