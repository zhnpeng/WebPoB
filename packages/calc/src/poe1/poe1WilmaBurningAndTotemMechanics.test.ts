// Originally wave13Worker2Poe1Finish.test.ts.
import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type GemDefinition, type Item } from '@webpob/core';
import { createEmptyBuild, getGemsForGame, setRegisteredGems } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import { resolvePoe1TotemLimit } from '../multiPartAndMetaRuntime.js';
import { evaluatePostPoolBuildEnablingUniques } from '../uniqueMechanicsRuntime.js';

const gem = (gemId: string) => ({ gemId, instanceId: gemId, enabled: true, level: 20, quality: 0 });
function definition(id: string, name: string, extra: Partial<GemDefinition> = {}): GemDefinition {
  return { id, name: { en: name, zh: name }, game: 'poe1', category: 'active', color: 'blue',
    tags: ['spell'], modFlags: ModFlag.Spell | ModFlag.Hit, keywordFlags: KeywordFlag.Spell | KeywordFlag.Hit,
    stats: [], castTime: 1, baseCritChance: 0, baseDamage: { Fire: [100, 100] }, ...extra };
}
function syntheticBuild(active: GemDefinition) {
  const build = createEmptyBuild('poe1');
  build.level = 90;
  build.tree.allocatedNodeIds = [];
  build.config = { ...build.config, usePowerCharges: false, useFrenzyCharges: false,
    enemyIsBoss: 'None', enemyEvasion: 0, enemyArmour: 0, enemyFireResist: 0, enemyShocked: false, rawInputs: {} };
  build.skills = [{ id: 'main', label: 'Main', enabled: true, gems: [gem(active.id)] }];
  build.mainSkillGroupId = 'main';
  return build;
}
const bow: Item = { id: 'bow', name: 'Synthetic Bow', baseName: 'Bow', rarity: 'RARE', slotType: 'Weapon 1', quality: 0,
  implicits: [], explicits: [], weaponStats: { weaponType: 'Bow', twoHanded: true,
    physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0 } };
const attack = definition('attack', 'Synthetic Bow Attack', { tags: ['attack', 'bow', 'projectile'],
  modFlags: ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile | ModFlag.Bow,
  keywordFlags: KeywordFlag.Attack | KeywordFlag.Hit, attackDamageMultiplierPct: 100 });

// Mechanism-level tests; matching upstream golden fixtures are integrated by the coordinator.
describe('Wave 13 Worker 2 — PoE 1 final mechanics', () => {
  it('shared attack/cast speed applies once, while PoE 2 preserves its existing representation', () => {
    const shared = parseModLines(['20% increased Attack and Cast Speed'], 'Synthetic', { game: 'poe1' });
    expect(shared).toHaveLength(1);
    expect(shared[0]?.flags).toBe(0);
    const db = new ModDB(); db.addMods(shared);
    expect(db.sum('INC', 'Speed', ModFlag.Attack | ModFlag.Spell)).toBe(20);
    expect(parseModLines(['20% increased Attack and Cast Speed'], 'Synthetic', { game: 'poe2' }))
      .toEqual([expect.objectContaining({ flags: ModFlag.Attack }), expect.objectContaining({ flags: ModFlag.Spell })]);
  });

  it('Wilma uses one canonical consumer, converts cast increases, and excludes more cast speed', () => {
    const previous = getGemsForGame('poe1');
    try {
      setRegisteredGems('poe1', [attack]);
      const build = syntheticBuild(attack);
      build.items = { bow, helmet: { ...bow, id: 'helmet', name: "Wilma's Requital", baseName: 'Circlet',
        slotType: 'Helmet', weaponStats: undefined, explicits: ['Increases and Reductions to Cast Speed apply to Attack Speed'] } };
      build.equipped = { 'Weapon 1': 'bow', Helmet: 'helmet' };
      build.config.customMods = '20% increased Attack and Cast Speed\n10% increased Cast Speed\n20% more Cast Speed';
      expect(calculateBuild(build).offence.speed).toBe(1.3);
      build.config.useFrenzyCharges = true;
      build.config.frenzyCharges = 3;
      expect(calculateBuild(build).offence.speed).toBe(1.54); // Separate attack/cast Frenzy increases both apply.
      const db = new ModDB();
      db.addMods(parseModLines(['Increases and Reductions to Cast Speed apply to Attack Speed', '10% increased Cast Speed'], 'Synthetic', { game: 'poe1' }));
      evaluatePostPoolBuildEnablingUniques({ db, equippedItems: [{ slot: 'Helmet', item: build.items.helmet! }],
        str: 0, dex: 0, int: 0, life: 1000, mana: 100, energyShield: 0, armour: 0, evasion: 0 });
      expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(0); // No second mirrored copy alongside the flag.
    } finally { setRegisteredGems('poe1', previous); }
  });

  it.each([[undefined, 0.98], [0, 1.3], [10, 1.3], [35, 1], [40, 0.98], [120, 0.7], [150, 0.7]])
    ('Point Blank at distance %s follows the upstream ramp', (distance, expected) => {
      const previous = getGemsForGame('poe1');
      try {
        setRegisteredGems('poe1', [attack]);
        const build = syntheticBuild(attack);
        build.items = { bow }; build.equipped = { 'Weapon 1': 'bow' };
        build.config.rawInputs = distance === undefined ? {} : { projectileDistance: distance };
        const base = calculateBuild(build).offence.averageHit;
        build.config.customMods = 'Point Blank';
        expect(calculateBuild(build).offence.averageHit / base).toBeCloseTo(expected!, 3);
      } finally { setRegisteredGems('poe1', previous); }
    });

  it('Burning Damage scales all fire damage over time, while Ignite Damage stays ignite-specific', () => {
    const db = new ModDB();
    db.addMods(parseModLines(['23% increased Burning Damage', '20% increased Ignite Damage'], 'Synthetic', { game: 'poe1' }));
    expect(db.sum('INC', 'FireDamage', ModFlag.Dot, KeywordFlag.Fire)).toBe(23);
    expect(db.sum('INC', 'FireDamage', ModFlag.Hit, KeywordFlag.Fire)).toBe(0);
    expect(db.sum('INC', 'IgniteDamage', ModFlag.Dot | ModFlag.Ailment, KeywordFlag.Fire | KeywordFlag.Ignite)).toBe(20);
    expect(parseModLines(['23% increased Burning Damage'], 'Synthetic', { game: 'poe2' }))
      .toEqual([expect.objectContaining({ name: 'IgniteDamage', value: 23 })]);
  });

  it('Righteous Fire benefits from Burning Damage and ignores Ignite-only damage', () => {
    const previous = getGemsForGame('poe1');
    try {
      const rf = definition('rf', 'Righteous Fire');
      setRegisteredGems('poe1', [rf]);
      const build = syntheticBuild(rf);
      const base = calculateBuild(build).offence.totalDps;
      build.config.customMods = '20% increased Burning Damage';
      expect(calculateBuild(build).offence.totalDps / base).toBeCloseTo(1.2, 3);
      build.config.customMods = '20% increased Ignite Damage';
      expect(calculateBuild(build).offence.totalDps / base).toBeCloseTo(1, 3);
    } finally { setRegisteredGems('poe1', previous); }
  });

  it('totem limits include linked, ballista, and granted-keystone additions once', () => {
    const db = new ModDB();
    const add = (name: string, value: number | boolean, source: string) => db.addMod({ name,
      type: typeof value === 'boolean' ? 'FLAG' : 'BASE', value, flags: 0, keywordFlags: 0, source });
    add('ActiveTotemLimit', 4, 'Synthetic global and linked limits');
    add('ActiveBallistaTotemsLimit', 2, 'Synthetic ballista notables');
    add('AncestralBond', true, 'Synthetic granted keystone');
    expect(resolvePoe1TotemLimit(db, ModFlag.Attack, KeywordFlag.Totem, true)).toBe(8);
    expect(resolvePoe1TotemLimit(db, ModFlag.Spell, KeywordFlag.Totem, false)).toBe(6);
    add('ActiveTotemLimit', 1, 'Tree: Ancestral Bond');
    expect(resolvePoe1TotemLimit(db, ModFlag.Attack, KeywordFlag.Totem, true)).toBe(8);
    db.addMod({ name: 'ActiveTotemLimit', type: 'OVERRIDE', value: 2, flags: 0, keywordFlags: 0, source: 'Synthetic override' });
    expect(resolvePoe1TotemLimit(db, ModFlag.Attack, KeywordFlag.Totem, true)).toBe(2);
  });

  it('publishes summoned-totem counts to player damage and enemy damage taken, honoring explicit overrides', () => {
    const previous = getGemsForGame('poe1');
    try {
      const spell = definition('spell', 'Synthetic Spell');
      const support = definition('totem', 'Spell Totem', { category: 'support', tags: ['support'], compiledMods: [
        { name: 'ActiveTotemLimit', type: 'BASE', value: 2, flags: 0, keywordFlags: 0 },
      ] });
      setRegisteredGems('poe1', [spell, support]);
      const build = syntheticBuild(spell);
      build.skills[0]!.gems.push(gem('totem'));
      const base = calculateBuild(build).offence.averageHit;
      build.config.customMods = '3% more Damage per Summoned Totem\nEach Totem applies 1% increased Damage taken to Enemies within 3 metres';
      expect(calculateBuild(build).offence.averageHit / base).toBeCloseTo(1.09 * 1.03, 3);
      build.config.rawInputs = { TotemsSummoned: 1 };
      expect(calculateBuild(build).offence.averageHit / base).toBeCloseTo(1.03 * 1.01, 3);
    } finally { setRegisteredGems('poe1', previous); }
  });

  it.each(['Synthetic Spell'])('Consecrated Ground applies once to %s and requires the enemy to stand on it', (name) => {
    const previous = getGemsForGame('poe1');
    try {
      const active = definition('active', name);
      setRegisteredGems('poe1', [active]);
      const build = syntheticBuild(active);
      const base = calculateBuild(build).offence.totalDps;
      build.config.customMods = 'Enemies on Consecrated Ground you create take 15% increased Damage';
      build.config.rawInputs = { conditionOnConsecratedGround: true };
      expect(calculateBuild(build).offence.totalDps / base).toBeCloseTo(1, 3);
      build.config.rawInputs = { conditionEnemyOnConsecratedGround: true };
      expect(calculateBuild(build).offence.totalDps / base).toBeCloseTo(1.15, 3);
    } finally { setRegisteredGems('poe1', previous); }
  });
});
