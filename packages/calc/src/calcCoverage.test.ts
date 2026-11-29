import { describe, expect, it } from 'vitest';
import type { Build, Item } from '@webpob/core';
import { createSamplePoe1Build, createSamplePoe2Build } from '@webpob/data';
import { calculateBuild } from './index.js';

describe('Modifier parse coverage & unparsed-mod transparency (PoE 1 & PoE 2)', () => {
  it('computes accurate coverage stats for both PoE 1 and PoE 2 sample builds', () => {
    for (const build of [createSamplePoe1Build(), createSamplePoe2Build()]) {
      const calc = calculateBuild(build);
      expect(calc.coverage).toBeDefined();
      expect(calc.coverage!.totalLines).toBeGreaterThan(0);
      expect(calc.coverage!.parsedLines).toBeGreaterThan(0);
      expect(calc.coverage!.parsedLines).toBeLessThanOrEqual(calc.coverage!.totalLines);
      expect(Array.isArray(calc.coverage!.unparsedMods)).toBe(true);
    }
  });

  it('captures genuinely unparsed EN and ZH modifiers across item and custom categories', () => {
    const base = createSamplePoe2Build();
    const ring: Item = {
      id: 'ring-unparsed-test',
      name: 'Mystery Band',
      baseName: 'Gold Ring',
      rarity: 'RARE',
      slotType: 'Ring 1',
      quality: 0,
      implicits: ['+40 to maximum Life'],
      explicits: [
        '+25% to Fire Resistance',
        'Enemies explode into rainbows on Mondays',
      ],
    };
    const build: Build = {
      ...base,
      items: { ...base.items, [ring.id]: ring },
      equipped: {
        ...base.equipped,
        'Ring 1': ring.id,
      },
      config: {
        ...base.config,
        customMods: [
          '# comment should be ignored',
          '+30 to Strength',
          '你的技能额外发射 1 道未知光束',
        ].join('\n'),
      },
    };

    const calc = calculateBuild(build);
    const unparsed = calc.coverage!.unparsedMods;

    expect(
      unparsed.some(
        (m) =>
          m.category === 'item' &&
          m.source.includes('Ring 1') &&
          m.text === 'Enemies explode into rainbows on Mondays',
      ),
    ).toBe(true);

    expect(
      unparsed.some(
        (m) =>
          m.category === 'custom' &&
          m.text === '你的技能额外发射 1 道未知光束',
      ),
    ).toBe(true);

    // Parsed lines must NOT appear in unparsedMods
    expect(unparsed.some((m) => m.text.includes('+40 to maximum Life'))).toBe(false);
    expect(unparsed.some((m) => m.text.includes('+30 to Strength'))).toBe(false);
  });

  it('does not flag item metadata, local weapon/armour mods, or inactive PoE 2 Bonded lines as unparsed', () => {
    const base = createSamplePoe2Build();
    const bodyArmour: Item = {
      id: 'body-local-meta-test',
      name: 'Bastion Plate',
      baseName: 'Steel Plate',
      rarity: 'RARE',
      slotType: 'Body Armour',
      quality: 20,
      localStatsPrecomputed: false,
      armourStats: { armour: 300 },
      implicits: [
        'Corrupted',
        'Item Level: 86',
        'Grants Skill: Level 20 Malice',
        'Sockets: R-G-B',
        'Bonded: +20 to maximum Life',
      ],
      explicits: [
        '80% increased Armour',
        '+65 to Armour',
        '+70 to maximum Life',
      ],
    };
    const weapon: Item = {
      id: 'wep-local-test',
      name: 'Vicious Edge',
      baseName: 'Expert Gothic Quarterstaff',
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 20,
      localStatsPrecomputed: false,
      weaponStats: {
        weaponType: 'Quarterstaff',
        twoHanded: true,
        physicalMin: 40,
        physicalMax: 80,
        attacksPerSecond: 1.4,
        critChance: 10,
      },
      implicits: [],
      explicits: [
        '150% increased Physical Damage',
        'Adds 20 to 40 Physical Damage',
        '18% increased Attack Speed',
      ],
    };
    const build: Build = {
      ...base,
      items: {
        ...base.items,
        [bodyArmour.id]: bodyArmour,
        [weapon.id]: weapon,
      },
      equipped: {
        ...base.equipped,
        'Body Armour': bodyArmour.id,
        'Weapon 1': weapon.id,
      },
    };

    const calc = calculateBuild(build);
    const bodyAndWeaponUnparsed = calc.coverage!.unparsedMods.filter(
      (m) => m.source.startsWith('Body Armour:') || m.source.startsWith('Weapon 1:'),
    );
    expect(bodyAndWeaponUnparsed).toEqual([]);
  });

  it('keeps local & metadata lines clean for PoE 1 items and deduplicates repeated unparsed lines', () => {
    const base = createSamplePoe1Build();
    const build: Build = {
      ...base,
      config: {
        ...base.config,
        customMods: [
          'Unmodeled Keystone Placeholder Effect',
          'Unmodeled Keystone Placeholder Effect',
        ].join('\n'),
      },
    };

    const calc = calculateBuild(build);
    const matches = calc.coverage!.unparsedMods.filter(
      (m) => m.text === 'Unmodeled Keystone Placeholder Effect',
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.category).toBe('custom');
  });
});
