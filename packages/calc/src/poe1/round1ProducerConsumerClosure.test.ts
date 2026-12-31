import { readFileSync } from 'node:fs';
import type { Build, EquipmentSlotId, GameId, Item } from '@webpob/core';
import { createSamplePoe1Build, createSamplePoe2Build, registerGemsData } from '@webpob/data';
import { beforeAll, describe, expect, it } from 'vitest';
import { calculateBuild } from '../engine.js';

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    const gems = new URL(`../../../../apps/web/public/data/${game}-gems.json`, import.meta.url);
    registerGemsData(game, JSON.parse(readFileSync(gems, 'utf8')));
  }
});

function fixture(game: GameId = 'poe1', gemId = game === 'poe1' ? 'poe1_arc' : 'poe2_spark'): Build {
  const sample = game === 'poe1' ? createSamplePoe1Build() : createSamplePoe2Build();
  return {
    ...sample,
    level: 20,
    bandit: 'None',
    ascendancyId: 'None',
    tree: { ...sample.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
    items: {},
    equipped: {},
    mainSkillGroupId: 'main',
    skills: [{
      id: 'main', label: 'Main', enabled: true,
      gems: [{ instanceId: 'main-gem', gemId, level: 1, quality: 0, enabled: true }],
    }],
    config: {
      ...sample.config, enemyIsBoss: 'None', enemyArmour: 0, enemyShocked: false, shockValue: 0,
      usePowerCharges: false, useFrenzyCharges: false, useEnduranceCharges: false, rawInputs: {},
    },
  };
}

function equip(build: Build, slot: EquipmentSlotId, properties: Partial<Item>): void {
  const item: Item = {
    id: slot, slotType: slot, name: 'Synthetic Item', baseName: 'Synthetic Base',
    rarity: 'RARE', implicits: [], explicits: [], quality: 0, ...properties,
  };
  build.items[item.id] = item;
  build.equipped[slot] = item.id;
}

function attackFixture(): Build {
  const build = fixture('poe1', 'poe1_groundslam');
  equip(build, 'Weapon 1', {
    weaponStats: { weaponType: 'Axe', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 2, critChance: 0 },
  });
  build.config.customMods = "Your Hits can't be Evaded\n+1200 to Armour\n+1000 to Evasion Rating";
  return build;
}

function withMods(build: Build, ...lines: string[]) {
  return calculateBuild({
    ...build,
    config: { ...build.config, customMods: [build.config.customMods, ...lines].filter(Boolean).join('\n') },
  });
}

describe('Round 1 calculation producer and consumer closure', () => {
  it('applies Choir of the Storm Mana and Critical Strike Chance once', () => {
    const build = fixture();
    build.config.customMods = '+175% to Lightning Resistance';
    const plain = calculateBuild(build);
    const expected = withMods(build, '40% increased maximum Mana', '40% increased Critical Strike Chance');
    expect(expected.defence.mana).toBeGreaterThan(plain.defence.mana);
    expect(expected.offence.critChance).toBeGreaterThan(plain.offence.critChance);
    expect(withMods(build, 'Maximum Mana is increased by Overcapped Lightning Resistance').defence.mana).toBe(expected.defence.mana);
    const paired = withMods(build, 'Maximum Mana is increased by Overcapped Lightning Resistance and Critical Strike Chance is increased by Overcapped Lightning Resistance');
    expect(paired.defence.mana).toBe(expected.defence.mana);
    expect(paired.offence.critChance).toBe(expected.offence.critChance);
    equip(build, 'Amulet', {
      name: 'Choir of the Storm', rarity: 'UNIQUE',
      explicits: ['Maximum Mana is increased by Overcapped Lightning Resistance (%)',
        'Critical Strike Chance is increased by Overcapped Lightning Resistance'],
    });
    const equipped = calculateBuild(build);
    expect(equipped.defence.mana).toBe(expected.defence.mana);
    expect(equipped.offence.critChance).toBe(expected.offence.critChance);
    expect(withMods(build, 'Mana is increased by 50% of Overcapped Lightning Resistance').defence.mana)
      .toBe(withMods(fixture(), '20% increased maximum Mana').defence.mana);
    // Foulborn Choir of the Storm: "Mana is increased by 1% per 4% Overcapped Lightning Resistance"
    const foulborn100 = fixture();
    foulborn100.config.customMods = '+235% to Lightning Resistance';
    equip(foulborn100, 'Amulet', {
      name: 'Foulborn Choir of the Storm', rarity: 'UNIQUE',
      explicits: ['Mana is increased by 1% per 4% Overcapped Lightning Resistance'],
    });
    expect(calculateBuild(foulborn100).defence.mana)
      .toBe(withMods(fixture(), '25% increased maximum Mana').defence.mana);
    const foulborn11 = fixture();
    foulborn11.config.customMods = '+146% to Lightning Resistance';
    equip(foulborn11, 'Amulet', {
      name: 'Foulborn Choir of the Storm', rarity: 'UNIQUE',
      explicits: ['Mana is increased by 1% per 4% Overcapped Lightning Resistance'],
    });
    expect(calculateBuild(foulborn11).defence.mana)
      .toBe(withMods(fixture(), '2% increased maximum Mana').defence.mana);
  });

  it('scales Energy Shield by effective capped Spell Block or whole 5% steps', () => {
    const build = fixture();
    build.config.customMods = '+100 to maximum Energy Shield\n+83% chance to Block Spell Damage';
    const plain = calculateBuild(build).defence;
    expect(plain.spellBlockChance).toBe(75);
    expect(withMods(build, 'Maximum Energy Shield is increased by Chance to Block Spell Damage').defence.energyShield)
      .toBe(plain.energyShield + 75);
    equip(build, 'Weapon 2', { name: 'Magna Eclipsis', rarity: 'UNIQUE',
      explicits: ['1% increased Maximum Energy Shield per 5% Chance to Block Spell Damage'] });
    expect(calculateBuild(build).defence.energyShield).toBe(plain.energyShield + 15);
  });

  it('sets maximum Frenzy and Endurance Charges with semantic equality flags', () => {
    const build = fixture();
    build.config.customMods = '+2 to Maximum Power Charges\n+1 to Maximum Frenzy Charges';
    const frenzyEqualsPower = 'Your Maximum Frenzy Charges is equal to your Maximum Power Charges';
    const enduranceEqualsFrenzy = 'Your Maximum Endurance Charges is equal to your Maximum Frenzy Charges';
    expect(calculateBuild(build).defence).toMatchObject({ maxPowerCharges: 5, maxFrenzyCharges: 4, maxEnduranceCharges: 3 });
    expect(withMods(build, enduranceEqualsFrenzy).defence.maxEnduranceCharges).toBe(4);
    expect(withMods(build, frenzyEqualsPower, enduranceEqualsFrenzy).defence)
      .toMatchObject({ maxPowerCharges: 5, maxFrenzyCharges: 5, maxEnduranceCharges: 5 });
    equip(build, 'Amulet', { name: 'Badge of the Brotherhood', rarity: 'UNIQUE', explicits: [frenzyEqualsPower] });
    expect(withMods(build, enduranceEqualsFrenzy).defence)
      .toMatchObject({ maxPowerCharges: 5, maxFrenzyCharges: 5, maxEnduranceCharges: 5 });
  });

  it('counts Perseverance once whether the line is custom or equipped', () => {
    const build = attackFixture();
    const plain = calculateBuild(build);
    const inc = 7 * Math.floor(Math.min(plain.defence.armour, plain.defence.evasion) / 200);
    const line = '7% increased Attack Damage per 200 of the lowest of Armour and Evasion Rating';
    const expected = withMods(build, `${inc}% increased Attack Damage`).offence.averageHit;
    expect(expected).toBeGreaterThan(plain.offence.averageHit);
    expect(withMods(build, line).offence.averageHit).toBe(expected);
    equip(build, 'Belt', { name: 'Perseverance', rarity: 'UNIQUE', explicits: [line] });
    expect(calculateBuild(build).offence.averageHit).toBe(expected);
  });

  it('publishes the shared lowest Armour and Evasion alias', () => {
    const build = fixture('poe2');
    build.config.customMods = '+700 to Armour\n+500 to Evasion Rating';
    const plain = calculateBuild(build);
    const delta = 3 * Math.floor(Math.min(plain.defence.armour, plain.defence.evasion) / 100);
    expect(delta).toBeGreaterThan(0);
    expect(withMods(build, '3% increased Damage per 100 of the lowest of Armour and Evasion').offence.averageHit)
      .toBe(withMods(build, `${delta}% increased Damage`).offence.averageHit);
  });

  it('evaluates total attributes and all supported lowest Strength/Intelligence phrasings', () => {
    const build = fixture();
    build.config.customMods = '+70 to Strength\n+50 to Dexterity\n+160 to Intelligence';
    const plain = calculateBuild(build).defence;
    const totalDelta = 2 * Math.floor((plain.str + plain.dex + plain.int) / 10);
    const lowestDelta = 3 * Math.floor(Math.min(plain.str, plain.int) / 10);
    expect(totalDelta).toBeGreaterThan(0);
    expect(lowestDelta).toBeGreaterThan(0);
    expect(withMods(build, '+2 to maximum Mana per 10 Total Attributes').defence.mana).toBe(plain.mana + totalDelta);
    for (const suffix of ['Strength or Intelligence, whichever is lower', 'of lowest of Strength and Intelligence',
      'of the lowest of Strength and Intelligence']) {
      expect(withMods(build, `+3 to maximum Mana per 10 ${suffix}`).defence.mana).toBe(plain.mana + lowestDelta);
    }
  });

  it('sums local Armour across all equipped armour slots including the shield', () => {
    const build = fixture('poe2');
    equip(build, 'Body Armour', { armourStats: { armour: 200 } });
    equip(build, 'Helmet', { armourStats: { armour: 100 } });
    equip(build, 'Gloves', { armourStats: { armour: 100 } });
    equip(build, 'Boots', { armourStats: { armour: 100 } });
    equip(build, 'Weapon 2', { armourStats: { armour: 200, blockChance: 20 } });
    build.config.customMods = '+400 to Armour\n100% increased Armour';
    const plain = calculateBuild(build).defence;
    const expected = withMods(build, '+14 to maximum Mana').defence.mana;
    expect(expected).toBeGreaterThan(plain.mana);
    expect(withMods(build, '+2 to maximum Mana per 100 total Item Armour on Equipped Armour Items').defence.mana)
      .toBe(expected);
  });

  it('derives missing Energy Shield from configured state and prioritizes a valid override', () => {
    const build = fixture('poe2');
    build.config.customMods = '+200 to maximum Energy Shield';
    const plain = calculateBuild(build);
    const line = '5% increased Damage per 10 missing Energy Shield';
    expect(withMods(build, line).offence.averageHit).toBe(plain.offence.averageHit);
    const cases = [
      [{ conditionNoEnergyShield: true }, plain.defence.energyShield],
      [{ conditionZeroEnergyShield: true }, plain.defence.energyShield],
      [{ conditionLowEnergyShield: true, multiplierMissingEnergyShield: -1 }, Math.round(0.65 * plain.defence.energyShield)],
      [{ conditionNoEnergyShield: true, multiplierMissingEnergyShield: 45 }, 45],
      [{ conditionNoEnergyShield: true, multiplierMissingEnergyShield: 0 }, 0],
    ] as const;
    for (const [rawInputs, missing] of cases) {
      build.config.rawInputs = { ...rawInputs };
      expect(withMods(build, line).offence.averageHit)
        .toBe(withMods(build, `${5 * Math.floor(missing / 10)}% increased Damage`).offence.averageHit);
    }
  });

  it('uses the active main hand’s quality and the configured projectile pierce count', () => {
    const build = fixture('poe2');
    equip(build, 'Weapon 1', { quality: 5 });
    equip(build, 'Weapon 1 Swap', { quality: 20 });
    build.activeWeaponSet = 2;
    const plain = calculateBuild(build);
    expect(withMods(build, '+2 to maximum Mana per 5% Quality').defence.mana).toBe(plain.defence.mana + 8);
    const pierced = 'Projectiles Pierce 4 additional Targets\nProjectiles deal 10% increased Damage for each time they have pierced';
    expect(withMods(build, pierced).offence.averageHit).toBe(plain.offence.averageHit);
    build.config.rawInputs = { skillPierceCount: 3 };
    expect(withMods(build, pierced).offence.averageHit).toBe(withMods(build, '30% increased Projectile Damage').offence.averageHit);
    build.config.rawInputs = { skillPierceCount: 9 };
    expect(withMods(build, pierced).offence.averageHit).toBe(withMods(build, '40% increased Projectile Damage').offence.averageHit);
  });

  it.each(['Recoup Energy Shield instead of Life', 'Damage taken Recouped as Life is instead Recouped as Energy Shield',
    'Life Recoup instead Recoups Energy Shield'])('redirects life recoup with "%s"', line => {
    const build = fixture();
    build.config.customMods = '20% of Damage taken Recouped as Life\n5% of Damage taken Recouped as Energy Shield';
    expect(calculateBuild(build).defence).toMatchObject({ lifeRecoupPct: 20, esRecoupPct: 5 });
    expect(withMods(build, line).defence).toMatchObject({ lifeRecoupPct: 0, esRecoupPct: 25 });
  });

  it.each([[39, 27], [-41, 21]])('converts signed Mana increases (%i%%) into Shock Effect with floor rounding', (manaInc, shock) => {
    const build = fixture();
    build.config.enemyShocked = true;
    const equivalent = calculateBuild({ ...build, config: { ...build.config, shockValue: shock } });
    const minimumShock = 'Shocks from your Hits always increase Damage taken by at least 25%';
    const mana = `${Math.abs(manaInc)}% ${manaInc > 0 ? 'increased' : 'reduced'} maximum Mana`;
    const mastery = 'Increases and Reductions to Maximum Mana also apply to Shock Effect at 30% of their value';
    expect(withMods(build, minimumShock, mana).offence.averageHit).not.toBe(equivalent.offence.averageHit);
    expect(withMods(build, minimumShock, mana, mastery).offence.averageHit).toBe(equivalent.offence.averageHit);
  });

  it.each(['poe1', 'poe2'] as const)('uses the Low Life override for the effective DoT life pool in %s', game => {
    const build = fixture(game);
    build.config.conditionLowLife = true;
    const plain = calculateBuild(build).defence;
    const changed = withMods(build, 'You are considered on Low Life while at 75% of maximum Life or below instead').defence;
    const physicalDot = (defence: typeof plain) => defence.mitigationBreakdown!.byType.find(type => type.damageType === 'Physical')!.dotEhp;
    expect(physicalDot(plain)).toBe(Math.round(plain.life * (game === 'poe1' ? 0.5 : 0.35)));
    expect(physicalDot(changed)).toBe(Math.round(plain.life * 0.75));
  });

  it('uses the overridden threshold for Low Life modifiers when reservation lowers current Life', () => {
    const build = fixture();
    build.skills.push({
      id: 'herald', label: 'Herald of Ash', enabled: true,
      gems: [{ instanceId: 'herald-gem', gemId: 'poe1_heraldofash', level: 1, quality: 0, enabled: true }],
    });
    build.config.customMods = 'Blood Magic\n+100 to maximum Energy Shield\n100% increased maximum Energy Shield while on Low Life';
    const plain = calculateBuild(build).defence;
    const changed = withMods(build, 'You are considered on Low Life while at 75% of maximum Life or below instead').defence;
    expect(plain.lifeUnreserved).toBe(plain.life - Math.ceil(plain.life * 0.25));
    expect(changed.energyShield).toBe(plain.energyShield + 100);
  });

  it('routes Chaos and Physical DoT through the correct pools without changing hit mitigation', () => {
    const build = fixture();
    build.config.customMods = '+100 to maximum Energy Shield\n+60% to Chaos Resistance\n50% of Non-Chaos Damage taken bypasses Energy Shield';
    const plain = calculateBuild(build).defence;
    const protectedByEs = withMods(build, 'Damage over Time cannot bypass your Energy Shield').defence;
    const bypassEs = withMods(build, 'Damage over Time bypasses your Energy Shield').defence;
    const dotEhp = (defence: typeof plain, damageType: 'Physical' | 'Chaos') =>
      defence.mitigationBreakdown!.byType.find(type => type.damageType === damageType)!.dotEhp;
    expect(dotEhp(plain, 'Chaos')).toBe(plain.life);
    expect(dotEhp(protectedByEs, 'Chaos')).toBe(plain.life + plain.energyShield);
    expect(dotEhp(protectedByEs, 'Physical')).toBe(plain.life + plain.energyShield);
    expect(dotEhp(bypassEs, 'Physical')).toBe(plain.life);
    expect(protectedByEs.maxPhysHitTaken).toBe(plain.maxPhysHitTaken);
    expect(bypassEs.maxPhysHitTaken).toBe(plain.maxPhysHitTaken);
  });
});
