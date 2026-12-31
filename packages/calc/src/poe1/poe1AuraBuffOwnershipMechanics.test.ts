// Originally wave9Worker2Poe1Systems.test.ts.
import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type GemDefinition, type Item, type PassiveNode } from '@webpob/core';
import { createEmptyBuild, getGemsForGame, getTreeForGame, registerTreeData, setRegisteredGems } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import { evaluatePersistentBuffAndStanceSkills } from '../multiPartAndMetaRuntime.js';
import { evaluatePostPoolBuildEnablingUniques, resolveActiveSkillsForUniqueMechanics } from '../uniqueMechanicsRuntime.js';

function gemDef(id: string, name: string, extra: Partial<GemDefinition> = {}): GemDefinition {
  return { id, name: { en: name, zh: name }, game: 'poe1', category: 'active', color: 'blue',
    tags: ['spell'], modFlags: ModFlag.Spell | ModFlag.Hit,
    keywordFlags: KeywordFlag.Spell | KeywordFlag.Hit, stats: [], ...extra };
}
const gem = (id: string, level = 20, quality = 0) => ({
  gemId: id, instanceId: id, enabled: true, level, quality,
});

describe('Wave 9 Worker 2 — Vaal Haste ownership', () => {
  it('publishes guaranteed Chill from active chilling areas for conditional hit modifiers', () => {
    const db = new ModDB();
    const enemy = new ModDB();
    const chilling = gemDef('chilling', 'Synthetic Chilling Area', { skillTypes: ['Spell', 'ChillingArea'] });
    db.addMods(parseModLines(['37% increased Damage with Hits against Chilled Enemies'], 'Synthetic Gloves', { game: 'poe1' }));
    db.setCondition('EnemyChilled', false);
    expect(db.sum('INC', 'Damage', ModFlag.Hit, KeywordFlag.Hit)).toBe(0);
    evaluatePersistentBuffAndStanceSkills([
      { id: 'chill', label: 'Chill', enabled: true, gems: [gem(chilling.id)] },
    ], 1, 'poe1', db, enemy, (id) => id === chilling.id ? chilling : undefined);
    db.setCondition('EnemyChilled', false);
    expect(db.sum('INC', 'Damage', ModFlag.Hit, KeywordFlag.Hit)).toBe(37);
    expect(enemy.flag('Condition:Chilled')).toBe(true);
  });

  it('preserves the aura-calculated speed and movement bonuses exactly once', () => {
    const db = new ModDB();
    for (const flag of [ModFlag.Attack, ModFlag.Spell]) {
      db.addMod({ name: 'Speed', type: 'INC', value: 42, flags: flag, keywordFlags: 0,
        source: 'Aura/Buff: Vaal Haste (Lv.20)' });
    }
    db.addMod({ name: 'MovementSpeed', type: 'INC', value: 23, flags: 0, keywordFlags: 0,
      source: 'Aura/Buff: Vaal Haste (Lv.20)' });
    const haste = gemDef('haste', 'Vaal Haste');
    evaluatePersistentBuffAndStanceSkills([
      { id: 'haste', label: 'Haste', enabled: true,
        gems: [{ ...gem('haste'), enableGlobal1: false, enableGlobal2: true }] },
    ], 1, 'poe1', db, new ModDB(), (id) => id === haste.id ? haste : undefined);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(42);
    expect(db.sum('INC', 'Speed', ModFlag.Spell)).toBe(42);
    expect(db.sum('INC', 'MovementSpeed')).toBe(23);
    expect(db.getEvalContext().conditions.VaalSkillActive).toBe(true);
  });
});

describe('Wave 9 Worker 2 — Energy Blade effective gem quality', () => {
  const blade = gemDef('blade', 'Energy Blade');
  const enhance = gemDef('enhance', 'Enhance', { category: 'support', tags: ['support'] });
  const empower = gemDef('empower', 'Empower', { category: 'support', tags: ['support'] });
  const lookup = (id: string) => [blade, enhance, empower].find((g) => g.id === id);

  it.each([[0, 44, 22], [2, 60, 30]])('includes Enhance with +%s socketed support levels', (socketedLevels, quality, speed) => {
    const build = createEmptyBuild('poe1');
    const item: Item = { id: 'shield', name: 'Synthetic Shield', baseName: 'Shield', rarity: 'RARE',
      slotType: 'Weapon 2', quality: 0, implicits: [],
      explicits: [`+${socketedLevels} to Level of Socketed Support Gems`] };
    build.items = { shield: item };
    build.equipped = { 'Weapon 2': 'shield' };
    build.skills = [{ id: 'blade', label: 'Blade', enabled: true, slot: 'Weapon 2',
      gems: [gem('blade', 20, 20), gem('enhance', 4)] }];
    const db = new ModDB();
    const skills = resolveActiveSkillsForUniqueMechanics(build, db, lookup);
    expect(skills[0]?.quality).toBe(quality);
    const result = evaluatePostPoolBuildEnablingUniques({ db, equippedItems: [], activeSkills: skills,
      str: 100, dex: 100, int: 100, life: 1000, mana: 100, energyShield: 10000, armour: 0, evasion: 0 });
    expect(result.energyBlade?.gemQuality).toBe(quality);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(speed);
  });

  it('combines global bonuses with the strongest linked support and excludes disabled groups', () => {
    const build = createEmptyBuild('poe1');
    build.skills = [{ id: 'blade', label: 'Blade', enabled: true,
      gems: [gem('blade', 20, 20), gem('enhance', 4), gem('enhance', 3), gem('empower', 3)] }];
    const db = new ModDB();
    db.addMod({ name: 'GemQuality:all', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    db.addMod({ name: 'GemLevel:spell', type: 'BASE', value: 2, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    const skills = resolveActiveSkillsForUniqueMechanics(build, db, lookup);
    expect(skills[0]).toMatchObject({ level: 24, quality: 54 });
    build.skills[0]!.enabled = false;
    expect(resolveActiveSkillsForUniqueMechanics(build, db, lookup)).toEqual([]);
  });

  it('adds PoE 1 matching socket colour +10% quality bonus for Energy Blade', () => {
    const build = createEmptyBuild('poe1');
    const boots: Item = { id: 'boots', name: 'Synthetic Boots', baseName: 'Boots', rarity: 'RARE',
      slotType: 'Boots', quality: 0, sockets: 'G-B', implicits: [], explicits: [] };
    build.items = { boots };
    build.equipped = { Boots: 'boots' };
    build.skills = [{ id: 'blade', label: 'Blade', enabled: true, slot: 'Boots',
      gems: [gem('enhance', 4), gem('blade', 20, 20)] }];
    const db = new ModDB();
    const matched = resolveActiveSkillsForUniqueMechanics(build, db, lookup);
    expect(matched[0]?.quality).toBe(54);
    const result = evaluatePostPoolBuildEnablingUniques({ db, equippedItems: [], activeSkills: matched,
      str: 100, dex: 100, int: 100, life: 1000, mana: 100, energyShield: 10000, armour: 0, evasion: 0 });
    expect(result.energyBlade?.gemQuality).toBe(54);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(27);

    // Off-colour socket (Red for a Blue gem) does NOT grant +10% quality
    boots.sockets = 'G-R';
    expect(resolveActiveSkillsForUniqueMechanics(build, new ModDB(), lookup)[0]?.quality).toBe(44);
  });
});

describe('Wave 9 Worker 2 — Ice Spear second-form quality', () => {
  it.each([0, 20, 30])('applies %s quality once in the final critical multiplier', (quality) => {
    const previous = getGemsForGame('poe1');
    try {
      const spear = gemDef('poe1_icespear', 'Ice Spear', { tags: ['spell', 'cold', 'projectile'],
        keywordFlags: KeywordFlag.Spell | KeywordFlag.Hit | KeywordFlag.Cold,
        baseDamage: { Cold: [100, 100] }, baseCritChance: 7, castTime: 1,
        parts: [{ index: 2, name: 'Second Form', spell: true, projectile: true, critChance: 7,
          baseDamage: { Cold: [100, 100] }, compiledMods: [
            { name: 'CritMultiplier', type: 'BASE', value: 49, flags: 0, keywordFlags: 0 },
          ] }] });
      setRegisteredGems('poe1', [spear]);
      const build = createEmptyBuild('poe1');
      build.tree.allocatedNodeIds = [];
      build.config.usePowerCharges = false;
      build.skills = [{ id: 'main', label: 'Spear', enabled: true,
        gems: [{ ...gem(spear.id, 20, quality), skillPart: 2 }] }];
      build.mainSkillGroupId = 'main';
      expect(calculateBuild(build).offence.critMultiplier).toBe(150 + 49 + quality * 2);
    } finally {
      setRegisteredGems('poe1', previous);
    }
  });
});

describe('Wave 9 Worker 2 — Far Shot historical ramps', () => {
  it.each([
    ['3_23_wave9', 10, 0.8], ['3_23_wave9', 25, 1], ['3_23_wave9', 70, 1.6],
    ['3_30_wave9', 10, 1], ['3_30_wave9', 35, 1], ['3_30_wave9', 70, 1.3],
  ])('%s at distance %s uses multiplier %s', (version, distance, multiplier) => {
    const previous = getGemsForGame('poe1');
    try {
      const bow = gemDef('wave9_bow', 'Synthetic Bow Attack', { category: 'active', tags: ['attack', 'projectile', 'bow'],
        modFlags: ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile | ModFlag.Bow,
        keywordFlags: KeywordFlag.Attack | KeywordFlag.Hit, attackDamageMultiplierPct: 100 });
      setRegisteredGems('poe1', [bow]);
      const node: PassiveNode = { id: 45313, name: { en: 'Far Shot', zh: '狙击' }, kind: 'notable', x: 0, y: 0,
        ascendancyId: 'Deadeye', adjacent: [],
        stats: ['Projectiles gain Damage as they travel farther, dealing up to 30% more Damage with Hits and Ailments'] };
      registerTreeData({ ...getTreeForGame('poe1'), version: String(version), isOfficialFull: false, nodes: { [node.id]: node } });
      const build = createEmptyBuild('poe1');
      build.level = 90;
      build.tree = { ...build.tree, treeVersion: String(version), allocatedNodeIds: [] };
      build.config = { ...build.config, enemyArmour: 0, enemyShocked: false, usePowerCharges: false,
        rawInputs: { projectileDistance: Number(distance) } };
      build.skills = [{ id: 'main', label: 'Bow', enabled: true, gems: [gem(bow.id)] }];
      build.mainSkillGroupId = 'main';
      build.items = { bow: { id: 'bow', name: 'Synthetic Bow', baseName: 'Bow', rarity: 'RARE', quality: 0,
        slotType: 'Weapon 1', implicits: [], explicits: [], weaponStats: {
          physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0, weaponType: 'Bow', twoHanded: true } } };
      build.equipped = { 'Weapon 1': 'bow' };
      const base = calculateBuild(build).offence.hitDps;
      build.tree.allocatedNodeIds = [node.id];
      expect(calculateBuild(build).offence.hitDps / base).toBeCloseTo(Number(multiplier), 3);
    } finally {
      setRegisteredGems('poe1', previous);
    }
  });
});
