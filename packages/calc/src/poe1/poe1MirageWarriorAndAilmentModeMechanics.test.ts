// Originally wave13Worker3Poe1Finish.test.ts.
import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, GemInstance, Item } from '@webpob/core';
import { createSamplePoe1Build, hydrateCompactTree, registerGemsData, registerTreeData } from '@webpob/data';
import { KeywordFlag, ModFlag } from '@webpob/core';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { computeAuthenticAilmentAndSkillDots } from '../skillActorRuntime.js';
import { calculateBuild } from '../engine.js';

function gem(gemId: string, quality = 0): GemInstance {
  return { instanceId: gemId, gemId, level: 20, quality, enabled: true };
}

function fixture(skill = 'poe1_groundslam', quality = 0, mods = ''): Build {
  const sample = createSamplePoe1Build();
  const weapon: Item = {
    id: 'synthetic-axe', name: 'Synthetic Axe', baseName: 'Vaal Axe', rarity: 'RARE',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Axe', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 2, critChance: 0 },
  };
  return {
    ...sample, classId: 'Marauder', ascendancyId: 'None',
    items: { [weapon.id]: weapon }, equipped: { 'Weapon 1': weapon.id },
    tree: { ...sample.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
    skills: [{ id: 'attack', label: 'Synthetic Attack', enabled: true, gems: [gem(skill, quality)] }],
    mainSkillGroupId: 'attack',
    config: { ...sample.config, enemyArmour: 0, enemyShocked: false,
      rawInputs: {}, customMods: `Your Hits can't be Evaded\n${mods}` },
  };
}

describe('Wave 13 Worker 3: PoE 1 ailment mode and mirage warriors', () => {
  beforeAll(() => {
    const data = new URL('../../../../apps/web/public/data/', import.meta.url);
    registerGemsData('poe1', JSON.parse(fs.readFileSync(new URL('poe1-gems.json', data), 'utf8')));
    registerTreeData(hydrateCompactTree(JSON.parse(fs.readFileSync(new URL('poe1-tree-3_30.json', data), 'utf8'))));
  });

  it('prevents noncritical bleeding in CRIT ailment mode without changing hit damage', () => {
    const build = fixture('poe1_groundslam', 0, '100% chance to cause Bleeding');
    const normal = calculateBuild(build).offence;
    expect(normal.bleedDps).toBeGreaterThan(0);
    build.config.rawInputs = { ailmentMode: 'CRIT' };
    const criticalOnly = calculateBuild(build).offence;
    expect(criticalOnly.bleedDps).toBe(0);
    expect(criticalOnly.hitDps).toBe(normal.hitDps);
    expect(criticalOnly.averageHit).toBe(normal.averageHit);
  });

  it('still permits critical bleeding in CRIT ailment mode', () => {
    const build = fixture('poe1_groundslam', 0, '100% chance to cause Bleeding');
    build.items['synthetic-axe']!.weaponStats!.critChance = 100;
    build.config.rawInputs = { ailmentMode: 'CRIT' };
    expect(calculateBuild(build).offence.bleedDps).toBeGreaterThan(0);
  });

  it('suppresses Ruthless for single-use mirages while preserving self-use hit and bleed bonuses', () => {
    const build = fixture('poe1_groundslam', 0, '100% chance to cause Bleeding');
    const normal = calculateBuild(build).offence;
    build.skills[0]!.gems.push(gem('poe1_supportruthless'));
    const ruthless = calculateBuild(build).offence;
    expect(ruthless.averageHit).toBeGreaterThan(normal.averageHit);
    expect(ruthless.bleedDps).toBeGreaterThan(normal.bleedDps!);
    build.skills[0]!.gems.push(gem('poe1_generalscry'));
    const mirageRuthless = calculateBuild(build).offence;
    build.skills[0]!.gems = build.skills[0]!.gems.filter((g) => g.gemId !== 'poe1_supportruthless');
    const mirage = calculateBuild(build).offence;
    expect(mirageRuthless.averageHit).toBe(mirage.averageHit);
    expect(mirageRuthless.bleedDps).toBe(mirage.bleedDps);
  });

  it.each([[1, 0.4], [18, 0.48], [20, 0.49], [21, 0.5], [40, 0.57]])(
    'reads the General’s Cry support damage table at level %i', (level, multiplier) => {
      const build = fixture();
      const selfHit = calculateBuild(build).offence.averageHit;
      build.skills[0]!.gems.push({ ...gem('poe1_generalscry'), level });
      expect(calculateBuild(build).offence.averageHit).toBeCloseTo(selfHit * multiplier, 1);
    },
  );

  it.each([0, 3, 4])('requires mirage uses to exceed the Ruthless period (%i uses)', (mirageUses) => {
    const db = new ModDB();
    db.setCondition('usedByMirage', true);
    db.addMods(parseModLine('100% chance to cause Bleeding', 'Synthetic', { game: 'poe1' }));
    for (const [name, value] of [['RuthlessBlowMaxCount', 3], ['RuthlessBlowAilmentMultiplier', 100]] as const) {
      db.addMod({ name, type: 'BASE', value, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    }
    const output = computeAuthenticAilmentAndSkillDots({ game: 'poe1', skillDb: db,
      enemyDb: new ModDB(), skillData: { mirageUses }, baseDamageByType: { Physical: 1000 },
      flags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
      keywordFlags: KeywordFlag.Attack | KeywordFlag.Hit, speed: 2 });
    expect(output.bleed.singleStackDps).toBeCloseTo(700 * (mirageUses > 3 ? 1.33 : 1), 5);
  });

  it('uses warcry recovery and caps mirage frequency at the attack time with upstream rounding', () => {
    const build = fixture();
    build.skills[0]!.gems.push(gem('poe1_generalscry'));
    const normal = calculateBuild(build).offence;
    // Five warriors, 3.003s cooldown, and a DPS MORE factor rounded to 0.33.
    expect(normal.totalDps).toBeCloseTo(normal.averageHit * 5 * 0.33, 1);
    build.config.customMods += '\n500% increased Warcry Cooldown Recovery Rate';
    const recovered = calculateBuild(build).offence;
    expect(recovered.totalDps).toBeGreaterThan(normal.totalDps);
    build.config.customMods += '\n80% less Attack Speed';
    const capped = calculateBuild(build).offence;
    expect(capped.totalDps).toBeCloseTo(capped.averageHit * 5 * capped.speed, 1);
    build.config.customMods += '\n500% increased Warcry Cooldown Recovery Rate';
    expect(calculateBuild(build).offence.totalDps).toBe(capped.totalDps);
  });
});
