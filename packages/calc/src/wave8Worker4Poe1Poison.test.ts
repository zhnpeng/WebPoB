import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Build, type GemDefinition, type Item } from '@webpob/core';
import { createSamplePoe1Build, setRegisteredGems } from '@webpob/data';
import { calculateBuild } from './engine.js';
import { parseModLine } from './modParser.js';

// Synthetic mechanisms only: no community gear, passive tree or network dependency.
function makeBuild(options: {
  customMods?: string;
  duration?: boolean;
  poisonIsSkillEffect?: boolean;
  recoveryInc?: number;
  chainCount?: number;
} = {}): Build {
  const gem: GemDefinition = {
    id: 'poe1_test_concoction', game: 'poe1',
    name: { en: 'Poisonous Concoction of Bouncing', zh: '弹跃之毒爆灵药' },
    category: 'active', color: 'green',
    tags: ['attack', 'projectile', 'chaos', ...(options.duration ? ['duration'] : [])],
    skillTypes: ['Attack', 'Projectile', 'RequiresOffHandNotWeapon', ...(options.duration ? ['Duration'] : [])],
    modFlags: ModFlag.Attack | ModFlag.Projectile | ModFlag.Hit,
    keywordFlags: KeywordFlag.Chaos,
    stats: [],
    skillData: { ...(options.poisonIsSkillEffect ? { poisonIsSkillEffect: 1 } : {}) },
    compiledMods: [
      { flags: 0, keywordFlags: 0, name: 'ChaosMin', type: 'BASE', value: 100 },
      { flags: 0, keywordFlags: 0, name: 'ChaosMax', type: 'BASE', value: 100 },
      { flags: 0, keywordFlags: 0, name: 'PoisonChance', type: 'BASE', value: 100 },
      { flags: 0, keywordFlags: 0, name: 'ChaosPerLifeFlaskPercent', type: 'BASE', value: 18 },
      { flags: 0, keywordFlags: 0, name: 'NoAdditionalProjectiles', type: 'FLAG', value: true },
      { flags: 0, keywordFlags: 0, name: 'AdditionalProjectilesAddChainsInstead', type: 'FLAG', value: true },
      { flags: 0, keywordFlags: 0, name: 'ChainCountMax', type: 'BASE', value: 2 },
      { flags: 0, keywordFlags: 0, name: 'ChainCount', type: 'BASE', value: options.chainCount ?? 0 },
      { flags: 0, keywordFlags: 0, name: 'DPS', type: 'MORE', value: 100, tags: [{ type: 'PerStat', stat: 'ChainMax', div: 1 }] },
      { flags: 0, keywordFlags: 0, name: 'FlaskRecovery', type: 'INC', value: options.recoveryInc ?? 0 },
      { flags: 0, keywordFlags: 0, name: 'FlaskLifeRecovery', type: 'INC', value: options.recoveryInc ?? 0 },
    ],
  };
  setRegisteredGems('poe1', [gem]);
  const sample = createSamplePoe1Build();
  return {
    ...sample, ascendancyId: '', bandit: 'None', level: 90,
    items: {}, equipped: {}, activeFlaskSlots: {},
    tree: { ...sample.tree, allocatedNodeIds: [], masteryEffects: {}, socketedJewels: {} },
    skills: [{ id: 'main', label: 'Synthetic Concoction', enabled: true,
      gems: [{ instanceId: 'active', gemId: gem.id, level: 20, quality: 0, enabled: true, skillPart: 2 }] }],
    mainSkillGroupId: 'main',
    config: { ...sample.config, enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0,
      enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
      usePowerCharges: false, useFrenzyCharges: false, useEnduranceCharges: false,
      onslaught: false, enemyShocked: false, shockValue: 0, enemyChilled: false,
      customMods: options.customMods ?? '', rawInputs: {} },
  };
}

function withFlask(build: Build, baseName = 'Divine Life Flask', quality = 20, explicits = ['50% increased Amount Recovered']): Build {
  const item: Item = { id: 'life', name: 'Synthetic Life Flask', baseName, quality,
    rarity: 'MAGIC', slotType: 'Flask 1', implicits: [], explicits };
  return { ...build, items: { life: item }, equipped: { 'Flask 1': 'life' } };
}

describe('Wave 8 Worker 4 — PoE 1 chain and flask poison mechanisms', () => {
  it('parses the projectile restriction and Fury Valve conversion as reusable flags', () => {
    expect(parseModLine('Fire at most 1 Projectile', 'Test', { game: 'poe1' })).toMatchObject([
      { flags: 0, keywordFlags: 0, name: 'SingleProjectile', type: 'FLAG', value: true },
    ]);
    expect(parseModLine('Modifiers to number of Projectiles instead apply to the number of targets Projectiles Split towards', 'Test', { game: 'poe1' })).toMatchObject([
      { flags: 0, keywordFlags: 0, name: 'NoAdditionalProjectiles', value: true },
      { flags: 0, keywordFlags: 0, name: 'AdditionalProjectilesAddSplitsInstead', value: true },
    ]);
  });

  it('SingleProjectile blocks extra projectiles becoming chains, but keeps direct additional chains', () => {
    const base = calculateBuild(makeBuild({ customMods: 'Fire at most 1 Projectile' })).offence;
    const restricted = calculateBuild(makeBuild({ customMods: 'Fire at most 1 Projectile\nSkills fire 4 additional Projectiles' })).offence;
    const extraChain = calculateBuild(makeBuild({ customMods: 'Fire at most 1 Projectile\nSkills fire 4 additional Projectiles\nSkills Chain +1 times' })).offence;
    expect(restricted.hitDps).toBe(base.hitDps);
    expect(restricted.poisonDps).toBe(base.poisonDps);
    expect(extraChain.hitDps / base.hitDps).toBeCloseTo(4 / 3, 3);
    expect(extraChain.poisonDps / base.poisonDps).toBeCloseTo(4 / 3, 3);
    const unrestricted = calculateBuild(makeBuild({ customMods: 'Skills fire 4 additional Projectiles' })).offence;
    expect(unrestricted.hitDps / base.hitDps).toBeCloseTo(7 / 3, 3);
  });

  it('chains already used do not increase maximum chains or Bouncing DPS', () => {
    const base = calculateBuild(makeBuild()).offence;
    const chained = calculateBuild(makeBuild({ chainCount: 2 })).offence;
    expect(chained.hitDps).toBe(base.hitDps);
    expect(chained.poisonDps).toBe(base.poisonDps);
  });

  it('Concoction uses local recovery and quality even from an inactive life flask', () => {
    const build = makeBuild();
    const plain = calculateBuild(build).offence;
    const flask = calculateBuild(withFlask(build)).offence;
    expect(flask.damageByType.Chaos.average - plain.damageByType.Chaos.average).toBeCloseTo(2400 * 1.2 * 1.5 * 0.18, 1);
    const global = calculateBuild(withFlask(makeBuild({ recoveryInc: 100 }))).offence;
    expect(global.damageByType.Chaos).toEqual(flask.damageByType.Chaos);
    expect(global.poisonDps).toBe(flask.poisonDps);
  });

  it.each([['Small Life Flask', 70], ['Medium Life Flask', 150], ['Large Life Flask', 250],
    ['Greater Life Flask', 360], ['Grand Life Flask', 640], ['Giant Life Flask', 830],
    ['Colossal Life Flask', 1000], ['Sacred Life Flask', 1200], ['Hallowed Life Flask', 1990],
    ['Sanctified Life Flask', 1460], ['Divine Life Flask', 2400], ['Eternal Life Flask', 2080]] as const)(
    'uses the actual %s item recovery amount', (baseName, recovery) => {
      const build = makeBuild();
      const plain = calculateBuild(build).offence;
      const flask = calculateBuild(withFlask(build, baseName, 0, [])).offence;
      expect(flask.damageByType.Chaos.average - plain.damageByType.Chaos.average).toBeCloseTo(recovery * 0.18, 1);
    },
  );

  it('a skill Duration tag alone does not make skill effect duration scale PoE 1 poison', () => {
    const plain = calculateBuild(makeBuild({ duration: true })).offence;
    const duration = calculateBuild(makeBuild({ duration: true, customMods: '100% increased Skill Effect Duration' })).offence;
    expect(duration.poisonDps).toBe(plain.poisonDps);
    const explicitPlain = calculateBuild(makeBuild({ duration: true, poisonIsSkillEffect: true })).offence;
    const explicitDuration = calculateBuild(makeBuild({ duration: true, poisonIsSkillEffect: true, customMods: '100% increased Skill Effect Duration' })).offence;
    expect(explicitDuration.poisonDps / explicitPlain.poisonDps).toBeCloseTo(2, 3);
  });
});
