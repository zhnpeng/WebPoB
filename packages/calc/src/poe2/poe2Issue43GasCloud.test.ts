import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build } from '@webpob/core';
import {
  createEmptyBuild, getBaseItemStats, getGemById, registerBaseItems, registerGemsData,
  type CompactBaseItemsPayload, type CompactGemsPayload,
} from '@webpob/data';
import { calculateBuild } from '../engine.js';

beforeAll(() => {
  const data = <T>(file: string): T => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/${file}`, import.meta.url), 'utf8'));
  registerGemsData('poe2', data<CompactGemsPayload>('poe2-gems.json'));
  registerBaseItems(data<CompactBaseItemsPayload>('poe2-bases.json'));
});

function attack(gemId: string, statSetIndex: number, weapon: string | null, supports: string[] = []): Build {
  const build = createEmptyBuild('poe2');
  build.level = 90;
  build.classId = 'Ranger';
  build.tree.treeVersion = '1_0';
  build.tree.allocatedNodeIds = [];
  Object.assign(build.config, {
    enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0, enemyFireResist: 0,
    enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    enemyShocked: false, usePowerCharges: false, customMods: '',
  });
  const group = build.skills[0]!;
  group.includeInFullDps = true;
  group.gems = [gemId, ...supports].map((id, i) => ({
    instanceId: `gem-${i}`, gemId: id, enabled: true, quality: 0, level: i === 0 ? 20 : 1,
    ...(i === 0 ? { statSetIndex } : {}),
  }));
  if (weapon) {
    build.items.weapon = {
      id: 'weapon', name: weapon, baseName: weapon, rarity: 'NORMAL', slotType: 'Weapon 1',
      quality: 0, implicits: [], explicits: [], weaponStats: getBaseItemStats(weapon, 0, 'poe2')!.weapon!,
    };
    build.equipped['Weapon 1'] = 'weapon';
  }
  return build;
}

const clouds = [
  ['poe2_toxicgrenade', 2, 'Trarthan Cannon'],
  ['poe2_gasarrow', 2, 'Adherent Bow'],
  ['poe2_poisonburstarrow', 2, 'Adherent Bow'],
  ['poe2_pestilentvolley', 2, 'Winged Dagger'],
  ['poe2_poisontrap', 1, 'Basket Trap'],
  ['poe2_releasetoxins', 1, 'Urn Trap'],
] as const;

describe('PoE 2 1.0 poison without a hit (#43)', () => {
  it.each(clouds)('%s has one intrinsic attack poison modifier on part %i', (id, index, weapon) => {
    const gem = getGemById('poe2', id)!;
    for (const part of gem.parts!) {
      const chance = { name: 'PoisonChance', type: 'BASE', value: 100, flags: ModFlag.Attack, keywordFlags: 0 };
      // A level-specific modifier list replaces the part defaults.
      for (const entry of [part, ...Object.values(part.levels ?? {}).filter(level => level.compiledMods)]) {
        expect(entry.compiledMods?.filter(mod => mod.name === 'PoisonChance') ?? [])
          .toEqual(part.index === index ? [chance] : []);
      }
    }
    const offence = calculateBuild(attack(id, index, weapon)).offence;
    expect(offence.averageHit).toBe(0);
    expect(offence.hitDps).toBe(0);
    expect(offence.poisonDps).toBeGreaterThan(0);
    expect(offence.totalDps).toBe(offence.poisonDps);
    expect(offence.fullDps).toBe(offence.poisonDps);
  });

  it('keeps Acidic Concoction’s single Necrotic Poison separate from ordinary attack poison', () => {
    const id = 'poe2_ascendancypoisonousconcoction';
    const cloud = getGemById('poe2', id)!.parts![1]!;
    expect(cloud.skillData).toMatchObject({ fakeHit: true, poisonsWithoutHit: true, necroticPoisonCloudMaxStacks: 1 });
    for (const entry of [cloud, ...Object.values(cloud.levels ?? {})]) {
      expect(entry.compiledMods?.some(mod => mod.name === 'PoisonChance')).toBeFalsy();
    }
    const build = attack(id, 2, null);
    build.config.rawInputs = { multiplierPoisonOnEnemy: 1 };
    const cloudDamage = calculateBuild(build).offence;
    expect(cloudDamage).toMatchObject({ averageHit: 0, hitDps: 0, poisonStacksMax: 1, gasCloudPoison: true });
    expect(cloudDamage.poisonDps).toBeGreaterThan(0);
    expect(cloudDamage.totalDps).toBe(cloudDamage.poisonDps);
  });

  it('counts Gas Grenade itself in Full DPS alongside Cloud Of Vipers and Original Sin', () => {
    const build = attack('poe2_toxicgrenade', 2, 'Trarthan Cannon', [
      'poe2_persistentgroundsupportthree', 'poe2_deadlypoisonsupporttwo', 'poe2_encroachinggroundsupport',
      'poe2_cloudofviperssupport', 'poe2_tacatisiresupport',
    ]);
    build.skills[0]!.gems[0]!.level = 30;
    const cannon = build.items.weapon!;
    cannon.rarity = 'RARE';
    cannon.weaponStats = {
      ...cannon.weaponStats!, physicalMin: 350, physicalMax: 730,
      elementalDamage: { Lightning: [20, 350], Cold: [120, 210] },
    };
    build.items.ring = {
      id: 'ring', name: 'Original Sin', baseName: 'Amethyst Ring', rarity: 'UNIQUE', slotType: 'Ring 1',
      quality: 0, implicits: ['+10% to Chaos Resistance'],
      explicits: ['100% of Elemental Damage Converted to Chaos Damage', '+20% to Chaos Resistance'],
    };
    build.equipped['Ring 1'] = 'ring';
    const offence = calculateBuild(build).offence;
    expect(offence.averageHit).toBe(0);
    expect(offence.hitDps).toBe(0);
    expect(offence.poisonDps).toBeGreaterThan(5000);
    expect(offence.totalDps).toBe(offence.poisonDps);
    expect(offence.fullDps).toBeGreaterThanOrEqual(offence.poisonDps);
    expect(offence.fullDpsBreakdown?.find(entry => entry.skillName.en === 'Gas Grenade')?.dps)
      .toBe(offence.poisonDps);
  });

  it('keeps poison DPS when a cloud requests average damage without a cooldown', () => {
    const cloud = getGemById('poe2', 'poe2_gasarrow')!.parts![1]!;
    const original = cloud.skillData;
    try {
      cloud.skillData = { ...original, showAverage: true, cooldown: 0 };
      const offence = calculateBuild(attack('poe2_gasarrow', 2, 'Adherent Bow')).offence;
      expect(offence.showAverage).toBeFalsy();
      expect(offence.poisonDps).toBeGreaterThan(0);
      expect(offence.totalDps).toBe(offence.poisonDps);
      expect(offence.fullDps).toBe(offence.poisonDps);
    } finally {
      cloud.skillData = original;
    }
  });

  it.each([
    ['poe2_toxicgrenade', 1, 'Trarthan Cannon'],
    ['poe2_toxicgrenade', 3, 'Trarthan Cannon'],
    ['poe2_poisontrap', 2, 'Basket Trap'],
    ['poe2_releasetoxins', 2, 'Urn Trap'],
  ] as const)('keeps %s part %i a hitting attack without intrinsic poison', (id, index, weapon) => {
    const offence = calculateBuild(attack(id, index, weapon)).offence;
    expect(offence.averageHit).toBeGreaterThan(0);
    expect(offence.hitDps).toBeGreaterThan(0);
    expect(offence.poisonDps).toBe(0);
  });
});

it('allows the two-handed Sword Slash granted by Flamberge (#42)', () => {
  const build = attack('poe2_swordslash', 1, 'Flamberge');
  build.classId = 'Duelist';
  build.ascendancyId = 'Master at Arms';
  build.skills[0]!.gems[0]!.skillIdAttr = 'Melee2HSwordPlayer';
  const offence = calculateBuild(build).offence;
  expect(offence.speed).toBeGreaterThan(0);
  expect(offence.hitDps).toBeGreaterThan(150);
});
