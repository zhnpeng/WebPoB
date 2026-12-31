import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { importBuildFromCode } from '@webpob/codec';
import { hydrateCompactTree, registerBaseItems, registerGemsData, registerTreeData } from '@webpob/data';
import { deflateSync } from 'node:zlib';
import { isSkillGroupValidForActiveWeaponSet } from './skillGroupEligibility.js';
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

// Pounce's secondary mark requires a Talisman. Keep the observer on the
// same set so automatic weapon selection cannot swap away from the mark.
function markBuild(id: string) {
  const build = buildFor(id);
  build.items.talisman = { id: 'talisman', name: 'Familial Talisman', baseName: 'Familial Talisman',
    slotType: 'Weapon 1', rarity: 'NORMAL', quality: 0, implicits: [], explicits: [] };
  build.equipped['Weapon 1'] = 'talisman';
  // Perfect Strike in the original club benchmark cannot attack with a Talisman.
  build.skills[0]!.weaponSets = [1];
  build.skills[0]!.gems = [{ instanceId: 'observer', gemId: 'poe2_wolfshred', level: 20, quality: 0, enabled: true }];
  return build;
}

describe('PoE 2 Warrior damage mechanics', () => {
  it('scales the equipped weapon’s added damage with maximum Mana', () => {
    const build = buildFor('weapon_mana_damage');
    const cold = calculateBuild(build).offence.damageByType.Cold.average;
    build.config.customMods = '+200 to maximum Mana';
    expect(calculateBuild(build).offence.damageByType.Cold.average).toBeGreaterThan(cold);
  });

  it('keeps an active curse aura ahead of a competing Hex', () => {
    const build = buildFor('curse_aura_priority');
    const auraDps = calculateBuild(build).offence.totalDps;
    build.skills[1]!.enabled = false;
    expect(calculateBuild(build).offence.totalDps).toBeGreaterThan(auraDps);
  });

  it('uses the available mark slot for the highest-priority Mark', () => {
    const build = markBuild('mark_priority');
    const marked = calculateBuild(build);
    expect(marked.offence.offenceSummary?.dominantEnemyDamageTakenPct ?? 0).toBe(0);
    build.skills[1]!.enabled = false;
    expect(calculateBuild(build).offence.offenceSummary?.dominantEnemyDamageTakenPct).toBe(18);
  });

  it('accepts a detached mark only while no competing source is equipped', () => {
    const build = markBuild('mark_priority');
    const mark = build.skills[1]!;
    mark.gems[0]!.fromItem = true;
    expect(isSkillGroupValidForActiveWeaponSet(build, mark)).toBe(true);
    build.items.swap = { id: 'swap', name: 'Example', baseName: 'Wooden Club', slotType: 'Weapon 1 Swap',
      rarity: 'NORMAL', quality: 0, implicits: ["Grants Skill: Level 20 Sniper's Mark"], explicits: [] };
    build.equipped['Weapon 1 Swap'] = 'swap';
    expect(isSkillGroupValidForActiveWeaponSet(build, mark)).toBe(false);
  });

  it('applies a supported limit-exempt Hex alongside a regular Hex', () => {
    const build = buildFor('additional_hex');
    const both = calculateBuild(build).offence.totalDps;
    build.skills.flatMap((group) => group.gems).find((gem) => gem.gemId === 'poe2_elementalweakness')!.enabled = false;
    expect(calculateBuild(build).offence.totalDps).toBeLessThan(both);
  });

  it('uses the talisman weapon set to average a Ferocious Roar-triggered Infernal Cry', () => {
    const build = buildFor('warcry_cooldown_recovery');
    build.config.customMods = '';
    build.skills[1]!.gems.unshift({
      instanceId: 'roar', gemId: 'poe2_ferociousroar', enabled: true, level: 20, quality: 40,
    });
    build.items.talisman = {
      id: 'talisman', name: 'Familial Talisman', baseName: 'Familial Talisman', rarity: 'NORMAL',
      slotType: 'Weapon 1 Swap', quality: 0, implicits: [], explicits: [],
    };
    build.equipped['Weapon 1 Swap'] = 'talisman';
    const withTalisman = calculateBuild(build).offence.damageByType.Fire.average;
    delete build.equipped['Weapon 1 Swap'];
    expect(calculateBuild(build).offence.damageByType.Fire.average).toBeLessThan(withTalisman);
  });

  it('rounds Predator’s Mark effect before multiplying by the companion limit', () => {
    const build = markBuild('predators_mark_companion');
    const companion = build.skills.find((group) => group.gems.some((gem) => gem.gemId === 'poe2_hyenacackle'))!;
    companion.gems[0]!.fromItem = true;
    expect(isSkillGroupValidForActiveWeaponSet(build, companion)).toBe(true);
    expect(isSkillGroupValidForActiveWeaponSet(build, { ...companion, source: 'Item:missing' })).toBe(false);
    expect(calculateBuild(build).offence.offenceSummary?.dominantEnemyDamageTakenPct).toBe(24);
    build.config.customMods = '20% increased Effect of your Marks';
    expect(calculateBuild(build).offence.offenceSummary?.dominantEnemyDamageTakenPct).toBe(32);
    companion.enabled = false;
    expect(calculateBuild(build).offence.offenceSummary?.dominantEnemyDamageTakenPct ?? 0).toBe(0);
  });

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
