import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { importBuildFromCode } from '@webpob/codec';
import { hydrateCompactTree, registerBaseItems, registerGemsData, registerTreeData } from '@webpob/data';
import { deflateSync } from 'node:zlib';
import { calculateBuild } from './engine.js';

beforeAll(() => {
  const data = (file: string) => JSON.parse(fs.readFileSync(
    new URL(`../../../apps/web/public/data/${file}`, import.meta.url), 'utf8',
  ));
  registerBaseItems(data('poe2-bases.json'));
  registerGemsData('poe2', data('poe2-gems.json'));
  registerTreeData(hydrateCompactTree(data('poe2-tree-0_5.json')));
});

function buildFor(id: string) {
  const { snapshots } = JSON.parse(fs.readFileSync(
    new URL('../../../fixtures/oracle/snapshots.json', import.meta.url), 'utf8',
  )) as { snapshots: Array<{ id: string; xml: string }> };
  const fixture = snapshots.find((bench) => bench.id === `poe2_p95_warrior_${id}`)!;
  return importBuildFromCode(deflateSync(fixture.xml).toString('base64url')).build;
}

describe('PoE 2 Warrior damage mechanics', () => {
  it('rolls Lucky damage only while its enemy condition is satisfied', () => {
    const build = buildFor('lucky_low_life');
    const lucky = calculateBuild(build).offence.averageHit;
    build.config.rawInputs!.conditionEnemyLowLife = false;
    expect(lucky).toBeGreaterThan(calculateBuild(build).offence.averageHit);
  });

  it('reads Bloodbarrier damage from its equipped item roll', () => {
    const build = buildFor('bloodbarrier_roll');
    const out = calculateBuild(build);
    expect(out.offence.hitDps).toBe(0);
    expect(out.offence.totalDps).toBe(Math.ceil(out.defence.life * 0.55));
  });

  it('replaces the equipped shield base Block Chance', () => {
    const build = buildFor('shield_block_override');
    expect(calculateBuild(build).defence.blockChance).toBe(35);
    build.config.customMods = '';
    expect(calculateBuild(build).defence.blockChance).toBe(20);
  });

  it('scales an empowered cooldown-limited Slam with Infernal Cry', () => {
    const build = buildFor('cooldown_warcry');
    const empowered = calculateBuild(build).offence;
    build.skills[1]!.enabled = false;
    const unempowered = calculateBuild(build).offence;
    expect(empowered.speed).toBe(unempowered.speed);
    expect(empowered.averageHit).toBeGreaterThan(unempowered.averageHit);
  });

  it('uses the combined uptime for empowered increased damage', () => {
    const build = buildFor('ancestral_uptime');
    const withSupport = calculateBuild(build).offence.averageHit;
    build.skills[0]!.gems[1]!.enabled = false;
    expect(withSupport).toBeGreaterThan(calculateBuild(build).offence.averageHit);
  });

  it('applies parent gem levels and Warcry damage to Shield Wave', () => {
    const build = buildFor('shield_wave_levels');
    build.config.enemyArmour = 0;
    const boosted = calculateBuild(build).offence;
    expect(boosted.mainSkillLevel).toBe(23);
    expect(boosted.speed).toBe(0);
    build.config.customMods = '+3 to Level of all Melee Skills';
    expect(boosted.averageHit / calculateBuild(build).offence.averageHit).toBeCloseTo(1.3, 1);
  });

  it('adds global small passive effect to the jewel effect before truncating the grant', () => {
    const out = calculateBuild(buildFor('small_passive_warcry_grant'));
    const damage = out.breakdowns.find((row) => row.label === 'Physical Damage Scaling');
    expect(damage?.sources.some((source) =>
      source.source.startsWith('Radius Jewel (2491)') && source.value === 5,
    )).toBe(true);
  });

  it('migrates the legacy Artillery effect and honours the summoned totem count', () => {
    const build = buildFor('legacy_ballista');
    const migrated = calculateBuild(build).offence;
    expect(migrated.mainSkillName.en).toBe('Artillery');
    build.config.rawInputs!.TotemsSummoned = 1;
    expect(migrated.speed).toBeGreaterThan(calculateBuild(build).offence.speed);
  });
});
