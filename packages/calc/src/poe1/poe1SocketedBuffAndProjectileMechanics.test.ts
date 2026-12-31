// Originally wave11Worker2Poe1SpellsProj.test.ts.
import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type GemDefinition, type Item } from '@webpob/core';
import { createEmptyBuild, getGemsForGame, getTreeForGame, registerTreeData, setRegisteredGems } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import { resolveEffectiveBuffGemLevel } from '../multiPartAndMetaRuntime.js';

function def(id: string, name: string, extra: Partial<GemDefinition> = {}): GemDefinition {
  return { id, name: { en: name, zh: name }, game: 'poe1', category: 'active', color: 'blue',
    tags: ['spell'], modFlags: ModFlag.Spell | ModFlag.Hit, keywordFlags: KeywordFlag.Spell | KeywordFlag.Hit,
    stats: [], ...extra };
}
const gem = (gemId: string, level = 20) => ({ gemId, instanceId: gemId, level, quality: 0, enabled: true });
const item = (explicits: string[]): Item => ({ id: 'ring', name: 'Synthetic Socketed Ring', baseName: 'Ring',
  rarity: 'RARE', slotType: 'Ring 1', quality: 0, implicits: [], explicits });

// Mechanism coverage; matching upstream golden fixtures are integrated by the coordinator.
describe('Wave 11 Worker 2 — PoE 1 spell and projectile regressions', () => {
  it.each([[0, 0], [1, 0], [25, 12], [50, 25]])('Replica Heatshiver scales from %s%% enemy Shock, yielding %s%% extra cold', (shock, expected) => {
    const db = new ModDB();
    db.addMods(parseModLines(['Gain 1% of Lightning Damage as Extra Cold Damage per 2% Shock Effect on Enemy'], 'Synthetic Helmet', { game: 'poe1' }));
    db.addMods(parseModLines(['200% increased Effect of Shock'], 'Synthetic Ailment Effect', { game: 'poe1' }));
    db.setMultiplier('EnemyShockEffect', shock);
    expect(db.sum('BASE', 'LightningDamageGainAsCold')).toBe(expected);
    expect(db.sum('BASE', 'PhysicalDamageGainAsCold')).toBe(0);
  });

  it('buff levels combine socketed and global bonuses with the strongest enabled Empower', () => {
    const shield = def('shield', 'Frost Shield');
    const empower = def('empower', 'Empower', { category: 'support', tags: ['support'] });
    const group = { id: 'buff', label: 'Buff', enabled: true,
      gems: [gem('shield', 21), gem('empower', 3), { ...gem('empower', 4), instanceId: 'disabled', enabled: false }] };
    const db = new ModDB();
    db.addMod({ name: 'GemLevel:spell', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    const lookup = (id: string) => [shield, empower].find((d) => d.id === id);
    expect(resolveEffectiveBuffGemLevel(shield, group.gems[0]!, group, db, lookup,
      item(['+5 to Level of Socketed Gems']))).toBe(34); // Empower itself becomes level 8 (+7 supported levels).
    group.gems[1]!.enabled = false;
    expect(resolveEffectiveBuffGemLevel(shield, group.gems[0]!, group, db, lookup,
      item(['+5 to Level of Socketed Gems']))).toBe(27);
  });

  it('Frost Shield uses socketed effective level when applying staged base spell critical chance', () => {
    const previous = getGemsForGame('poe1');
    try {
      const spell = def('spell', 'Synthetic Spell', { baseCritChance: 5, castTime: 1, baseDamage: { Cold: [100, 100] } });
      const shield = def('shield', 'Frost Shield', { levelScaling: {
        21: { compiledMods: [{ name: 'CritChance', type: 'BASE', value: 0.4, flags: ModFlag.Spell, keywordFlags: 0 }] },
        26: { compiledMods: [{ name: 'CritChance', type: 'BASE', value: 0.49, flags: ModFlag.Spell, keywordFlags: 0 }] },
      } });
      setRegisteredGems('poe1', [spell, shield]);
      const build = createEmptyBuild('poe1');
      build.tree.allocatedNodeIds = [];
      build.config.usePowerCharges = false;
      build.config.rawInputs = { frostShieldStages: 4 };
      build.items = { ring: item(['+5 to Level of Socketed Gems']) };
      build.equipped = { 'Ring 1': 'ring' };
      build.skills = [{ id: 'main', label: 'Main', enabled: true, gems: [gem('spell')] },
        { id: 'buff', label: 'Shield', enabled: true, slot: 'Ring 1', gems: [gem('shield', 21)] }];
      build.mainSkillGroupId = 'main';
      expect(calculateBuild(build).offence.critChance).toBe(6.96);
    } finally { setRegisteredGems('poe1', previous); }
  });

  it('Sigil of Power uses effective socketed level for its staged added lightning damage', () => {
    const previous = getGemsForGame('poe1');
    try {
      const spell = def('spell', 'Synthetic Spell', { baseCritChance: 0, castTime: 1, baseDamage: { Lightning: [100, 100] }, damageEffectivenessPct: 100 });
      const sigil = def('sigil', 'Sigil of Power', { levelScaling: {
        20: { compiledMods: [
          { name: 'LightningMin', type: 'BASE', value: 10, flags: 0, keywordFlags: 0 },
          { name: 'LightningMax', type: 'BASE', value: 20, flags: 0, keywordFlags: 0 },
        ] },
        25: { compiledMods: [
          { name: 'LightningMin', type: 'BASE', value: 20, flags: 0, keywordFlags: 0 },
          { name: 'LightningMax', type: 'BASE', value: 40, flags: 0, keywordFlags: 0 },
        ] },
      } });
      setRegisteredGems('poe1', [spell, sigil]);
      const build = createEmptyBuild('poe1');
      build.tree.allocatedNodeIds = [];
      build.config.usePowerCharges = false;
      build.config.rawInputs = { sigilOfPowerStages: 4 };
      build.items = { ring: item(['+5 to Level of Socketed Gems']) };
      build.equipped = { 'Ring 1': 'ring' };
      build.skills = [{ id: 'main', label: 'Main', enabled: true, gems: [gem('spell')] },
        { id: 'buff', label: 'Sigil', enabled: true, slot: 'Ring 1', gems: [gem('sigil')] }];
      build.mainSkillGroupId = 'main';
      const buffed = calculateBuild(build).offence.averageHit;
      build.skills[1]!.enabled = false;
      expect(buffed / calculateBuild(build).offence.averageHit).toBeCloseTo(2.2, 4);
    } finally { setRegisteredGems('poe1', previous); }
  });

  it('a Runegraft replaces the chosen mastery effect while retaining its replacement defence modifier', () => {
    const previous = getGemsForGame('poe1');
    try {
      const spell = def('spell', 'Synthetic Spell', { baseCritChance: 0, castTime: 1, baseDamage: { Cold: [100, 100] } });
      setRegisteredGems('poe1', [spell]);
      const version = '3_30_wave11_runegraft';
      registerTreeData({ ...getTreeForGame('poe1'), version, isOfficialFull: false, nodes: {
        1: { id: 1, name: { en: 'Synthetic Mastery', zh: '专精' }, kind: 'mastery', x: 0, y: 0, stats: [], adjacent: [] },
      } });
      const build = createEmptyBuild('poe1');
      build.tree = { ...build.tree, treeVersion: version, allocatedNodeIds: [1], masteryEffects: { 1: '100% increased Spell Damage' } };
      build.config.usePowerCharges = false;
      build.skills = [{ id: 'main', label: 'Main', enabled: true, gems: [gem('spell')] }];
      build.mainSkillGroupId = 'main';
      build.items = { body: { ...item([]), id: 'body', slotType: 'Body Armour', armourStats: { armour: 100 }, localStatsPrecomputed: true } };
      build.equipped = { 'Body Armour': 'body' };
      const original = calculateBuild(build);
      build.tree.nodeOverrides = { 1: { name: 'Runegraft of the Fortress', stats: ['40% increased Global Defences'] } };
      const replacement = calculateBuild(build);
      expect(replacement.offence.averageHit / original.offence.averageHit).toBeCloseTo(0.5, 4);
      expect(replacement.defence.armour / original.defence.armour).toBeCloseTo(1.4, 4);
    } finally { setRegisteredGems('poe1', previous); }
  });

  it.each([undefined, 0, 1, 5, 10])('Mine Mastery requires configured active mines (%s)', (mines) => {
    const previous = getGemsForGame('poe1');
    try {
      const mine = def('mine', 'Synthetic Mine', { tags: ['spell', 'mine'], skillTypes: ['Spell', 'Damage', 'Mine'],
        baseCritChance: 0, castTime: 1, baseDamage: { Cold: [100, 100] }, compiledMods: [
          { name: 'MineNearbyEnemyDmgTakenCap', type: 'BASE', value: 10, flags: 0, keywordFlags: 0 },
        ] });
      setRegisteredGems('poe1', [mine]);
      const build = createEmptyBuild('poe1');
      build.level = 90;
      build.tree.allocatedNodeIds = [];
      build.config = { ...build.config, enemyIsBoss: 'None', enemyColdResist: 0,
        enemyShocked: false, usePowerCharges: false, useFrenzyCharges: false,
        rawInputs: mines === undefined ? {} : { activeMineCount: mines } };
      build.skills = [{ id: 'main', label: 'Mine', enabled: true, gems: [gem('mine')] }];
      build.mainSkillGroupId = 'main';
      const withMastery = calculateBuild(build).offence.averageHit;
      setRegisteredGems('poe1', [{ ...mine, compiledMods: [] }]);
      const withoutMastery = calculateBuild(build).offence.averageHit;
      expect(withMastery / withoutMastery).toBeCloseTo(1 + Math.min(10, (mines ?? 0) * 2) / 100, 4);
    } finally { setRegisteredGems('poe1', previous); }
  });
});
