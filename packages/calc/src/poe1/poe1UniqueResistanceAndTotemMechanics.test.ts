// Originally wave12Worker2Poe1UniquesConc.test.ts.
import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type GemDefinition, type Item, type PassiveNode } from '@webpob/core';
import { createEmptyBuild, getGemsForGame, getTreeForGame, registerTreeData, setRegisteredGems } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import { evaluatePreStatBuildEnablingUniques, evaluatePostPoolBuildEnablingUniques } from '../uniqueMechanicsRuntime.js';

const item = (id: string, explicits: string[]): Item => ({ id, name: 'Synthetic Unique', baseName: 'Sceptre',
  rarity: 'UNIQUE', quality: 0, slotType: 'Weapon 1', implicits: [], explicits });
const gem = (gemId: string) => ({ gemId, instanceId: gemId, enabled: true, level: 20, quality: 0 });
function def(id: string, name: string, extra: Partial<GemDefinition> = {}): GemDefinition {
  return { id, name: { en: name, zh: name }, game: 'poe1', category: 'active', color: 'blue',
    tags: ['spell'], modFlags: ModFlag.Spell | ModFlag.Hit, keywordFlags: KeywordFlag.Spell | KeywordFlag.Hit,
    stats: [], ...extra };
}
function pools(db: ModDB, equippedItems: Array<{ slot: string; item: Item }>) {
  return { db, equippedItems, str: 100, dex: 100, int: 100, life: 1000, mana: 1000,
    energyShield: 0, armour: 0, evasion: 0 };
}

// Minimal mechanism tests; the coordinator integrates the matching upstream golden fixtures.
describe('Wave 12 Worker 2 — PoE 1 uniques and totem scope', () => {
  it('Vaal damage and critical chance are applied once per equipped slot, preserving both weapons', () => {
    const lines = ['112% increased Damage with Vaal Skills', '40% increased Critical Strike Chance with Vaal Skills'];
    const db = new ModDB();
    const weapons = [
      { slot: 'Weapon 1', item: item('one', lines) },
      { slot: 'Weapon 2', item: item('two', lines) },
    ];
    for (const { slot, item: weapon } of weapons) db.addMods(parseModLines(lines, `Item (${slot}): ${weapon.name}`, { game: 'poe1' }));
    evaluatePreStatBuildEnablingUniques({ game: 'poe1', db, equippedItems: weapons });
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Vaal: true } });
    expect(db.sum('INC', 'Damage')).toBe(224);
    expect(db.sum('INC', 'CritChance')).toBe(80);
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Vaal: false } });
    expect(db.sum('INC', 'Damage')).toBe(0);
    expect(db.sum('INC', 'CritChance')).toBe(0);
  });

  it('retains the Vaal fallback when no canonical item modifier was parsed', () => {
    const db = new ModDB();
    evaluatePreStatBuildEnablingUniques({ game: 'poe1', db, equippedItems: [{ slot: 'Weapon 1', item: item('one', [
      '112% increased Damage with Vaal Skills', '40% increased Critical Strike Chance with Vaal Skills',
    ]) }] });
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Vaal: true } });
    expect(db.sum('INC', 'Damage')).toBe(112);
    expect(db.sum('INC', 'CritChance')).toBe(40);
  });

  it('joins a missing-resistance wrapped modifier and uses maximum minus capped resistance', () => {
    const db = new ModDB();
    for (const [element, resistance, maximum] of [['Fire', 80, 90], ['Cold', 70, 75], ['Lightning', 100, 75]] as const) {
      db.addMods(parseModLines([`+${resistance}% to ${element} Resistance`], 'Synthetic Resistances', { game: 'poe1' }));
      db.addMod({ name: `${element}ResistMax`, type: 'OVERRIDE', value: maximum, flags: 0, keywordFlags: 0, source: 'Synthetic Cap' });
    }
    evaluatePostPoolBuildEnablingUniques(pools(db, [{ slot: 'Weapon 1', item: item('one', [
      '10% increased Elemental Damage per 1% Missing', 'Fire, Cold, or Lightning Resistance, up to a maximum of 450%',
    ]) }]));
    expect(db.sum('INC', 'ElementalDamage')).toBe(150); // Missing 10 Fire + 5 Cold, zero overcapped Lightning.
  });

  it('shares the missing-resistance damage cap across both weapons', () => {
    const db = new ModDB();
    for (const element of ['Fire', 'Cold', 'Lightning']) {
      db.addMod({ name: `${element}Resist`, type: 'BASE', value: 65, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    }
    const line = '10% increased Elemental Damage per 1% Missing Fire, Cold, or Lightning Resistance, up to a maximum of 450%';
    evaluatePostPoolBuildEnablingUniques(pools(db, [
      { slot: 'Weapon 1', item: item('one', [line]) }, { slot: 'Weapon 2', item: item('two', [line]) },
    ]));
    expect(db.sum('INC', 'ElementalDamage')).toBe(450); // 300 per weapon, shared cap 450.
  });

  it('supports a single-element missing-resistance modifier with its own damage type', () => {
    const db = new ModDB();
    db.addMod({ name: 'ColdResist', type: 'BASE', value: 50, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    evaluatePostPoolBuildEnablingUniques(pools(db, [{ slot: 'Weapon 1', item: item('one', [
      '4% increased Cold Damage per 2% Missing Cold Resistance, up to a maximum of 100%',
    ]) }]));
    expect(db.sum('INC', 'ColdDamage')).toBe(48);
    expect(db.sum('INC', 'ElementalDamage')).toBe(0);
  });

  it('Polymath counts distinct active mastery types and excludes replaced masteries', () => {
    const previous = getGemsForGame('poe1');
    try {
      const spell = def('spell', 'Synthetic Spell', { castTime: 1, baseCritChance: 0, baseDamage: { Cold: [100, 100] } });
      setRegisteredGems('poe1', [spell]);
      const version = '3_30_wave12_masteries';
      const node = (id: number, name: string): PassiveNode => ({ id, name: { en: name, zh: name }, kind: 'mastery', x: 0, y: 0, adjacent: [], stats: [] });
      registerTreeData({ ...getTreeForGame('poe1'), version, isOfficialFull: false, nodes: {
        1: node(1, 'Life Mastery'), 2: node(2, 'Life Mastery'), 3: node(3, 'Mana Mastery'),
      } });
      const build = createEmptyBuild('poe1');
      build.tree = { ...build.tree, treeVersion: version, allocatedNodeIds: [1, 2, 3], masteryEffects: {
        1: '+10 to maximum Life', 2: '+20 to maximum Life', 3: '+10 to maximum Mana',
      }, nodeOverrides: { 3: { name: 'Runegraft of the Fortress', stats: ['40% increased Global Defences'] } } };
      build.config.usePowerCharges = false;
      build.skills = [{ id: 'main', label: 'Main', enabled: true, gems: [gem('spell')] }];
      build.mainSkillGroupId = 'main';
      const base = calculateBuild(build).offence.averageHit;
      build.config.customMods = '3% more Damage for each different type of Mastery you have Allocated';
      expect(calculateBuild(build).offence.averageHit / base).toBeCloseTo(1.03, 4);
      delete build.tree.nodeOverrides;
      expect(calculateBuild(build).offence.averageHit / base).toBeCloseTo(1.06, 4);
    } finally { setRegisteredGems('poe1', previous); }
  });

  it.each(['Ballista Totem', 'Spell Totem'])('%s propagates the Totem keyword into damage and speed queries', (supportName) => {
    const previous = getGemsForGame('poe1');
    try {
      const attack = supportName === 'Ballista Totem';
      const active = def('active', 'Synthetic Skill', { castTime: 1, baseCritChance: 0, baseDamage: { Cold: [100, 100] },
        tags: attack ? ['attack', 'projectile', 'bow'] : ['spell'],
        modFlags: attack ? ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile | ModFlag.Bow : ModFlag.Spell | ModFlag.Hit,
        keywordFlags: attack ? KeywordFlag.Attack | KeywordFlag.Hit : KeywordFlag.Spell | KeywordFlag.Hit,
        skillTypes: attack ? ['Attack', 'Projectile', 'RangedAttack', 'Damage'] : ['Spell', 'Damage'],
        attackDamageMultiplierPct: 100 });
      const support = def('support', supportName, { category: 'support', tags: ['support'] });
      setRegisteredGems('poe1', [active, support]);
      const version = `3_30_wave12_${attack ? 'ballista' : 'spell'}`;
      registerTreeData({ ...getTreeForGame('poe1'), version, isOfficialFull: false, nodes: {
        1: { id: 1, name: { en: 'Synthetic Totem Notable', zh: '图腾' }, kind: 'notable', x: 0, y: 0, adjacent: [],
          stats: ['40% increased Totem Damage', attack ? 'Attacks used by Totems have 40% increased Attack Speed' : 'Spells Cast by Totems have 40% increased Cast Speed'] },
      } });
      const build = createEmptyBuild('poe1');
      build.level = 90;
      build.tree = { ...build.tree, treeVersion: version, allocatedNodeIds: [] };
      build.config = { ...build.config, enemyArmour: 0, enemyEvasion: 0, usePowerCharges: false };
      if (attack) {
        build.items = { bow: { ...item('bow', []), weaponStats: { weaponType: 'Bow', twoHanded: true,
          physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0 } } };
        build.equipped = { 'Weapon 1': 'bow' };
      }
      build.skills = [{ id: 'main', label: 'Totem', enabled: true, gems: [gem('active'), gem('support')] }];
      build.mainSkillGroupId = 'main';
      const base = calculateBuild(build).offence;
      build.tree.allocatedNodeIds = [1];
      const allocated = calculateBuild(build).offence;
      expect(allocated.averageHit / base.averageHit).toBeCloseTo(1.4, 3);
      expect(allocated.speed / base.speed).toBeCloseTo(1.4, 1);
    } finally { setRegisteredGems('poe1', previous); }
  });
});
