import { describe, expect, it } from 'vitest';
import type { Build, Item, Mod, PassiveNode } from '@webpob/core';
import { createEmptyBuild, registerTreeData } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { collectSetupEquipment } from '../setupCollectionRuntime.js';
import { collectSetupTree } from '../setupTreeCollection.js';

const permission = 'You can equip a Wand while wielding a Bow';
const archery: PassiveNode = {
  id: 2680, name: { en: 'Synthetic equipment permission', zh: '测试装备权限' }, kind: 'keystone',
  stats: [permission], x: 0, y: 0, adjacent: [],
};
registerTreeData({ game: 'poe2', version: 'arcane-archery-regression', nodes: { [archery.id]: archery }, classStartNodeIds: {} });

function fixture(activeWeaponSet: 1 | 2 = 1, allocate = false): Build {
  const build = createEmptyBuild('poe2');
  build.activeWeaponSet = activeWeaponSet;
  build.tree = { ...build.tree, treeVersion: 'arcane-archery-regression', allocatedNodeIds: allocate ? [archery.id] : [] };
  build.skills = [];
  const bow: Item = {
    id: 'bow', name: 'Synthetic Bow', baseName: 'Crude Bow', rarity: 'NORMAL', slotType: 'Weapon 1',
    quality: 0, implicits: [], explicits: ['+20 to maximum Life'],
    weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 1, physicalMax: 2, attacksPerSecond: 1, critChance: 5 },
  };
  const wand: Item = {
    id: 'wand', name: 'Synthetic Wand', baseName: 'Dueling Wand', rarity: 'RARE', slotType: 'Weapon 1',
    quality: 0, implicits: ['+40 to maximum Mana'], explicits: ['+41 to maximum Life', '+41 to maximum Life'],
    weaponStats: { weaponType: 'Wand', twoHanded: false, physicalMin: 1, physicalMax: 2, attacksPerSecond: 1, critChance: 5 },
  };
  build.items = { bow, wand };
  build.equipped = activeWeaponSet === 1
    ? { 'Weapon 1': 'bow', 'Weapon 2': 'wand' }
    : { 'Weapon 1 Swap': 'bow', 'Weapon 2 Swap': 'wand' };
  return build;
}

function collect(build: Build, active = false, effect = 0) {
  const input = collectSetupTree({ build });
  const mod = (name: string, type: Mod['type'], value: Mod['value']): Mod =>
    ({ name, type, value, flags: 0, keywordFlags: 0, source: 'Synthetic regression' });
  if (active) input.db.addMod(mod('ArcaneArchery', 'FLAG', true));
  if (effect) input.db.addMod(mod('EffectOfBonusesFromWand', 'INC', effect));
  const result = collectSetupEquipment({ ...input, build });
  return { ...result, db: input.db };
}

describe('PoE 2 1.0 Arcane Archery equipment collection', () => {
  it.each([1, 2] as const)('ignores incompatible Wand bonuses in saved weapon set %s', set => {
    const build = fixture(set);
    const baseline = runCalcSetup(build).db.sum('BASE', 'Life');
    const blocked = collect(build);
    expect(blocked.db.sum('BASE', 'Life')).toBe(baseline);
    expect(blocked.nonFlaskEquippedForUniques.map(entry => entry.item.id)).toEqual(['bow']);
    const context = runCalcSetup(build).db.getEvalContext();
    expect(context.conditions.UsingBow).toBe(true);
    expect(context.conditions.UsingWand).toBe(false);
  });

  it.each([1, 2] as const)('accepts a direct ArcaneArchery flag in weapon set %s', set => {
    const build = fixture(set);
    const baseline = collect(build).db.sum('BASE', 'Life');
    const result = collect(build, true);
    expect(result.db.sum('BASE', 'Life') - baseline).toBe(82);
    expect(result.nonFlaskEquippedForUniques.map(entry => entry.item.id)).toEqual(['bow', 'wand']);
  });

  it.each([1, 2] as const)('recognizes allocated modifier text and both weapon conditions in set %s', set => {
    const build = fixture(set, true);
    const result = runCalcSetup(build);
    const blocked = runCalcSetup(fixture(set));
    expect(result.db.sum('BASE', 'Life') - blocked.db.sum('BASE', 'Life')).toBe(82);
    expect(result.db.getEvalContext().conditions.UsingBow).toBe(true);
    expect(result.db.getEvalContext().conditions.UsingWand).toBe(true);
    // A Bow + Wand is not an ordinary pair of one-handed attack weapons.
    expect(result.db.getEvalContext().conditions.DualWielding).toBe(false);
    build.tree.allocatedNodeIds = [];
    expect(runCalcSetup(build).db.sum('BASE', 'Life')).toBe(blocked.db.sum('BASE', 'Life'));
    expect(runCalcSetup(build).db.getEvalContext().conditions.UsingWand).toBe(false);
  });

  it.each([[0, 82, 40], [-50, 41, 20], [50, 123, 60], [-100, 0, 0], [-150, 0, 0]])(
    'scales Wand implicit and explicit bonuses by %s%% with a zero floor', (effect, life, mana) => {
      const build = fixture();
      const baseline = collect(build);
      const result = collect(build, true, effect);
      expect(result.db.sum('BASE', 'Life') - baseline.db.sum('BASE', 'Life')).toBe(life);
      expect(result.db.sum('BASE', 'Mana') - baseline.db.sum('BASE', 'Mana')).toBe(mana);
    },
  );

  it('scales equipped main-hand Wands independently of Arcane Archery', () => {
    const build = fixture();
    build.equipped = { 'Weapon 1': 'wand' };
    const full = collect(build);
    const half = collect(build, false, -50);
    expect(full.db.sum('BASE', 'Life') - half.db.sum('BASE', 'Life')).toBe(41);
    expect(full.db.sum('BASE', 'Mana') - half.db.sum('BASE', 'Mana')).toBe(20);
  });

  it('preserves Bow + Quiver bonuses and weapon conditions', () => {
    const build = fixture(1, true);
    build.items.wand = { ...build.items.wand!, baseName: 'Broadhead Quiver', weaponStats: undefined };
    const full = collect(build);
    const effect = collect(build, true, -50);
    expect(effect.db.sum('BASE', 'Life')).toBe(full.db.sum('BASE', 'Life'));
    const context = runCalcSetup(build).db.getEvalContext();
    expect(context.conditions.UsingBow).toBe(true);
    expect(context.conditions.UsingWand).toBe(false);
  });

  it('truncates scaled odd integer Wand bonuses (gem levels, Life) and merges duplicate lines before truncating', () => {
    const build = fixture(1, true);
    build.items.wand = {
      ...build.items.wand!,
      implicits: ['15% increased Spell Damage'],
      explicits: [
        '+3 to Level of all Spell Skills',
        '+41 to maximum Life',
        '15% increased Spell Damage',
      ],
    };
    build.config.customMods = [
      'You can equip a Wand while wielding a Bow',
      '50% reduced bonuses gained from equipped Wand',
    ].join('\n');
    const setup = runCalcSetup(build);
    expect(setup.db.sum('BASE', 'GemLevel:spell')).toBe(1);
    expect(setup.db.sum('BASE', 'Life') - collect({ ...build, equipped: { 'Weapon 1': 'bow' } }, true, -50).db.sum('BASE', 'Life')).toBe(20);
    // Two identical +15% Spell Damage mods merge to 30% before scaling by 0.5 -> 15% (not 7 + 7 = 14%).
    expect(setup.db.sum('INC', 'Damage', 2)).toBe(15);
  });

  it('leaves PoE 1 equipment behavior and Wand bonuses unchanged', () => {
    const build = fixture();
    build.game = 'poe1';
    build.tree.allocatedNodeIds = [];
    expect(collect(build, true, -50).db.sum('BASE', 'Life')).toBe(collect(build).db.sum('BASE', 'Life'));
    build.equipped = { 'Weapon 1': 'wand' };
    expect(collect(build, true, -50).db.sum('BASE', 'Life')).toBe(collect(build).db.sum('BASE', 'Life'));
  });
});
