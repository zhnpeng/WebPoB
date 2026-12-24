import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag } from '@webpob/core';
import { createEmptyBuild, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { calculateBuild } from '../engine.js';

const catalog: CompactGemsPayload = JSON.parse(
  readFileSync(new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8'),
);
const gems = new Map(catalog.gems.map(gem => [gem.id, gem]));
function gem(id: string) {
  const entry = gems.get(id);
  if (!entry) throw new Error(`Missing PoE 2 gem ${id}`);
  return entry;
}

describe('PoE 2 1.0.1 skill export (3e66e132)', () => {
  it('updates attack damage at the reference level and across skill parts', () => {
    expect(gem('poe2_cyclone')).toMatchObject({
      am: 72, ls: { 1: { am: 23 }, 20: { am: 72 } }, sdata: { BaseMultiplier: 0.72 },
    });
    expect(gem('poe2_cyclone').parts?.[0]).toMatchObject({ am: 72, sdata: { BaseMultiplier: 0.72 } });
    expect(gem('poe2_firetrap')).toMatchObject({ am: 449, ls: { 20: { am: 449 } }, sdata: { BaseMultiplier: 4.49 } });
    const world = gem('poe2_worldcutter');
    expect(world.am).toBe(333);
    expect(world.parts?.[0]).toMatchObject({ name: 'Strike', am: 333, sdata: { BaseMultiplier: 3.33 } });
    expect(world.parts?.[1]).toMatchObject({
      name: 'Blood-Enhanced', hit: false, am: 333, sdata: { BaseMultiplier: 3.33, PhysicalDot: 176.8667 },
      ls: { 1: { am: 92, sdata: { PhysicalDot: 3.0167 } } },
    });
    expect(gem('poe2_swordslash').parts?.[3]).toMatchObject({
      name: 'Sand Disk', am: 91, sdata: { BaseMultiplier: 0.91 },
    });
  });

  it('uses the new quality bonuses for Cobra Lash and Living Bomb', () => {
    expect(gem('poe2_cobralash').qmods).toEqual([{ n: 'DamageGainAsChaos', t: 'BASE', v: 1 }]);
    expect(gem('poe2_livingbombplayer').qmods).toEqual([
      { n: 'AilmentMagnitude', t: 'MORE', k: KeywordFlag.Ignite, v: 1.5 },
    ]);
  });

  it('updates movement and channel costs for every affected part', () => {
    for (const [id, penalty] of [['poe2_bladevortex', -35], ['poe2_incinerate', -50]] as const) {
      const skill = gem(id);
      for (const entry of [skill, ...skill.parts!]) {
        expect(entry.cmods).toContainEqual({ n: 'SkillMovementSpeed', t: 'MORE', v: penalty });
      }
    }
    const arctic = gem('poe2_arcticcyclone');
    for (const entry of [arctic, ...arctic.parts!]) {
      expect(entry.cmods).toContainEqual({ n: 'AttackSpeedScalesCost', t: 'FLAG', v: true });
    }
    expect(gem('poe2_geyser').cmods).not.toContainEqual(expect.objectContaining({ n: 'CanPerformSkillWhileMoving' }));
    expect(gem('poe2_reflection').ct).toBe(12);
  });

  it('retains the Blade Vortex durability and hit limits from both blade stat sets in act_int.lua', () => {
    const blades = gem('poe2_bladevortex').parts!.slice(1);
    expect(blades.map(part => part.name)).toEqual(['Blades', 'Enhanced Blades']);
    for (const part of blades) {
      expect(part.sdata).toMatchObject({ bladeDurabilityUseVsNormalAndMagic: -85, maxHitsPerBlade: 9 });
      expect(part.ls?.[1]?.sdata?.maxHitsPerBlade).toBe(6);
      expect(part.ls?.[40]?.sdata?.maxHitsPerBlade).toBe(12);
    }
  });

  it('keeps trap throws distinct from their triggered effects and adds the new part modifiers', () => {
    for (const name of ['shrapnel', 'fire', 'freezing', 'cluster', 'electrocution', 'null', 'poison', 'concussive']) {
      const trap = gem(`poe2_${name}trap`);
      expect(trap.stypes).toEqual(expect.arrayContaining(['ThrowsTrap', 'UsableWhileMoving', 'TriggersOtherSkill']));
      expect(trap.stypes).not.toContain('Triggered');
      expect(trap.astypes?.some(effect => effect.st.includes('TriggeredByTrap'))).toBe(true);
    }
    const concussive = gem('poe2_concussivetrap');
    expect(concussive.tags).toContain('projectile');
    expect(concussive.parts?.[2]).toMatchObject({
      idx: 3, name: 'Projectiles', projectile: true, sdata: { extraBaseProjectiles: 2 },
      cmods: expect.arrayContaining([{ n: 'ProjectileCount', t: 'BASE', v: 2 }]),
    });
    expect(gem('poe2_poisontrap').parts?.[1]?.cmods).toContainEqual({ n: 'EnemyIgniteChance', t: 'MORE', v: 100 });
    expect(gem('poe2_detonate').tags).toContain('spell');
    expect(gem('poe2_detonate').stypes).toContain('Spell');
    expect(gem('poe2_detonate').sdata?.radius).toBe(55);
  });

  it('keeps the support identities, restrictions and both Multitrap penalties', () => {
    expect(gem('poe2_multitrapsupport')).toMatchObject({
      reqTypes: ['ThrowsTrap', 'TriggeredByTrap'],
      st: ['Supported Skills throw 2 additional Traps', 'Supported Skills deal 20% less Damage',
        'Supported Skills have -1 Cooldown use'],
      cmods: [{ n: 'Damage', t: 'MORE', v: -20 }, { n: 'AdditionalCooldownUses', t: 'BASE', v: -1 }],
    });
    expect(gem('poe2_breakposturesupport')).toMatchObject({
      gid: 'Metadata/Items/Gems/SupportGemBreakPosture', reqTypes: ['Attack', 'Hit', 'AND'],
      altIds: expect.arrayContaining(['SupportDazedBreakPlayer', 'SkillGemDazedBreakSupport']),
      descZh: expect.stringMatching(/攻击/), descZhTw: expect.stringMatching(/攻擊/),
    });
    expect(gem('poe2_streamlinedroundssupport').sdata?.manaMultiplier).toBeUndefined();
  });

  it.each([
    ['poe2_armourpiercingrounds', 1, 7, 19],
    ['poe2_fragmentationrounds', 6, 42, 165],
    ['poe2_iceshards', 1, 6, 20],
    ['poe2_rapidshot', 1, 5, 15],
    ['poe2_shockburstshards', 6, 35, 113],
    ['poe2_galvanicrounds', 1, 7, 20],
  ] as const)('uses the new mana curve for %s and its secondary effects', (id, first, base, last) => {
    const skill = gem(id);
    expect(skill.mc).toBe(base);
    for (const entry of [skill, ...(skill.parts ?? []).filter(part => part.ls)]) {
      expect(entry.ls?.[1]?.mc).toBe(first);
      expect(entry.ls?.[40]?.mc).toBe(last);
    }
  });

  it('updates active and minion skill types', () => {
    for (const id of ['poe2_azmerianswarm', 'poe2_ravenousswarm']) {
      expect(gem(id).stypes).toContain('MinionsAreUndamagable');
    }
    expect(gem('poe2_skeletalsniper').mstypes).toContain('CreatesGasCloud');
    expect(gem('poe2_heartofice').stypes).toContain('Hit');
    expect(gem('poe2_stormhunt').stypes).toContain('Wolf');
    expect(gem('poe2_engulfindarkness').stypes).toContain('DoesNotBreakStealth');
  });
});

function offence(gemId: string, weaponType: 'Sword' | 'Dagger' | 'Trap' | null,
  { quality = 0, skillPart = 1, stageCount = 1, multitrap = false, mod = '' }: {
    quality?: number; skillPart?: number; stageCount?: number | undefined; multitrap?: boolean; mod?: string;
  } = {}) {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = '1_0';
  build.tree.allocatedNodeIds = [];
  if (weaponType) {
    build.items.w = {
      id: 'w', name: weaponType, baseName: weaponType, slotType: 'Weapon 1', rarity: 'NORMAL',
      quality: 0, implicits: [], explicits: [],
      weaponStats: {
        physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0,
        weaponType, twoHanded: weaponType === 'Sword',
      },
    };
    build.equipped['Weapon 1'] = 'w';
  }
  Object.assign(build.config, {
    enemyIsBoss: 'None', enemyLevel: 1, enemyArmour: 0, enemyEvasion: 0, enemyFireResist: 0, enemyChaosResist: 0,
    enemyShocked: false, shockValue: 0, customMods: `Hits cant be Evaded\nNever deal Critical Strikes\n${mod}`,
  });
  const group = build.skills[0]!;
  group.gems = [{ gemId, instanceId: 'skill', quality, level: 20, skillPart, ...(stageCount !== undefined ? { stageCount } : {}), enabled: true }];
  if (multitrap) group.gems.push({
    gemId: 'poe2_multitrapsupport', instanceId: 'support', quality: 0, level: 1, enabled: true,
  });
  return calculateBuild(build).offence;
}

describe('PoE 2 1.0.1 level 20 skills', () => {
  beforeAll(() => { registerGemsData('poe2', catalog); });

  it('scales Cyclone DPS and Fire Trap and Worldcutter hits from 100 physical damage', () => {
    const cyclone = offence('poe2_cyclone', 'Sword');
    expect(cyclone.averageHit).toBeCloseTo(72);
    expect(cyclone.hitDps).toBeCloseTo(72 * 3.3);
    expect(offence('poe2_firetrap', 'Trap').averageHit).toBeCloseTo(449);
    expect(offence('poe2_worldcutter', 'Sword').averageHit).toBeCloseTo(333);
    expect(offence('poe2_worldcutter', 'Sword', { stageCount: undefined }).averageHit).toBeCloseTo(333);
    expect(offence('poe2_worldcutter', 'Sword', { stageCount: 3 }).averageHit).toBeCloseTo(333 * 4);
  });

  it('gains 20% extra chaos from Cobra Lash quality without converting physical damage', () => {
    const base = offence('poe2_cobralash', 'Dagger');
    const quality = offence('poe2_cobralash', 'Dagger', { quality: 20 });
    expect(base.damageByType.Physical.average).toBeCloseTo(203);
    expect(base.damageByType.Chaos.average).toBe(0);
    expect(quality.damageByType.Physical).toEqual(base.damageByType.Physical);
    expect(quality.damageByType.Chaos.average).toBeCloseTo(base.averageHit * 0.2);
  });

  it('gives Living Bomb 30% more ignite damage at 20 quality without changing the hit', () => {
    const mod = '100% chance to Ignite';
    const base = offence('poe2_livingbombplayer', null, { mod });
    const quality = offence('poe2_livingbombplayer', null, { mod, quality: 20 });
    expect(base.igniteDps).toBeGreaterThan(0);
    expect(quality.averageHit).toBe(base.averageHit);
    expect(quality.igniteDps).toBeCloseTo(base.igniteDps * 1.3, 1);
  });

  it('applies 20% less damage and one fewer stored use to Fire Trap with Multitrap', () => {
    const base = offence('poe2_firetrap', 'Trap');
    const supported = offence('poe2_firetrap', 'Trap', { multitrap: true });
    expect(base.storedUses).toBe(2);
    expect(supported.storedUses).toBe(1);
    expect(supported.averageHit).toBeCloseTo(base.averageHit * 0.8);
  });

  it('scales only the projectile part of Concussive Trap with projectile damage', () => {
    const mod = '100% increased Projectile Damage';
    const base = offence('poe2_concussivetrap', 'Trap', { skillPart: 3 });
    const boosted = offence('poe2_concussivetrap', 'Trap', { skillPart: 3, mod });
    expect(base.averageHit).toBeCloseTo(290);
    expect(boosted.averageHit).toBeCloseTo(base.averageHit * 2);
    expect(offence('poe2_concussivetrap', 'Trap', { skillPart: 1, mod }).averageHit).toBeCloseTo(254);
  });
});
