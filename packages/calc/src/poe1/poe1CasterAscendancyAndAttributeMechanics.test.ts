// Originally wave8Worker2Poe1Casters.test.ts.
import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type DamageType, type GemDefinition, type PassiveNode } from '@webpob/core';
import { createEmptyBuild, getGemsForGame, getTreeForGame, registerTreeData, setRegisteredGems } from '@webpob/data';
import { applyPostLifeAscendancyMechanics, applyPreStatAscendancyMechanics } from '../ascendancyMods.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import { computeAuthenticAilmentAndSkillDots } from '../skillActorRuntime.js';

function notable(name: string, stats: string[]): PassiveNode {
  return { id: 32816, name: { en: name, zh: name }, kind: 'notable', x: 0, y: 0,
    adjacent: [], ascendancyId: 'Inquisitor', stats };
}

const piousRecovery = 'Consecrated Ground you create causes Life Regeneration to also Recover Energy Shield for you and Allies';
const piousLinger = 'Effects of Consecrated Ground you create Linger for 4 seconds';
const piousEffect = '50% increased Effect of Consecrated Ground you create';

describe('Wave 8 Worker 2 — Pious Path historical node semantics', () => {
  it.each(['3_23', '3_24', '3_25', '3_27'])('%s uses the selected node text for enemy ground damage', (version) => {
    const legacy = version === '3_23' || version === '3_24';
    const node = notable('Pious Path', [piousRecovery, piousLinger, ...(legacy ? [piousEffect] : [])]);
    const db = new ModDB();
    db.addMods(parseModLines(node.stats, 'Tree: Pious Path', { game: 'poe1' }));
    applyPreStatAscendancyMechanics({ game: 'poe1', db, allocatedNodes: [node] });
    expect(db.sum('INC', 'ConsecratedGroundEffect')).toBe(legacy ? 50 : 0);
    expect(db.flag('ConsecratedGroundEsRegen')).toBe(true);

    const tree = getTreeForGame('poe1');
    const testVersion = `${version}_wave8_pious`;
    registerTreeData({ ...tree, version: testVersion, isOfficialFull: false, nodes: { [node.id]: node } });
    const build = createEmptyBuild('poe1');
    build.level = 90;
    build.skills = [{ id: 'main', label: 'Fireball', enabled: true,
      gems: [{ instanceId: 'fireball', gemId: 'poe1_fireball', level: 20, quality: 0, enabled: true }] }];
    build.mainSkillGroupId = 'main';
    build.tree = { ...build.tree, treeVersion: testVersion, allocatedNodeIds: [node.id] };
    build.config.customMods = 'Consecrated Ground you create applies 10% increased Damage taken to Enemies';
    build.config.enemyShocked = false;
    build.config.rawInputs = { conditionEnemyOnConsecratedGround: false };
    const outside = calculateBuild(build).offence.hitDps;
    build.config.rawInputs.conditionEnemyOnConsecratedGround = true;
    expect(calculateBuild(build).offence.hitDps / outside).toBeCloseTo(legacy ? 1.15 : 1.1, 3);
  });

  it('does not restore the effect removed in 3.25+, but keeps ES recovery', () => {
    const db = new ModDB();
    applyPreStatAscendancyMechanics({ game: 'poe1', db,
      allocatedNodes: [notable('Pious Path', [piousRecovery, piousLinger])] });
    expect(db.sum('INC', 'ConsecratedGroundEffect')).toBe(0);
    expect(db.flag('ConsecratedGroundEsRegen')).toBe(true);
  });

  it('supplies the legacy fallback only when node text is unavailable', () => {
    const db = new ModDB();
    applyPreStatAscendancyMechanics({ game: 'poe1', db, allocatedNodes: [notable('Pious Path', [])] });
    expect(db.sum('INC', 'ConsecratedGroundEffect')).toBe(50);
  });
});

describe('Wave 8 Worker 2 — Profane Ground and highest attributes', () => {
  it('adds enemy critical chance increases to player increases, gated by ground configuration', () => {
    const build = createEmptyBuild('poe1');
    build.tree.allocatedNodeIds = [];
    build.config.usePowerCharges = false;
    build.config.enemyShocked = false;
    build.config.customMods = '100% increased Critical Strike Chance';
    build.config.rawInputs = { conditionEnemyOnProfaneGround: false };
    const without = calculateBuild(build).offence.critChance;
    build.config.rawInputs.conditionEnemyOnProfaneGround = true;
    expect(calculateBuild(build).offence.critChance).toBeCloseTo(without * 1.5, 5);
    build.config.rawInputs.conditionEnemyOnProfaneGround = false;
    expect(calculateBuild(build).offence.critChance).toBe(without);
  });

  it.each([
    [100, 100, 100, true, true, true],
    [100, 90, 100, true, false, true],
    [100, 101, 100, false, true, false],
    [100, 90, 101, false, false, true],
  ])('evaluates attribute ties for Str=%s Dex=%s Int=%s', (str, dex, int, strHighest, dexHighest, intHighest) => {
    const db = new ModDB();
    db.addMods(parseModLines([
      '25% chance to create Profane Ground on Critical Strike, if Intelligence is among your highest Attributes',
      'You have Consecrated Ground around you while stationary if Strength is among your highest Attributes',
    ], 'Synthetic Attribute Ground', { game: 'poe1' }));
    applyPostLifeAscendancyMechanics({ game: 'poe1', db, allocatedNodes: [],
      str: Number(str), dex: Number(dex), int: Number(int), maxLife: 1000, maxMana: 100 });
    const conditions = db.getEvalContext().conditions;
    expect(conditions.StrHighestAttribute).toBe(strHighest);
    expect(conditions.DexHighestAttribute).toBe(dexHighest);
    expect(conditions.IntHighestAttribute).toBe(intHighest);
    expect(db.flag('Condition:CreateProfaneGround')).toBe(intHighest);
    expect(db.flag('ConsecratedGroundWhileStationary')).toBe(strHighest);
  });
});

describe('Wave 8 Worker 2 — Pathfinder semantic modifiers', () => {
  it('does not duplicate parsed Magic Utility Flask effect or apply it globally', () => {
    const node = notable("Nature's Boon", ['Magic Utility Flasks applied to you have 30% increased Effect']);
    const db = new ModDB();
    db.addMods(parseModLines(node.stats, "Tree: Nature's Boon", { game: 'poe1' }));
    applyPreStatAscendancyMechanics({ game: 'poe1', db, allocatedNodes: [node] });
    expect(db.sum('INC', 'MagicUtilityFlaskEffect')).toBe(30);
    expect(db.sum('INC', 'FlaskEffect')).toBe(0);
  });

  it('does not invent flask-effect bonuses on older charge-only node text', () => {
    const db = new ModDB();
    applyPreStatAscendancyMechanics({ game: 'poe1', db,
      allocatedNodes: [notable("Nature's Boon", ['Flasks gain 3 Charges every 3 seconds',
        '20% chance for Flasks you use to not consume Charges'])] });
    expect(db.sum('INC', 'MagicUtilityFlaskEffect')).toBe(0);
    expect(db.sum('INC', 'FlaskEffect')).toBe(0);
  });

  it.each([true, false])('Master Toxicist has one flask-gated chance source (already parsed: %s)', (parsed) => {
    const node = notable('Master Toxicist', ['Poisons you inflict during any Flask Effect have 20% chance to deal 100% more Damage']);
    const db = new ModDB();
    if (parsed) db.addMods(parseModLines(node.stats, 'Tree: Master Toxicist', { game: 'poe1' }));
    applyPreStatAscendancyMechanics({ game: 'poe1', db, allocatedNodes: [node] });
    expect(db.sum('BASE', 'PoisonDoubleDamageChance')).toBe(0);
    expect(db.more('Damage', ModFlag.Ailment | ModFlag.Dot, KeywordFlag.Poison)).toBe(1);
    db.setCondition('UsingFlask', true);
    expect(db.sum('BASE', 'PoisonDoubleDamageChance')).toBe(20);
    db.setCondition('UsingFlask', false);
    expect(db.sum('BASE', 'PoisonDoubleDamageChance')).toBe(0);
  });
});

describe('Wave 8 Worker 2 — Umbral Army active minion limits', () => {
  it('publishes minion limits with support scaling and ignores disabled or duplicate sources', () => {
    const previous = getGemsForGame('poe1');
    const common = { game: 'poe1' as const, color: 'blue' as const, tags: ['spell'],
      modFlags: ModFlag.Spell, keywordFlags: KeywordFlag.Spell, stats: [] };
    const gems: GemDefinition[] = [
      { ...common, id: 'wave8_spell', name: { en: 'Synthetic Spell', zh: '合成法术' }, category: 'active',
        baseDamage: { Physical: [100, 100] }, castTime: 1, baseCritChance: 0 },
      { ...common, id: 'wave8_spirits', name: { en: 'Synthetic Spirits', zh: '合成狂灵' }, category: 'active',
        compiledMods: [{ name: 'ActiveRagingSpiritLimit', type: 'BASE', value: 20, flags: 0, keywordFlags: 0 }] },
      { ...common, id: 'wave8_skeletons', name: { en: 'Synthetic Skeletons', zh: '合成骷髅' }, category: 'active',
        compiledMods: [{ name: 'ActiveSkeletonLimit', type: 'BASE', value: 35, flags: 0, keywordFlags: 0 }] },
      { ...common, id: 'wave8_limit_support', name: { en: 'Synthetic Limit Support', zh: '合成数量辅助' }, category: 'support',
        compiledMods: [{ name: 'ActiveMinionLimit', type: 'MORE', value: 38, flags: 0, keywordFlags: 0 }] },
    ];
    try {
      setRegisteredGems('poe1', gems);
      const build = createEmptyBuild('poe1');
      build.tree.allocatedNodeIds = [];
      build.config.usePowerCharges = false;
      build.config.enemyShocked = false;
      build.config.customMods = '2% increased Attack and Cast Speed per Summoned Raging Spirit\n6% increased Spell Damage per Summoned Skeleton';
      const gem = (id: string) => ({ instanceId: id, gemId: id, level: 20, quality: 0, enabled: true });
      build.skills = [{ id: 'main', label: 'Main', enabled: true, gems: [gem('wave8_spell')] }];
      build.mainSkillGroupId = 'main';
      const base = calculateBuild(build).offence;
      build.skills.push({ id: 'spirits', label: 'Spirits', enabled: true, gems: [gem('wave8_spirits')] });
      build.skills.push({ id: 'skeletons', label: 'Skeletons', enabled: true,
        gems: [gem('wave8_skeletons'), gem('wave8_limit_support')] });
      const enabled = calculateBuild(build).offence;
      expect(enabled.speed / base.speed).toBeCloseTo(1.4, 2);
      expect(enabled.averageHit / base.averageHit).toBeCloseTo(1 + 48 * 0.06, 2);
      build.skills.push({ id: 'duplicate', label: 'Duplicate', enabled: true, gems: [gem('wave8_spirits')] });
      expect(calculateBuild(build).offence.speed).toBe(enabled.speed);
      build.skills[1]!.enabled = false;
      build.skills[3]!.gems[0]!.enabled = false;
      expect(calculateBuild(build).offence.speed).toBe(base.speed);
      build.skills[2]!.enabled = false;
      expect(calculateBuild(build).offence.averageHit).toBe(base.averageHit);
    } finally {
      setRegisteredGems('poe1', previous);
    }
  });
});

describe('Wave 8 Worker 2 — Shaper of Flames highest hit damage', () => {
  const igniteStats = [
    'Hits always Ignite', 'All Damage can Ignite',
    '25% more Damage with Ignites you inflict with Hits for which the highest Damage Type is Fire',
  ];

  function ignite(hitDamage: Partial<Record<DamageType, number>>, override?: boolean) {
    const skillDb = new ModDB();
    skillDb.addMods(parseModLines(igniteStats, 'Tree: Shaper of Flames', { game: 'poe1' }));
    applyPreStatAscendancyMechanics({ game: 'poe1', db: skillDb,
      allocatedNodes: [notable('Shaper of Flames', igniteStats)] });
    if (override) {
      skillDb.addMod({ name: 'IsHighestDamageTypeOVERRIDE', type: 'FLAG', value: true,
        flags: 0, keywordFlags: 0, source: 'Config' });
      skillDb.setCondition('FireIsHighestDamageType', true);
    }
    const result = computeAuthenticAilmentAndSkillDots({
      game: 'poe1', skillDb, enemyDb: new ModDB(),
      baseDamageByType: { Fire: 100, Lightning: 100 },
      preMitigationHitByType: hitDamage, flags: ModFlag.Spell | ModFlag.Hit,
      keywordFlags: KeywordFlag.Fire | KeywordFlag.Lightning,
      speed: 1, critChancePct: 0,
      enemyConfig: { enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0 },
    });
    return { result, skillDb };
  }

  it('does not grant the 25% more bonus when Lightning is highest', () => {
    const { result, skillDb } = ignite({ Lightning: 200, Fire: 100 });
    expect(result.ignite.totalDps).toBeCloseTo(180, 5);
    expect(skillDb.more('IgniteDamage', ModFlag.Ailment | ModFlag.Dot, KeywordFlag.Ignite)).toBe(1);
  });

  it('grants the bonus exactly once when Fire is highest after hit modifiers', () => {
    const { result, skillDb } = ignite({ Lightning: 100, Fire: 200 });
    expect(result.ignite.totalDps).toBeCloseTo(225, 5);
    expect(skillDb.more('IgniteDamage', ModFlag.Ailment | ModFlag.Dot, KeywordFlag.Ignite)).toBe(1.25);
  });

  it('uses upstream damage-type ordering when Fire ties with Lightning', () => {
    expect(ignite({ Lightning: 100, Fire: 100 }).result.ignite.totalDps).toBeCloseTo(180, 5);
  });

  it('honors an explicit highest-damage configuration override', () => {
    expect(ignite({ Lightning: 200, Fire: 100 }, true).result.ignite.totalDps).toBeCloseTo(225, 5);
  });
});
