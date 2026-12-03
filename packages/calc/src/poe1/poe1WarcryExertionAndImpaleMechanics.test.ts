// Originally wave8Worker3Poe1Melee.test.ts.
import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { type Build, type GemInstance, type Item } from '@webpob/core';
import { createSamplePoe1Build, hydrateCompactTree, registerGemsData, registerTreeData } from '@webpob/data';
import { calculateBuild } from '../engine.js';

const gem = (gemId: string, level = 20, quality = 0): GemInstance => ({
  instanceId: gemId, gemId, level, quality, enabled: true,
});

function meleeBuild(cries: GemInstance[][] = [], customMods = '', mode = 'AVG'): Build {
  const sample = createSamplePoe1Build();
  const weapon: Item = {
    id: 'test-axe', name: 'Synthetic Axe', baseName: 'Vaal Axe', rarity: 'RARE',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Axe', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 2, critChance: 0 },
  };
  return {
    ...sample, items: { [weapon.id]: weapon }, equipped: { 'Weapon 1': weapon.id },
    tree: { ...sample.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
    skills: [
      { id: 'attack', label: 'Ground Slam', enabled: true, gems: [gem('poe1_groundslam')] },
      ...cries.map((gems, i) => ({ id: `cry-${i}`, label: 'Warcry', enabled: true, gems })),
    ], mainSkillGroupId: 'attack',
    config: { ...sample.config, enemyArmour: 0, customMods: `Your Hits can't be Evaded\n${customMods}`, rawInputs: { warcryMode: mode } },
  };
}

describe('Wave 8 Worker 3: PoE 1 exertions and Master of Metal', () => {
  beforeAll(() => {
    const dataDir = new URL('../../../../apps/web/public/data/', import.meta.url);
    registerGemsData('poe1', JSON.parse(fs.readFileSync(new URL('poe1-gems.json', dataDir), 'utf8')));
    registerTreeData(hydrateCompactTree(JSON.parse(fs.readFileSync(new URL('poe1-tree-3_30.json', dataDir), 'utf8'))));
  });

  it('averages Intimidating Cry over two exerts and cooldown plus cast time; MAX exerts every hit', () => {
    const plain = calculateBuild(meleeBuild());
    const avg = calculateBuild(meleeBuild([[gem('poe1_intimidatingcry')]]));
    const max = calculateBuild(meleeBuild([[gem('poe1_intimidatingcry')]], '', 'MAX'));
    const uptime = 2 / (avg.offence.speed * (8.019 + 0.8 / 1.38));
    expect(avg.offence.averageHit / plain.offence.averageHit).toBeCloseTo(1 + uptime, 3);
    expect(max.offence.averageHit / plain.offence.averageHit).toBeCloseTo(2, 3);
    expect(max.offence.hitDps).toBeGreaterThan(max.offence.averageHit);
    expect(max.offence.totalDps).toBe(max.offence.averageHit);
    expect(avg.offence.totalDps).toBeGreaterThan(avg.offence.averageHit);
  });

  it('uses warcry quality and Autoexertion recovery, and removes the automated cast time', () => {
    const plain = calculateBuild(meleeBuild());
    const auto = calculateBuild(meleeBuild([[gem('poe1_intimidatingcry', 20, 20), gem('poe1_supportautoexertion', 20, 20)]]));
    const cooldown = Math.ceil(8 / (1 + (40 + 19 + 10) / 100) / .033) * .033;
    expect(auto.offence.averageHit / plain.offence.averageHit).toBeCloseTo(1 + 2 / (auto.offence.speed * cooldown), 3);
    const activeAuto = calculateBuild(meleeBuild([[gem('poe1_intimidatingcry', 20, 20), gem('poe1_autoexertion', 20, 20)]]));
    expect(activeAuto.offence.averageHit).toBe(auto.offence.averageHit);
  });

  it('uses socketed extra cooldown uses only for warcries in that item', () => {
    const build = meleeBuild([[gem('poe1_intimidatingcry')]]);
    const plain = calculateBuild(build);
    const helmet: Item = { id: 'test-helmet', name: 'Synthetic Helmet', baseName: 'Royal Burgonet', rarity: 'RARE', slotType: 'Helmet', quality: 0, implicits: [], explicits: ['Socketed Warcry Skills have +1 Cooldown Use'] };
    build.items[helmet.id] = helmet;
    build.equipped.Helmet = helmet.id;
    expect(calculateBuild(build).offence.averageHit).toBe(plain.offence.averageHit);
    build.skills[1]!.slot = 'Helmet';
    const socketed = calculateBuild(build);
    const uptime = 4 / (plain.offence.speed * (8 + 0.8 / 1.38));
    expect(socketed.offence.averageHit / calculateBuild(meleeBuild()).offence.averageHit).toBeCloseTo(1 + uptime, 3);
  });

  it('applies additional exerts before War Bringer doubles their count, capped at full uptime', () => {
    const plain = calculateBuild(meleeBuild());
    const modified = calculateBuild(meleeBuild([[gem('poe1_intimidatingcry')]], 'Warcries Exert 1 additional Attack\nWarcries Exert twice as many Attacks'));
    const uptime = Math.min(1, 6 / (modified.offence.speed * (8.019 + 0.8 / 1.38)));
    expect(modified.offence.averageHit / plain.offence.averageHit).toBeCloseTo(1 + uptime, 3);
    const capped = calculateBuild(meleeBuild([[gem('poe1_intimidatingcry')]], 'Warcries Exert 100 additional Attacks'));
    expect(capped.offence.averageHit / plain.offence.averageHit).toBeCloseTo(2, 3);
  });

  it('scales Rallying Cry by its own uptime while keeping the nearby-ally cap', () => {
    const plainBuild = meleeBuild([[gem('poe1_rallyingcry')]]);
    const plain = calculateBuild(plainBuild);
    const allies = calculateBuild({ ...plainBuild, config: { ...plainBuild.config, rawInputs: { multiplierNearbyAlly: 10 } } });
    const uptime = Math.min(1, 5 / (plain.offence.speed * (8.019 + 0.8 / 1.38)));
    const roundedMore = Math.round((1 + .25 * uptime) * 100) / 100;
    expect(allies.offence.averageHit / plain.offence.averageHit).toBeCloseTo(roundedMore, 3);
  });

  it('counts every applicable warcry for Overexertion, including the first one', () => {
    const build = meleeBuild([[gem('poe1_intimidatingcry')]], '', 'MAX');
    const plain = calculateBuild(build);
    build.skills[0]!.gems.push(gem('poe1_supportoverexertion'));
    const exerted = calculateBuild(build);
    // PoB rounds the combined Damage MORE bucket to the nearest percent.
    expect(exerted.offence.averageHit / plain.offence.averageHit).toBeCloseTo(1.25, 3);
  });

  it('applies generic exertion damage to ailments as well as hits', () => {
    const build = meleeBuild([[gem('poe1_seismiccry')]], '100% chance to cause Bleeding on Hit', 'MAX');
    const plain = calculateBuild(build);
    build.skills[0]!.gems.push(gem('poe1_supportoverexertion'));
    const supported = calculateBuild(build);
    expect(plain.offence.bleedDps).toBeGreaterThan(0);
    expect(supported.offence.bleedDps / plain.offence.bleedDps).toBeCloseTo(1.25, 3);
  });

  it('scales generic exertion damage by maximum uptime and Overexertion by summed uptimes', () => {
    const build = meleeBuild([[gem('poe1_intimidatingcry')], [gem('poe1_seismiccry')]]);
    const plain = calculateBuild(build);
    build.skills[0]!.gems.push(gem('poe1_supportoverexertion'));
    const supported = calculateBuild(build);
    const cycle = 8.019 + 0.8 / 1.38;
    const maxUptime = Math.min(1, 6 / (plain.offence.speed * cycle));
    const sumUptimes = maxUptime + Math.min(1, 2 / (plain.offence.speed * cycle));
    const roundedMore = Math.round((1 + .14 * maxUptime) * (1 + .1 * sumUptimes) * 100) / 100;
    expect(supported.offence.averageHit / plain.offence.averageHit).toBeCloseTo(roundedMore, 3);
  });

  it('ignores Seismic Cry on non-slam attacks and cannot exert channelling attacks', () => {
    for (const skill of ['poe1_heavystrike', 'poe1_cyclone']) {
      const plain = meleeBuild();
      plain.skills[0]!.gems = [gem(skill), gem('poe1_supportoverexertion')];
      const withCry = { ...plain, skills: [...plain.skills, ...meleeBuild([[gem('poe1_seismiccry')]]).skills.slice(1)] };
      expect(calculateBuild(withCry).offence.averageHit).toBe(calculateBuild(plain).offence.averageHit);
    }
  });

  it('adds Master of Metal physical damage once, matching six stacks of explicit added damage', () => {
    const build = meleeBuild([], '100% chance to Impale Enemies on Hit with Attacks');
    build.tree.allocatedNodeIds = [13374];
    const champion = calculateBuild(build);
    const explicit = calculateBuild(meleeBuild([], '100% chance to Impale Enemies on Hit with Attacks\nImpales you inflict last 1 additional Hit\nAdds 36 to 72 Physical Damage to Attacks'));
    expect(champion.offence.averageHit).toBeCloseTo(explicit.offence.averageHit, 1);
    expect(champion.offence.totalDps).toBeCloseTo(explicit.offence.totalDps, 1);
  });

  it('applies Ruthless to bleeding once using the upstream rounded 33% blow chance', () => {
    const build = meleeBuild([], '100% chance to cause Bleeding');
    const plain = calculateBuild(build);
    build.skills[0]!.gems.push(gem('poe1_supportruthless'));
    const ruthless = calculateBuild(build);
    expect(plain.offence.bleedDps).toBeGreaterThan(0);
    expect(ruthless.offence.bleedDps / plain.offence.bleedDps).toBeCloseTo(1 + .33 * .98, 3);
  });

  it('uses Fist of War cooldown uptime in AVG and the full ancestral boost in MAX', () => {
    const plainBuild = meleeBuild([], '100% chance to cause Bleeding');
    const plain = calculateBuild(plainBuild);
    const supportedBuild = meleeBuild([], '100% chance to cause Bleeding');
    supportedBuild.skills[0]!.gems.push(gem('poe1_supportfistofwar'));
    const avg = calculateBuild(supportedBuild);
    const max = calculateBuild({ ...supportedBuild, config: { ...supportedBuild.config, rawInputs: { warcryMode: 'MAX' } } });
    const expectedAverage = 1 + .98 * Math.min(1, 1 / (plain.offence.speed * 1.8));
    expect(avg.offence.averageHit / plain.offence.averageHit).toBeCloseTo(expectedAverage, 3);
    expect(max.offence.averageHit / plain.offence.averageHit).toBeCloseTo(1.98, 3);
    expect(max.offence.bleedDps / plain.offence.bleedDps).toBeCloseTo(1.98, 3);
  });

  it('honors the PoE 1 BleedingFaster alias without applying the faster rate twice', () => {
    const plain = calculateBuild(meleeBuild([], '100% chance to cause Bleeding'));
    const faster = calculateBuild(meleeBuild([], '100% chance to cause Bleeding\nBleeding you inflict deals Damage 20% Faster'));
    expect(faster.offence.bleedDps / plain.offence.bleedDps).toBeCloseTo(1.2, 3);
    expect(faster.offence.averageHit).toBe(plain.offence.averageHit);
  });

  it('honors BleedingDuration when calculating unsaturated Crimson Dance stacks', () => {
    const build = meleeBuild([], '10% chance to cause Bleeding');
    build.tree.allocatedNodeIds = [17818];
    const plain = calculateBuild(build);
    const longer = calculateBuild({ ...build, config: { ...build.config, customMods: `${build.config.customMods}\n50% increased Bleeding Duration on Enemies` } });
    expect(plain.offence.bleedDps).toBeGreaterThan(0);
    expect(longer.offence.bleedDps / plain.offence.bleedDps).toBeCloseTo(1.5, 3);
  });

  it('keeps typed weapon hit damage separate from the matching ailment passive', () => {
    const bleed = '100% chance to cause Bleeding';
    const plain = calculateBuild(meleeBuild([], bleed));
    const hitOnly = calculateBuild(meleeBuild([], `${bleed}\n100% increased Physical Damage with Axes`));
    const ailmentOnly = calculateBuild(meleeBuild([], `${bleed}\nAxe Attacks deal 100% increased Damage with Ailments`));
    const both = calculateBuild(meleeBuild([], `${bleed}\n100% increased Physical Damage with Axes\nAxe Attacks deal 100% increased Damage with Ailments`));
    expect(hitOnly.offence.averageHit).toBeGreaterThan(plain.offence.averageHit * 1.5);
    expect(hitOnly.offence.bleedDps).toBe(plain.offence.bleedDps);
    expect(ailmentOnly.offence.averageHit).toBe(plain.offence.averageHit);
    expect(ailmentOnly.offence.bleedDps / plain.offence.bleedDps).toBeCloseTo(2, 3);
    expect(both.offence.averageHit).toBe(hitOnly.offence.averageHit);
    expect(both.offence.bleedDps).toBe(ailmentOnly.offence.bleedDps);
  });

  it('preserves explicit Hits and Ailments scope for two-handed melee passives', () => {
    const bleed = '100% chance to cause Bleeding';
    const plain = calculateBuild(meleeBuild([], bleed));
    const combined = calculateBuild(meleeBuild([], `${bleed}\nAttacks with Two Handed Melee Weapons deal 100% increased Damage with Hits and Ailments`));
    expect(combined.offence.averageHit).toBeGreaterThan(plain.offence.averageHit * 1.5);
    expect(combined.offence.bleedDps / plain.offence.bleedDps).toBeCloseTo(2, 3);
  });

  it('requires the configured Lifetap buff for the support damage bonus', () => {
    const build = meleeBuild([], '100% chance to cause Bleeding');
    const plain = calculateBuild(build);
    build.skills[0]!.gems.push(gem('poe1_supportlifetap'));
    const unbuffed = calculateBuild(build);
    const buffed = calculateBuild({ ...build, config: { ...build.config, rawInputs: { buffLifetap: true } } });
    expect(unbuffed.offence.averageHit).toBe(plain.offence.averageHit);
    expect(unbuffed.offence.bleedDps).toBe(plain.offence.bleedDps);
    expect(buffed.offence.averageHit / plain.offence.averageHit).toBeCloseTo(1.19, 3);
    expect(buffed.offence.bleedDps / plain.offence.bleedDps).toBeCloseTo(1.19, 3);
  });

  it('applies enabled Phase Run to melee hits without increasing bleeding', () => {
    const build = meleeBuild([[gem('poe1_phaserun', 10)]], '100% chance to cause Bleeding');
    const buffed = calculateBuild(build);
    build.skills[1]!.gems[0]!.enabled = false;
    const plain = calculateBuild(build);
    expect(buffed.offence.averageHit / plain.offence.averageHit).toBeCloseTo(1.25, 3);
    expect(buffed.offence.bleedDps).toBe(plain.offence.bleedDps);
    build.skills[1]!.gems[0]!.enabled = true;
    build.skills[1]!.gems[0]!.enableGlobal1 = false;
    expect(calculateBuild(build).offence.averageHit).toBe(plain.offence.averageHit);
    build.skills[1]!.gems[0]!.enableGlobal1 = true;
    build.skills[1]!.weaponSets = [2];
    expect(calculateBuild(build).offence.averageHit).toBe(plain.offence.averageHit);
  });

  it('averages the chance to ignore physical reduction and honors MIN/MAX modes', () => {
    const build = meleeBuild([], '100% chance to cause Bleeding');
    build.config.enemyArmour = 100000;
    const plain = calculateBuild(build);
    const chanceBuild = { ...build, config: { ...build.config, customMods: `${build.config.customMods}\nHits have 50% chance to ignore Enemy Physical Damage Reduction` } };
    const average = calculateBuild(chanceBuild);
    const max = calculateBuild({ ...chanceBuild, config: { ...chanceBuild.config, rawInputs: { ChanceToIgnoreEnemyPhysicalDamageReductionMode: 'MAX' } } });
    const min = calculateBuild({ ...chanceBuild, config: { ...chanceBuild.config, rawInputs: { ChanceToIgnoreEnemyPhysicalDamageReductionMode: 'MIN' } } });
    expect(average.offence.averageHit / plain.offence.averageHit).toBeCloseTo(2.5, 3);
    expect(max.offence.averageHit / plain.offence.averageHit).toBeCloseTo(4, 3);
    expect(min.offence.averageHit).toBe(plain.offence.averageHit);
    expect(average.offence.bleedDps).toBe(plain.offence.bleedDps);
  });

  it('evaluates armour against the boosted Fist of War hit', () => {
    const build = meleeBuild([], '', 'MAX');
    build.config.enemyArmour = 1000;
    build.config.enemyShocked = false;
    const plain = calculateBuild(build);
    build.skills[0]!.gems.push(gem('poe1_supportfistofwar'));
    const boosted = calculateBuild(build);
    // A stronger hit is reduced less by armour, so the gain exceeds the
    // nominal 98% boost that would result from multiplying after mitigation.
    expect(boosted.offence.averageHit).toBeGreaterThan(plain.offence.averageHit * 1.98);
    const unarmoured = calculateBuild({ ...build, config: { ...build.config, enemyArmour: 0 } });
    const expected = unarmoured.offence.averageHit * (1 - 1000 / (1000 + 5 * unarmoured.offence.averageHit));
    expect(boosted.offence.averageHit).toBeCloseTo(expected, 1);
  });
});
