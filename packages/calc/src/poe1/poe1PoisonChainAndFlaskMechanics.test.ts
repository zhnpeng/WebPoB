// Originally wave8Worker4Poe1Poison.test.ts.
import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Build, type CompiledGemMod, type GemDefinition, type Item } from '@webpob/core';
import { createSamplePoe1Build, setRegisteredGems } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { parseModLine } from '../modParser.js';
import { evaluateActiveFlasks } from '../equipmentAndFlasks.js';
import { evaluateAurasAndWatchersEye } from '../clusterAndReservation.js';
import { ModDB } from '../modDb.js';

// Synthetic mechanisms only: no community gear, passive tree or network dependency.
function makeBuild(options: {
  customMods?: string;
  duration?: boolean;
  poisonIsSkillEffect?: boolean;
  recoveryInc?: number;
  chainCount?: number;
  poisonDoubleChance?: number;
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
      { flags: 0, keywordFlags: 0, name: 'PoisonDoubleDamageChance', type: 'BASE',
        value: options.poisonDoubleChance ?? 0, tags: [{ type: 'Condition', var: 'UsingFlask' }] },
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

function makeSpellBuild(name: string, mods: CompiledGemMod[], archmageLevel = 0): Build {
  const build = makeBuild();
  const spell: GemDefinition = {
    id: 'poe1_test_spell', name: { en: name, zh: '测试法术' }, game: 'poe1',
    category: 'active', color: 'blue', tags: ['spell', 'lightning'],
    skillTypes: ['Spell', 'Damage', 'CanRapidFire'],
    modFlags: ModFlag.Spell | ModFlag.Hit, keywordFlags: KeywordFlag.Lightning,
    castTime: 1, baseCritChance: 0, stats: [], baseDamage: { Lightning: [100, 100] },
    compiledMods: mods,
  };
  const archmage: GemDefinition = {
    id: 'poe1_test_archmage', name: { en: 'Archmage', zh: '大法师' }, game: 'poe1',
    category: 'support', color: 'blue', tags: ['support'], modFlags: 0, keywordFlags: 0,
    stats: [], compiledMods: ['LightningMin', 'LightningMax'].map((stat) => ({
      name: stat, type: 'BASE', value: 15, flags: 0, keywordFlags: 0,
      tags: [{ type: 'PerStat', stat: 'ManaUnreserved', div: 100 }],
    })),
  };
  setRegisteredGems('poe1', [spell, archmage]);
  build.skills[0]!.gems = [{ instanceId: 'spell', gemId: spell.id, level: 20, quality: 0, enabled: true },
    ...(archmageLevel ? [{ instanceId: 'support', gemId: archmage.id, level: archmageLevel, quality: 0, enabled: true }] : [])];
  return build;
}

const mod = (name: string, type: CompiledGemMod['type'], value: number | boolean): CompiledGemMod =>
  ({ name, type, value, flags: 0, keywordFlags: 0 });

describe('Wave 1B — spell repeats and Pathfinder contracts', () => {
  it('Transfiguration of Soul includes actual Intelligence ES and excludes Global Defences', () => {
    const calculate = (globalDefences: boolean, transfiguration: boolean) => {
      const build = makeSpellBuild('Test Spell', []);
      build.config.customMods = ['+1000 to Intelligence', '40% increased maximum Energy Shield',
        ...(globalDefences ? ['115% increased Global Defences'] : []),
        ...(transfiguration ? ['Transfiguration of Soul'] : [])].join('\n');
      return calculateBuild(build);
    };
    const plain = calculate(false, false);
    const transformed = calculate(false, true);
    const expectedInc = Math.floor((40 + Math.floor(plain.defence.int / 10)) * 0.3);
    expect(transformed.offence.averageHit / plain.offence.averageHit).toBeCloseTo(1 + expectedInc / 100, 3);
    expect(calculate(true, true).offence.averageHit).toBe(transformed.offence.averageHit);
    expect(parseModLine('115% increased Global Defences', 'Test', { game: 'poe1' })).toContainEqual(
      { ...mod('Defences', 'INC', 115), source: 'Test' });
  });

  it('Transfiguration of Mind and Body use mana/life increases and retain their damage scopes', () => {
    const spell = makeSpellBuild('Test Spell', []);
    spell.config.customMods = '100% increased maximum Mana\nTransfiguration of Mind';
    const mind = calculateBuild(spell).offence;
    const plainSpell = calculateBuild(makeSpellBuild('Test Spell', [])).offence;
    expect(mind.averageHit / plainSpell.averageHit).toBeCloseTo(1.3, 3);
    const attack = makeBuild({ customMods: '100% increased maximum Life\nTransfiguration of Body' });
    const body = calculateBuild(attack).offence;
    const plainAttack = calculateBuild(makeBuild()).offence;
    expect(body.averageHit / plainAttack.averageHit).toBeCloseTo(1.3, 3);
    const spellBody = makeSpellBuild('Test Spell', []);
    spellBody.config.customMods = '100% increased maximum Life\nTransfiguration of Body';
    expect(calculateBuild(spellBody).offence.averageHit).toBe(plainSpell.averageHit);
  });

  it('consumes poison double damage chance only during flask effect and caps it at 100%', () => {
    const plain = calculateBuild(makeBuild()).offence;
    const inactive = calculateBuild(makeBuild({ poisonDoubleChance: 40 })).offence;
    expect(inactive.poisonDps).toBe(plain.poisonDps);
    for (const [chance, factor] of [[40, 1.4], [150, 2]]) {
      const build = makeBuild({ poisonDoubleChance: chance });
      build.config.rawInputs = { conditionUsingFlask: true };
      const active = calculateBuild(build).offence;
      expect(active.poisonDps / plain.poisonDps).toBeCloseTo(factor!, 3);
      expect(active.hitDps).toBe(plain.hitDps);
    }
  });

  it('scales only Magic Utility Flasks with MagicUtilityFlaskEffect', () => {
    const build = makeBuild();
    const flask = (id: string, baseName: string, rarity: Item['rarity']): Item => ({
      id, name: id, baseName, rarity, quality: 0, slotType: 'Any', implicits: [],
      explicits: ['20% increased Damage'],
    });
    build.items = { magic: flask('magic', 'Sulphur Flask', 'MAGIC'),
      unique: flask('unique', 'Sulphur Flask', 'UNIQUE'),
      normal: flask('normal', 'Sulphur Flask', 'NORMAL'),
      life: flask('life', 'Divine Life Flask', 'MAGIC') };
    build.equipped = { 'Flask 1': 'magic', 'Flask 2': 'unique', 'Flask 3': 'normal', 'Flask 4': 'life' };
    build.activeFlaskSlots = { 'Flask 1': true, 'Flask 2': true, 'Flask 3': true, 'Flask 4': true };
    const result = evaluateActiveFlasks(build, 10, { magicUtilityFlaskEffectPct: 30 });
    expect(result.perFlask.map((f) => f.effectMult)).toEqual([1.4, 1.1, 1.1, 1.1]);
    expect(result.perFlask[0]!.baseBuffLines).toContain('56% increased Damage');
    expect(result.perFlask[0]!.explicitLines).toContain('28% increased Damage');
  });

  it.each(['Ice Nova of Frostbolts', 'Vortex of Projection'])(
    '%s activates its compiled Frostbolt damage bonus exactly once', (name) => {
      const frostboltMod = { ...mod('Damage', 'MORE', 50),
        tags: [{ type: 'Condition' as const, var: 'CastOnFrostbolt' }] };
      const base = calculateBuild(makeSpellBuild(name, [frostboltMod])).offence;
      const build = makeSpellBuild(name, [frostboltMod]);
      build.config.rawInputs = { iceNovaCastOnFrostbolt: true, vortexCastOnFrostbolt: true };
      const castOnFrostbolt = calculateBuild(build).offence;
      expect(castOnFrostbolt.averageHit / base.averageHit).toBeCloseTo(1.5, 3);
    },
  );

  it('uses compiled Archmage flat damage once at gem level 21', () => {
    const base = calculateBuild(makeSpellBuild('Test Spell', []));
    const supported = calculateBuild(makeSpellBuild('Test Spell', [], 21));
    const flat = Math.floor(supported.defence.manaUnreserved / 100) * 15;
    expect(supported.offence.damageByType.Lightning.average - base.offence.damageByType.Lightning.average).toBeCloseTo(flat, 1);
  });

  it('Unleash seal DPS includes Spell Echo cast speed without multiplying seal recovery', () => {
    const unleash = [mod('HasSeals', 'FLAG', true), mod('SealGainFrequency', 'BASE', 0.5),
      mod('SealRepeatPenalty', 'MORE', -26)];
    const plain = calculateBuild(makeSpellBuild('Test Spell', [])).offence;
    const withSeals = calculateBuild(makeSpellBuild('Test Spell', unleash)).offence;
    expect(withSeals.averageHit).toBe(plain.averageHit);
    // ModDB rounds each MORE stat bucket to the nearest percent.
    expect(withSeals.hitDps / plain.hitDps).toBeCloseTo(Math.round((1 + 2 / 1.1 * 0.74) * 100) / 100, 3);
    const echo = calculateBuild(makeSpellBuild('Test Spell', [mod('Speed', 'MORE', 50)])).offence;
    const both = calculateBuild(makeSpellBuild('Test Spell', [...unleash, mod('Speed', 'MORE', 50)])).offence;
    expect(both.hitDps - echo.hitDps).toBeCloseTo(withSeals.hitDps - plain.hitDps, 1);
    const disabled = calculateBuild(makeSpellBuild('Test Spell', [...unleash, mod('NoRepeatBonuses', 'FLAG', true)])).offence;
    expect(disabled.hitDps).toBe(plain.hitDps);
  });

  it('adds enemy CurseEffectOnSelf to player curse effect for hexes and marks', () => {
    for (const isMark of [false, true]) {
      const build = makeSpellBuild('Test Spell', []);
      const curse: GemDefinition = {
        id: 'poe1_test_curse', game: 'poe1', name: { en: isMark ? "Assassin's Mark" : 'Conductivity', zh: '测试诅咒' },
        category: 'active', color: 'blue', tags: ['curse', isMark ? 'mark' : 'hex'],
        skillTypes: ['Spell', 'Curse', isMark ? 'Mark' : 'Hex'], modFlags: ModFlag.Spell,
        keywordFlags: KeywordFlag.Curse, stats: [],
        compiledMods: [{ ...mod('LightningResist', 'BASE', -40), target: 'enemy' }],
      };
      build.skills.push({ id: 'curse', label: 'Curse', enabled: true,
        gems: [{ instanceId: 'curse', gemId: curse.id, level: 20, quality: 0, enabled: true }] });
      const playerDb = new ModDB();
      const enemyDb = new ModDB();
      playerDb.addMod({ ...mod('CurseEffect', 'INC', 50), source: 'Test' });
      enemyDb.addMod({ ...mod('CurseEffectOnSelf', 'INC', 10), source: 'Test Profane Ground' });
      evaluateAurasAndWatchersEye({ build, playerDb, enemyDb,
        getGemByIdFn: (_game, id) => id === curse.id ? curse : undefined, maxMana: 1000 });
      expect(enemyDb.sum('BASE', 'LightningResist')).toBe(-64);
    }
  });
});
