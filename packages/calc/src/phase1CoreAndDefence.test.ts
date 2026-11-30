import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, KeywordFlag, type Build, type Mod, type ModTag } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, hydrateCompactTree, registerTreeData, registerGemsData, registerBaseItems,
  type CompactTreePayload, type CompactGemsPayload, type CompactBaseItemsPayload } from '@webpob/data';
import { ModDB, evaluateAttributesTwoPass } from './modDb.js';
import { applyModTagEval, evaluateModTags, SUPPORTED_MOD_TAG_TYPES, type ModEvalContext } from './modTagEval.js';
import { runCalcSetup } from './calcSetup.js';
import { computeDeflectChance, computeIncomingEvadeChance, getMonsterAccuracy, runCalcDefence } from './calcDefence.js';
import { calculateBuild } from './engine.js';
import { parseModLine } from './modParser.js';

const dataDir = path.resolve(__dirname, '../../../apps/web/public/data');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));
const mod = (name: string, value: number | boolean, tags?: ModTag[]): Mod => ({ name, value, type: typeof value === 'boolean' ? 'FLAG' : 'BASE', flags: 0, keywordFlags: 0, source: 'Synthetic regression', tags });
function bare(game: Build['game'] = 'poe1'): Build {
  const build = createEmptyBuild(game);
  build.level = 90; build.classId = game === 'poe1' ? 'Witch' : 'Sorceress'; build.ascendancyId = 'None';
  build.tree = { ...build.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {}, masteryEffects: {} };
  build.items = {}; build.equipped = {}; build.skills = [];
  build.config = { ...build.config, customMods: '', enemyLevel: 83, enemyBlinded: false };
  return build;
}
function evaluated(tags: ModTag[], value = 10, context: Partial<ModEvalContext> = {}): number {
  const entry = mod('Damage', value, tags);
  const result = evaluateModTags(entry, { conditions: {}, multipliers: {}, stats: { Str: 100 }, ...context });
  return result.active ? applyModTagEval(value, result) : 0;
}

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    registerTreeData(hydrateCompactTree(read(`${game}-tree-${game === 'poe1' ? '3_30' : '0_5'}.json`) as CompactTreePayload));
    registerGemsData(game, read(`${game}-gems.json`) as CompactGemsPayload);
    registerBaseItems(read(`${game}-bases.json`) as CompactBaseItemsPayload);
  }
});

describe('Phase 1 modifier context and attribute mechanisms', () => {
  it('deactivates derived conditions immediately, including live context reads and clones', () => {
    const db = new ModDB(); db.setCondition('Gate', true);
    db.addMod(mod('Condition:Dependent', true, [{ type: 'Condition', var: 'Gate' }]));
    db.addMod({ ...mod('Damage', 10, [{ type: 'Condition', var: 'Dependent' }]), type: 'INC' });
    expect(db.sum('INC', 'Damage')).toBe(10);
    expect(db.getEvalContext().conditions.Dependent).toBe(true);
    const cloned = db.clone();
    db.setCondition('Gate', false); cloned.setCondition('Gate', false);
    expect(db.sum('INC', 'Damage')).toBe(0); expect(cloned.sum('INC', 'Damage')).toBe(0);
    expect(db.getEvalContext().conditions.Dependent).toBe(false);
    db.setCondition('Dependent', true); expect(db.sum('INC', 'Damage')).toBe(10);
  });

  it('evaluates flagged derived conditions in the current query without leaking between skills', () => {
    const db = new ModDB();
    db.addMod({ ...mod('Condition:SpellOnly', true), flags: ModFlag.Spell });
    db.addMod(mod('Damage', 10, [{ type: 'Condition', var: 'SpellOnly' }]));
    expect(db.sum('BASE', 'Damage', ModFlag.Spell)).toBe(10);
    expect(db.sum('BASE', 'Damage', ModFlag.Attack)).toBe(0);
    expect(db.sum('BASE', 'Damage', ModFlag.Spell)).toBe(10);
  });

  it('keeps conditional multipliers live without add-time write-back or double counting', () => {
    const db = new ModDB(); db.setCondition('Gate', true);
    db.addMod(mod('Multiplier:Stacks', 3, [{ type: 'Condition', var: 'Gate' }]));
    db.addMod(mod('Damage', 10, [{ type: 'Multiplier', var: 'Stacks' }]));
    expect(db.sum('BASE', 'Damage')).toBe(30);
    expect(db.getEvalContext().multipliers.Stacks).toBe(3);
    const cloned = db.clone(); db.setCondition('Gate', false); cloned.setCondition('Gate', false);
    expect(db.sum('BASE', 'Damage')).toBe(0); expect(cloned.sum('BASE', 'Damage')).toBe(0);
    db.setCondition('Gate', true); expect(db.sum('BASE', 'Damage')).toBe(30);
  });

  it('observes caller updates to live skill context after an earlier query', () => {
    const db = new ModDB(); db.getEvalContext().skillTypes = { Lightning: true };
    db.addMod(mod('Damage', 10, [{ type: 'SkillType', skillType: 'Lightning' }]));
    expect(db.sum('BASE', 'Damage')).toBe(10);
    db.getEvalContext().skillTypes = { Chaos: true };
    expect(db.sum('BASE', 'Damage')).toBe(0);
    expect(evaluated([{ type: 'PerStat', stat: 'Str', div: 10, limitVar: 'UnsetCap', limitTotal: true }])).toBe(100);
    expect(evaluated([{ type: 'PerStat', stat: 'Str', div: 10, limitVar: 'ZeroCap', limitTotal: true }], 10, { multipliers: { ZeroCap: 0 } })).toBe(0);
  });

  it('resolves Int-to-Str and comparison conditions in two passes, before and after defence', () => {
    const setup = runCalcSetup(bare());
    setup.db.addMod(mod('Int', 100));
    setup.db.addMod(mod('Str', 1, [{ type: 'PerStat', stat: 'Int', div: 10 }]));
    const output = runCalcDefence(bare(), setup).defence;
    expect(output.int).toBe(132); expect(output.str).toBe(27);
    expect(Math.round(setup.db.calcStat('Str').total)).toBe(27);
    expect(setup.db.getEvalContext().conditions.IntHigherThanStr).toBe(true);
    expect(setup.db.getEvalContext().conditions.StrHighestAttribute).toBe(false);
    expect(setup.db.getEvalContext().stats.LowestAttr).toBe(14);
    expect(setup.db.getEvalContext().stats.LowestAttribute).toBe(14);
    expect(evaluateAttributesTwoPass(setup.db)).toEqual({ str: 27, dex: 14, int: 132 });
  });

  it('primes setup attributes before per-attribute aura and reservation phases', () => {
    const build = bare(); build.config.customMods = '+100 to Intelligence';
    expect(runCalcSetup(build).db.getEvalContext().stats.Int).toBe(132);
  });

  it('implements native numeric transforms in order and preserves PerStat base offsets', () => {
    expect(evaluated([{ type: 'PerStat', stat: 'Str', div: 10, base: 5 }])).toBe(105);
    expect(evaluated([{ type: 'Limit', limit: 3 }])).toBe(3);
    expect(evaluated([{ type: 'PerStat', stat: 'Str', div: 10, base: 5, limit: 3, limitTotal: true }], 0)).toBe(3);
    expect(evaluated([{ type: 'Limit', limit: -3, limitNegTotal: true }], -10)).toBe(-3);
    expect(evaluated([{ type: 'PerStat', stat: 'Str', div: 10, base: 5 }, { type: 'Limit', limit: 50 }])).toBe(50);
    expect(evaluated([{ type: 'PercentStat', stat: 'Str', percent: 10 }])).toBe(100);
    expect(evaluated([{ type: 'PercentStat', stat: 'Str', percent: 2.25, floor: true }])).toBe(20);
    expect(evaluated([{ type: 'PercentStat', stat: 'Str', percent: 2.25 }], 1)).toBe(3);
  });

  it('gates native skill, slot, bitmask, actor, item and monster predicates', () => {
    const context = { skillName: 'Fireball', skillId: 'FireballPlayer', skillPart: 2, slotName: 'Helmet',
      modFlags: ModFlag.Spell | ModFlag.Projectile, keywordFlags: KeywordFlag.Fire | KeywordFlag.Spell,
      baseFlags: { projectile: true }, actorConditions: { enemy: { Burning: true } },
      items: { Helmet: { name: 'Synthetic Crown', rarity: 'RARE', corrupted: true } }, monsterTags: ['Undead'] };
    const tags: ModTag[] = [{ type: 'SkillName', skillName: 'fireball' }, { type: 'SkillId', skillId: 'FireballPlayer' },
      { type: 'SkillPart', skillPartList: [1, 2] }, { type: 'SlotName', slotNameList: ['Helmet'] },
      { type: 'ModFlagOr', modFlags: ModFlag.Attack | ModFlag.Spell },
      { type: 'KeywordFlagAnd', keywordFlags: KeywordFlag.Fire | KeywordFlag.Spell },
      { type: 'BaseFlag', baseFlag: 'projectile' }, { type: 'ActorCondition', actor: 'enemy', var: 'Burning' },
      { type: 'ItemCondition', itemSlot: 'helmet', rarityCond: 'RARE', corruptedCond: true },
      { type: 'MonsterTag', monsterTag: 'undead' }];
    expect(evaluated(tags, 10, context)).toBe(10);
    for (const tag of tags) expect(evaluated([{ ...tag, neg: true } as ModTag], 10, context)).toBe(0);
    expect(evaluated([{ type: 'SkillName', skillName: 'Arc' }], 10, context)).toBe(0);
    expect(evaluated([{ type: 'MonsterTag', monsterTag: 'Undead' }])).toBe(0);
    expect(evaluateModTags(mod('Damage', 10, [{ type: 'FutureUnknownTag' } as unknown as ModTag]))).toEqual({ active: false, scale: 0 });
  });

  it('recognizes every compiled production gem tag in both game datasets', () => {
    let count = 0;
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) { value.forEach(walk); return; }
      if (!value || typeof value !== 'object') return;
      const entry = value as Record<string, unknown>;
      if (Array.isArray(entry.tags)) for (const tag of entry.tags) {
        if (tag && typeof tag === 'object' && 'type' in tag) {
          count++; expect(SUPPORTED_MOD_TAG_TYPES.has(String(tag.type)), String(tag.type)).toBe(true);
          expect(() => evaluateModTags(mod('Damage', 1, [tag as ModTag]), { conditions: {}, multipliers: {}, stats: {} })).not.toThrow();
        }
      }
      Object.values(entry).forEach(walk);
    };
    walk(read('poe1-gems.json')); walk(read('poe2-gems.json'));
    expect(count).toBeGreaterThan(10000);
  });
});

describe('Phase 1 incoming defence mechanisms', () => {
  it('connects parsed lucky Deflect and unlucky Evade flags, including Glancing Blows', () => {
    const run = (lines: string[], glancing = false) => {
      const build = bare('poe2');
      if (glancing) {
        const tree = getTreeForGame('poe2', build.tree.treeVersion);
        const keystone = Object.values(tree.nodes).find(node => node.kind === 'keystone' && node.name.en === 'Glancing Blows')!;
        expect(keystone).toBeDefined();
        build.tree.allocatedNodeIds = [keystone.id];
      }
      const setup = runCalcSetup(build);
      setup.db.addMod({ ...mod('Evasion', 5500), type: 'OVERRIDE' });
      setup.db.addMod(mod('DeflectionRating', 5600));
      setup.auraEnemyDb.addMod({ ...mod('Accuracy', 1196), type: 'OVERRIDE' });
      for (const line of lines) setup.db.addMods(parseModLine(line, 'Synthetic defence', { game: 'poe2' }));
      return runCalcDefence(build, setup).defence;
    };
    const baseline = run([]), lucky = run(['Chance to Deflect is Lucky']);
    const unlucky = run(['Chance to Evade is Unlucky']);
    expect(baseline.deflectChance).toBe(54);
    expect(lucky.deflectChance).toBeCloseTo(78.84);
    expect(Math.round(lucky.deflectChance!)).toBe(79);
    expect(baseline.evadeChance).toBe(51);
    expect(unlucky.evadeChance).toBeCloseTo(26.01);
    expect(Math.round(unlucky.evadeChance)).toBe(26);
    expect(lucky.effectiveHitPool).toBeGreaterThan(baseline.effectiveHitPool);
    expect(unlucky.effectiveHitPool).toBeLessThan(baseline.effectiveHitPool);
    const combined = run(['Chance to Deflect is Lucky', 'Chance to Evade is Unlucky']);
    const keystone = run([], true);
    expect(keystone.deflectChance).toBeCloseTo(combined.deflectChance!);
    expect(keystone.evadeChance).toBeCloseTo(combined.evadeChance);
    expect(keystone.effectiveHitPool).toBe(combined.effectiveHitPool);
    expect(computeIncomingEvadeChance('poe2', 5500, 1196, { unlucky: true })).toBeCloseTo(26.01);
    expect(computeIncomingEvadeChance('poe2', 5500, 1196, { alwaysEvade: true, unlucky: true })).toBe(100);
    expect(computeIncomingEvadeChance('poe2', 5500, 1196, { cannotEvade: true, unlucky: true })).toBe(0);
  });

  it('finalizes Accuracy before non-Undeniable defensive PerStat modifiers evaluate', () => {
    const build = bare(), setup = runCalcSetup(build);
    setup.db.addMod({ ...mod('Accuracy', 1500), type: 'OVERRIDE' });
    setup.db.addMod({ ...mod('EnergyShield', 1, [{ type: 'PerStat', stat: 'Accuracy', div: 100 }]), source: 'Custom Accuracy-scaling defence' });
    const result = runCalcDefence(build, setup);
    expect(result.esEval.base).toBe(15);
    expect(result.defence.energyShield).toBeGreaterThan(0);
    expect(setup.db.getEvalContext().stats.Accuracy).toBe(1500);
    expect(setup.db.calcStatTotal('Accuracy')).toBe(1500);
  });
  it('uses the exact level-clamped monster accuracy tables and game-specific evade equations', () => {
    expect(getMonsterAccuracy('poe1', 1)).toBe(14);
    expect(getMonsterAccuracy('poe1', 83)).toBe(518);
    expect(getMonsterAccuracy('poe1', 1000)).toBe(980);
    expect(getMonsterAccuracy('poe2', -1)).toBe(getMonsterAccuracy('poe2', 1));
    expect(computeIncomingEvadeChance('poe2', 10000, 1196)).toBe(64);
    expect(computeIncomingEvadeChance('poe1', 10000, 1196)).toBe(30);
    expect(computeIncomingEvadeChance('poe2', 0, 1196, { alwaysEvade: true })).toBe(100);
    expect(computeIncomingEvadeChance('poe2', 10000, 1196, { cannotEvade: true, alwaysEvade: true })).toBe(0);
    expect(computeIncomingEvadeChance('poe2', 10000, 1196, { flatEvade: 10, cap: 70 })).toBe(70);
  });

  it('keeps flat Deflection outside conversion scaling and applies lucky chance after the 95% cap', () => {
    const build = bare('poe2'), setup = runCalcSetup(build);
    for (const [name, value] of [['Evasion', 10000], ['Armour', 1000]] as const) setup.db.addMod({ ...mod(name, value), type: 'OVERRIDE' });
    setup.auraEnemyDb.addMod({ ...mod('Accuracy', 1196), type: 'OVERRIDE' });
    setup.db.addMods([mod('DeflectionRating', 100), mod('EvasionGainAsDeflection', 10), mod('ArmourGainAsDeflection', 20),
      { ...mod('DeflectionRating', 100), type: 'INC' }]);
    const result = runCalcDefence(build, setup).defence;
    expect(result.deflectionRating).toBe(2500);
    expect(result.deflectChance).toBe(30);
    expect(computeDeflectChance(2500, 1196, true)).toBeCloseTo(51);
    expect(computeDeflectChance(10000000, 1)).toBe(95);
    expect(computeDeflectChance(10000000, 1, true)).toBeCloseTo(99.75);
    expect(computeDeflectChance(0, 1196)).toBe(0);
  });

  it('consumes ArmourAppliesToElementalPct and improves elemental max hit', () => {
    const build = bare('poe2');
    const run = (pct: number) => {
      const setup = runCalcSetup(build); setup.db.addMod({ ...mod('Armour', 10000), type: 'OVERRIDE' });
      setup.db.addMod(mod('ArmourAppliesToElementalPct', pct));
      return runCalcDefence(build, setup).defence;
    };
    expect(run(50).maxEleHitTaken).toBeGreaterThan(run(0).maxEleHitTaken);
    expect(run(50).effectiveHitPool).toBeGreaterThan(run(0).effectiveHitPool);
  });

  it('weights spell block, suppression and deflection monotonically without changing single-hit pool limits', () => {
    const build = bare('poe2');
    const run = (mods: Mod[]) => { const setup = runCalcSetup(build); setup.db.addMods(mods); return runCalcDefence(build, setup).defence; };
    const base = run([]), spell = run([mod('SpellBlockChance', 50)]), deflect = run([mod('DeflectionRating', 10000)]);
    expect(spell.effectiveHitPool).toBeGreaterThan(base.effectiveHitPool);
    expect(deflect.effectiveHitPool).toBeGreaterThan(base.effectiveHitPool);
    expect(spell.maxPhysHitTaken).toBe(base.maxPhysHitTaken);
    const poe1 = bare();
    const setup = runCalcSetup(poe1); setup.db.addMod(mod('SpellSuppressionChance', 100));
    expect(runCalcDefence(poe1, setup).defence.effectiveHitPool).toBeGreaterThan(calculateBuild(poe1).defence.effectiveHitPool);
    for (const result of [base, spell, deflect]) for (const value of [result.effectiveHitPool, result.maxPhysHitTaken, result.maxEleHitTaken]) expect(Number.isFinite(value)).toBe(true);
  });

  it('uses the post-Energy-Blade Energy Shield pool for EHP and maximum hits', () => {
    const build = bare();
    build.items.helmet = { id: 'helmet', name: 'Synthetic Helmet', baseName: 'Synthetic Helmet', rarity: 'RARE', slotType: 'Helmet', quality: 0,
      localStatsPrecomputed: true, armourStats: { energyShield: 1000 }, implicits: [], explicits: [] };
    build.equipped.Helmet = 'helmet';
    const baseline = calculateBuild(build).defence;
    build.skills = [{ id: 'blade', label: 'Energy Blade', enabled: true, gems: [{ instanceId: 'blade', gemId: 'poe1_energyblade', enabled: true, level: 20, quality: 0 }] }];
    const blade = calculateBuild(build).defence;
    expect(blade.energyShield).toBeLessThan(baseline.energyShield);
    expect(blade.effectiveHitPool).toBeLessThan(baseline.effectiveHitPool);
    expect(blade.maxEleHitTaken).toBeLessThan(baseline.maxEleHitTaken);
    expect(blade.maxPhysHitTaken).toBeLessThan(baseline.maxPhysHitTaken);
  });
});
