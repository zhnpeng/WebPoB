import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type DamageType, type PassiveNode } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, registerTreeData } from '@webpob/data';
import { applyPreStatAscendancyMechanics } from './ascendancyMods.js';
import { calculateBuild } from './engine.js';
import { ModDB } from './modDb.js';
import { parseModLines } from './modParser.js';
import { computeAuthenticAilmentAndSkillDots } from './skillActorRuntime.js';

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
    db.addMods(parseModLines(node.stats, 'Tree: Pious Path'));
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

describe('Wave 8 Worker 2 — Shaper of Flames highest hit damage', () => {
  const igniteStats = [
    'Hits always Ignite', 'All Damage can Ignite',
    '25% more Damage with Ignites you inflict with Hits for which the highest Damage Type is Fire',
  ];

  function ignite(hitDamage: Partial<Record<DamageType, number>>, override?: boolean) {
    const skillDb = new ModDB();
    skillDb.addMods(parseModLines(igniteStats, 'Tree: Shaper of Flames'));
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
