import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, GemInstance } from '@webpob/core';
import { createSamplePoe2Build, getGemById, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { calculateBuild } from '../engine.js';

const payload = JSON.parse(fs.readFileSync(
  new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8',
)) as CompactGemsPayload;

beforeAll(() => registerGemsData('poe2', payload));

function gem(id: string, level = 20, quality = 0): GemInstance {
  return { instanceId: id, gemId: id, level, quality, enabled: true };
}

function buildFor(skill = 'poe2_spark', support = 'poe2_lightningpenetrationsupport'): Build {
  const sample = createSamplePoe2Build();
  return {
    ...sample, classId: 'Sorceress', ascendancyId: '', level: 90, items: {}, equipped: {},
    tree: { ...sample.tree, treeVersion: '1_0', allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
    skills: [
      { id: 'main', label: 'Spell', enabled: true, gems: [gem(skill), gem(support, 1)] },
      { id: 'archmage', label: 'Archmage', enabled: true, gems: [gem('poe2_archmage')] },
    ],
    mainSkillGroupId: 'main',
    config: { ...sample.config, enemyIsBoss: 'None', enemyShocked: false,
      customMods: '+3000 to maximum Mana\n+100 to Spirit' },
  };
}

describe('PoE 2 v0.25.0 Archmage base Mana cost (#2697)', () => {
  // Exact ManaCost outputs were verified with upstream 9a094f8 LuaJIT and the 1_0 tree.
  // Lightning Penetration is 120%; Dialla's Desire is 90% and raises Spark to level 21.
  it('multiplies the added base cost by a 120% support multiplier', () => {
    const build = buildFor();
    expect(getGemById('poe2', 'poe2_lightningpenetrationsupport')!.skillData?.manaMultiplier).toBe(20);
    const out = calculateBuild(build);
    expect(out.defence.mana).toBe(3591);
    expect(out.offence.manaCost).toBe(331);
    // PercentStat rounds the percentage-of-Mana contribution up before cost scaling.
    expect(out.offence.manaCost).toBe(Math.floor((56 + Math.ceil(3591 * 0.061)) * 1.2));
    // Before #2697 the support multiplied only Spark's own base cost: 287 Mana.
    const oldCost = Math.floor(56 * 1.2) + Math.ceil(3591 * 0.061);
    expect(oldCost).toBe(287);
    expect(out.offence.manaCost).toBeGreaterThan(oldCost);
    build.skills[1]!.enabled = false;
    expect(calculateBuild(build).offence.manaCost).toBe(67);
  });

  it('reduces the added base cost with a 90% support multiplier', () => {
    const build = buildFor('poe2_spark', 'poe2_diallasdesiresupport');
    expect(getGemById('poe2', 'poe2_diallasdesiresupport')!.skillData?.manaMultiplier).toBe(-10);
    const out = calculateBuild(build);
    expect(out.defence.mana).toBe(3591);
    expect(out.offence.manaCost).toBe(253);
    expect(out.offence.manaCost).toBe(Math.floor((62 + Math.ceil(3591 * 0.061)) * 0.9));
    expect(out.offence.manaCost).toBeLessThan(Math.floor(62 * 0.9) + Math.ceil(3591 * 0.061));
    build.skills[1]!.enabled = false;
    expect(calculateBuild(build).offence.manaCost).toBe(55);
  });

  it.each([
    ['13% increased Mana Cost of Skills', 374],
    ['13% reduced Mana Cost of Skills', 288],
  ])('rounds the support-adjusted base before applying %s', (modifier, expected) => {
    const build = buildFor();
    build.config.customMods += `\n${modifier}`;
    expect(calculateBuild(build).offence.manaCost).toBe(expected);
  });

  it('does not add Mana cost or lightning damage to a channelling spell', () => {
    const build = buildFor('poe2_flameblast');
    expect(getGemById('poe2', 'poe2_flameblast')!.skillTypes).toContain('Channel');
    const enabled = calculateBuild(build).offence;
    build.skills[1]!.enabled = false;
    const disabled = calculateBuild(build).offence;
    expect(enabled.manaCost).toBe(0);
    expect(enabled.manaCost).toBe(disabled.manaCost);
    expect(enabled.damageByType.Lightning).toEqual({ min: 0, max: 0, average: 0 });
    expect(enabled.damageByType).toEqual(disabled.damageByType);
  });

  it('applies Gemling Q20 as another 2% of maximum Mana before support multiplication', () => {
    const build = buildFor();
    build.classId = 'Mercenary';
    build.skills[1]!.gems[0]!.quality = 20;
    const normal = calculateBuild(build);
    // Isolate the semantic flag; the LuaJIT control allocates Advanced Thaumaturgy
    // and its two +2 quality travel nodes, with Q16 Archmage for the same effective Q20.
    build.config.customMods += '\nGem Quality grants Socketed Skills an additional effect';
    const alternate = calculateBuild(build);
    expect(alternate.defence.mana).toBe(3574);
    expect(normal.offence.manaCost).toBe(330);
    expect(alternate.offence.manaCost).toBe(415);
    expect(alternate.offence.manaCost).toBe(Math.floor((56 + Math.ceil(3574 * (0.061 + 0.02))) * 1.2));
    expect(alternate.offence.damageByType.Lightning.average).toBeGreaterThan(normal.offence.damageByType.Lightning.average);
  });

  it('excludes channelling spells from both Gemling alternate-quality bonuses', () => {
    const build = buildFor('poe2_flameblast');
    build.classId = 'Mercenary';
    build.skills[1]!.gems[0]!.quality = 20;
    build.config.customMods += '\nGem Quality grants Socketed Skills an additional effect';
    const enabled = calculateBuild(build).offence;
    build.skills[1]!.enabled = false;
    const disabled = calculateBuild(build).offence;
    expect(enabled.manaCost).toBe(0);
    expect(enabled.manaCost).toBe(disabled.manaCost);
    expect(enabled.damageByType.Lightning).toEqual({ min: 0, max: 0, average: 0 });
    expect(enabled.damageByType).toEqual(disabled.damageByType);
  });

  it('uses ManaCostBase throughout the Archmage compact data contract at levels 1–40', () => {
    const archmage = payload.gems.find((entry) => entry.id === 'poe2_archmage')!;
    expect(archmage).toBeDefined();
    expect(JSON.stringify(archmage)).not.toContain('ManaCostNoMult');
    // Level 20 inherits top-level cmods in the delta-compressed data contract.
    for (const mods of [archmage.cmods, ...Array.from({ length: 40 }, (_, index) =>
      archmage.ls?.[String(index + 1)]?.cmods ?? archmage.cmods)]) {
      const cost = mods?.find((mod) => mod.n === 'ManaCostBase');
      expect(cost).toMatchObject({ t: 'BASE', tg: 'player' });
      expect(cost!.tags).toEqual([
        { neg: true, skillType: 'Channel', type: 'SkillType' },
        { skillType: 'Spell', type: 'SkillType' },
        { type: 'PercentStat', stat: 'Mana', percent: 1 },
      ]);
    }
  });
});
