import { readFileSync } from 'node:fs';
import type { BuildConfig, GameId } from '@webpob/core';
import { createEmptyBuild, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { beforeAll, describe, expect, it } from 'vitest';
import { calculateBuild } from './engine.js';
import { parseConditionalSuffix } from './modTagEval.js';

type Gem = CompactGemsPayload['gems'][number];
const spell: Gem = {
  id: 'round2_spell', en: 'Test Projectile', cat: 'active', color: 'blue',
  tags: ['spell', 'projectile'], stypes: ['Spell', 'Hit', 'Projectile', 'Damage'],
  ct: 1, cc: 20, bd: { Fire: [100, 100] },
};
const critFlags: Gem[] = ['CritChanceLucky', 'CritChanceUnlucky', 'CritChanceCannotBeRerolled'].map(name => ({
  ...spell, id: name, en: name, cat: 'support', cmods: [{ n: name, t: 'FLAG', v: true }],
}));
const dazedSupport: Gem = {
  ...spell, id: 'round2_dazed', en: 'Test Dazed Support', cat: 'support',
  cmods: [{ n: 'Damage', t: 'MORE', v: 25, tags: [{ type: 'ActorCondition', actor: 'enemy', var: 'Dazed' }] }],
};
const comboStatSupport: Gem = {
  ...spell, id: 'round2_combo_stat', en: 'Test Combo Stat Support', cat: 'support',
  cmods: [{ n: 'Damage', t: 'MORE', v: 5, tags: [{ type: 'PerStat', stat: 'Combo', div: 1 }] }],
};
beforeAll(() => {
  const gemsUrl = new URL('../../../apps/web/public/data/poe2-gems.json', import.meta.url);
  const { gems } = JSON.parse(readFileSync(gemsUrl, 'utf8')) as CompactGemsPayload;
  const melee = gems.filter(gem => ['poe2_icestrike', 'poe2_culminationsupport', 'poe2_culminationsupporttwo'].includes(gem.id));
  const poe1Gems = [spell, ...critFlags];
  const poe2Gems = [spell, dazedSupport, comboStatSupport, ...melee];
  registerGemsData('poe1', { game: 'poe1', gems: poe1Gems, count: poe1Gems.length });
  registerGemsData('poe2', { game: 'poe2', gems: poe2Gems, count: poe2Gems.length });
});

function fixture(game: GameId, customMods = '', rawInputs: BuildConfig['rawInputs'] = {},
  gemIds = [spell.id]) {
  const build = createEmptyBuild(game);
  build.level = 20;
  build.tree = { ...build.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  build.config = { ...build.config, enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0,
    enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    useFrenzyCharges: false, usePowerCharges: false, useEnduranceCharges: false, rawInputs, customMods };
  build.mainSkillGroupId = 'main';
  build.skills = [{ id: 'main', label: 'Test Skill', enabled: true, includeInFullDps: true,
    gems: gemIds.map(gemId => ({ gemId, instanceId: gemId, level: 1, quality: 0, enabled: true })) }];
  return build;
}

function comboBuild(support: string, rawInputs: BuildConfig['rawInputs'], customMods = '') {
  const build = fixture('poe2', customMods, rawInputs, ['poe2_icestrike', support]);
  build.items = { weapon: { id: 'weapon', name: 'Test Quarterstaff', baseName: 'Test Quarterstaff',
    rarity: 'NORMAL', slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Quarterstaff', twoHanded: true, physicalMin: 100, physicalMax: 100,
      attacksPerSecond: 2, critChance: 0 } } };
  build.equipped = { 'Weapon 1': 'weapon' };
  return calculateBuild(build).offence.averageHit;
}

describe('Combat configuration', () => {
  it.each([
    ['poe2_culminationsupport', 0.03], ['poe2_culminationsupporttwo', 0.04],
  ] as const)('applies Combo to %s and preserves explicit stack and consumption counts', (support, perCombo) => {
    const damageMod = 'Skills deal 10% increased Damage per Combo consumed';
    const baseline = comboBuild(support, {});
    expect(baseline).toBeGreaterThan(0);
    expect(comboBuild(support, { multiplierCombo: -5 })).toBe(baseline);
    expect(comboBuild(support, { multiplierCombo: 4 }) / baseline).toBeCloseTo(1 + 4 * perCombo, 1);
    expect(comboBuild(support, { multiplierComboConsumed: 4 }) / baseline).toBeCloseTo(1 + 4 * perCombo, 1);
    expect(comboBuild(support, { multiplierComboStacks: 4 }, damageMod) /
      comboBuild(support, { multiplierComboStacks: 4 })).toBeGreaterThan(1);
    const explicit = { multiplierComboConsumed: 2, multiplierComboStacks: 0, multiplierCombo: 8 };
    expect(comboBuild(support, explicit, damageMod)).toBe(comboBuild(support, {}, '20% increased Damage'));
  });

  it('publishes Combo as a stat as well as a multiplier', () => {
    const calculate = (combo: number) => calculateBuild(fixture('poe2', '', { multiplierCombo: combo },
      [spell.id, comboStatSupport.id])).offence.averageHit;
    expect(calculate(4) / calculate(0)).toBeCloseTo(8.5 / 7, 4);
  });

  describe.each(['poe1', 'poe2'] as const)('%s leech', game => {
    it.each(['while Leeching', 'while Leeching Life', 'while Leeching Mana', 'while Leeching Energy Shield',
      "if you've Leeched Recently", 'if you have Leeched Life Recently', "if you've Leeched Mana Recently",
      'if you have Leeched Energy Shield Recently'])('activates damage %s', clause => {
      const line = `40% increased Damage ${clause}`;
      const base = calculateBuild(fixture(game)).offence.averageHit;
      expect(calculateBuild(fixture(game, line)).offence.averageHit).toBe(base);
      expect(calculateBuild(fixture(game, line, { conditionLeechedRecently: true })).offence.averageHit / base)
        .toBeCloseTo(game === 'poe2' ? 9.5 / 7 : 1.4);
    });

    it('raises evasion while Leeching and respects an explicit false Leeching condition', () => {
      const mods = '+1000 to Evasion Rating\n40% increased Evasion while Leeching';
      const base = calculateBuild(fixture(game, mods)).defence.evasion;
      const raw = { conditionLeechedRecently: true };
      expect(calculateBuild(fixture(game, mods, raw)).defence.evasion).toBeGreaterThan(base);
      expect(calculateBuild(fixture(game, mods, { ...raw, conditionLeeching: false })).defence.evasion).toBe(base);
    });

    it.each(['Life', 'Mana', 'Energy Shield'])('respects explicit false while Leeching %s', pool => {
      const raw = { conditionLeechedRecently: true, [`conditionLeeching${pool.replace(' ', '')}`]: false };
      const mods = `40% more Damage while Leeching ${pool}`;
      expect(calculateBuild(fixture(game, mods, raw)).offence.averageHit).toBe(calculateBuild(fixture(game)).offence.averageHit);
    });
  });

  it('recognizes recent leech prefixes and accepts a specific recent pool', () => {
    expect(parseConditionalSuffix('If you have Leeched Energy Shield Recently, 20% more Damage')).toEqual({
      baseLine: '20% more Damage',
      tags: [{ type: 'Condition', var: 'LeechedRecently', varList: ['LeechedRecently', 'LeechedEnergyShieldRecently'] }],
    });
    const line = "20% more Damage if you've Leeched Energy Shield Recently";
    const base = calculateBuild(fixture('poe1', line)).offence.averageHit;
    const raw = { conditionLeechedEnergyShieldRecently: true };
    expect(calculateBuild(fixture('poe1', line, raw)).offence.averageHit / base).toBeCloseTo(1.2);
  });

  it.each([
    ['Life Flask in the past 8 seconds', 8.5 / 7, 1],
    ['Mana Flask in the past 8 seconds', 1, 8.5 / 7],
    ['Flask in the past 8 seconds', 8.5 / 7, 8.5 / 7],
    ['Life Flask Recently', 8.5 / 7, 1],
    ['Mana Flask Recently', 1, 1],
    ['Flask Recently', 8.5 / 7, 8.5 / 7],
  ] as const)('gates %s damage by the matching flask control', (clause, life, mana) => {
    const line = `20% more Damage if you've used a ${clause}`;
    const base = calculateBuild(fixture('poe2')).offence.averageHit;
    const damage = (raw: BuildConfig['rawInputs']) => calculateBuild(fixture('poe2', line, raw)).offence.averageHit;
    expect(damage({})).toBe(base);
    expect(damage({ conditionUsedLifeFlaskInPast8Sec: true }) / base).toBeCloseTo(life);
    expect(damage({ conditionUsedManaFlaskInPast8Sec: true }) / base).toBeCloseTo(mana);
  });

  it.each(['Life', 'Mana'])('applies %s Flask Recently from a dedicated toggle or an active equipped flask', pool => {
    const line = `20% more Damage if you have used a ${pool} Flask Recently`;
    const build = fixture('poe2', line);
    const slot = pool === 'Life' ? 'Flask 1' : 'Flask 2';
    build.items.flask = { id: 'flask', name: 'Test Flask', baseName: `Ultimate ${pool} Flask`,
      rarity: 'NORMAL', slotType: slot, quality: 0, implicits: [], explicits: [] };
    build.equipped[slot] = 'flask';
    const base = calculateBuild(build).offence.averageHit;
    build.config.rawInputs = { [`conditionUsed${pool}FlaskRecently`]: true };
    expect(calculateBuild(build).offence.averageHit / base).toBeCloseTo(8.5 / 7, 4);
    build.config.rawInputs = { [`conditionUsing${pool}Flask`]: true };
    expect(calculateBuild(build).offence.averageHit / base).toBeCloseTo(8.5 / 7, 4);
    build.config.rawInputs = {};
    build.activeFlaskSlots = { [slot]: true };
    expect(calculateBuild(build).offence.averageHit / base).toBeCloseTo(8.5 / 7, 4);
  });

  it.each(['recently', 'in the past 4 seconds', 'in the past 1 second'])('regenerates life per 8 life spent %s', clause => {
    const line = `Regenerate 1 Life per second per 8 Life spent ${clause}`;
    const base = calculateBuild(fixture('poe2', line)).defence.lifeRegen;
    expect(calculateBuild(fixture('poe2', line, { multiplierLifeSpentRecently: 800 })).defence.lifeRegen - base).toBe(100);
  });

  it('scales projectile hit DPS & crit chance for each pierce, honoring skillPierceCount and clamping to PierceCount', () => {
    const line =
      'Projectiles Pierce 2 additional Targets\n+100% Surpassing chance to Pierce a target\nProjectiles deal 15% increased Damage with Hits for each time they have Pierced\nProjectiles have 50% increased Critical Hit chance for each time they have Pierced';
    const base = calculateBuild(fixture('poe2', line)).offence;
    expect(base.hitDps).toBeGreaterThan(0);
    // Max PierceCount = 2 + 100/100 = 3; skillPierceCount=4 clamps to 3 (+45% hit damage, +150% crit chance)
    const pierced3 = calculateBuild(fixture('poe2', line, { skillPierceCount: 4 })).offence;
    const expected3 = calculateBuild(
      fixture('poe2', '45% increased Projectile Damage\n150% increased Projectile Critical Hit Chance'),
    ).offence;
    expect(pierced3.hitDps).toBeCloseTo(expected3.hitDps, 2);
    expect(pierced3.critChance).toBeCloseTo(expected3.critChance, 2);
    // Legacy multiplierPiercedCount alias remains supported when <= max PierceCount
    const legacy2 = calculateBuild(fixture('poe2', line, { multiplierPiercedCount: 2 })).offence;
    const expected2 = calculateBuild(
      fixture('poe2', '30% increased Projectile Damage\n100% increased Projectile Critical Hit Chance'),
    ).offence;
    expect(legacy2.hitDps).toBeCloseTo(expected2.hitDps, 2);
  });

  it.each([
    ['Pinned', 'conditionEnemyPinned'], ['Immobilised', 'conditionEnemyPinned'], ['Dazed', 'conditionEnemyDazed'],
  ])('raises damage against %s enemies when %s is enabled', (status, key) => {
    const line = `20% more Damage against ${status} Enemies`;
    const base = calculateBuild(fixture('poe2', line)).offence.averageHit;
    expect(calculateBuild(fixture('poe2', line, { [key]: true })).offence.averageHit / base).toBeCloseTo(8.5 / 7, 4);
  });

  it('propagates Dazed to the enemy actor for actor-scoped modifiers', () => {
    const gems = [spell.id, dazedSupport.id];
    const base = calculateBuild(fixture('poe2', '', {}, gems)).offence.averageHit;
    expect(calculateBuild(fixture('poe2', '', { conditionEnemyDazed: true }, gems)).offence.averageHit / base).toBeCloseTo(8.5 / 7, 4);
  });
});

describe('Combat modifier flags', () => {
  it('uses the lowest enemy elemental resistance inside Presence and disables Sacred Flame outside Presence', () => {
    const build = fixture('poe2');
    Object.assign(build.config, { enemyFireResist: 50, enemyColdResist: 10, enemyLightningResist: 30 });
    const base = calculateBuild(build);
    build.items.sceptre = {
      id: 'sceptre',
      name: 'Sacred Flame',
      baseName: 'Shrine Sceptre',
      slotType: 'Weapon 1',
      rarity: 'UNIQUE',
      quality: 0,
      implicits: [],
      explicits: ['Enemies in your Presence Resist Elemental Damage based on their Lowest Resistance'],
    };
    build.equipped['Weapon 1'] = 'sceptre';
    const inPresence = calculateBuild(build);
    const fireResistance = (result: typeof inPresence) =>
      result.breakdowns.find(b => b.label === 'Fire Penetration & Enemy Res')?.note;
    expect(fireResistance(base)).toContain('Effective 50%');
    expect(fireResistance(inPresence)).toContain('Effective 10%');
    expect(inPresence.offence.hitDps / base.offence.hitDps).toBeCloseTo(0.9 / 0.5);
    // At distance 100 (> 40 PresenceRadius), Sacred Flame stops applying
    build.config.rawInputs = { enemyDistance: 100 };
    const outOfPresence = calculateBuild(build);
    expect(fireResistance(outOfPresence)).toContain('Effective 50%');
    expect(outOfPresence.offence.hitDps).toBeCloseTo(base.offence.hitDps, 2);
  });

  it('prevents lucky crits with the parsed Maligaro modifier in PoE 2', () => {
    const lucky = 'Your Critical Hit Chance is Lucky';
    const base = calculateBuild(fixture('poe2')).offence.critChance;
    expect(base).toBe(20);
    expect(calculateBuild(fixture('poe2', lucky)).offence.critChance).toBe(36);
    expect(calculateBuild(fixture('poe2', `${lucky}\nYour Critical Hit Chance cannot be Rerolled`)).offence.critChance).toBe(base);
  });

  it.each([['CritChanceLucky', 36], ['CritChanceUnlucky', 4]] as const)('suppresses %s with the shared no-reroll flag', (flag, critChance) => {
    const gems = [spell.id, flag];
    expect(calculateBuild(fixture('poe1', '', {}, gems)).offence.critChance).toBe(critChance);
    expect(calculateBuild(fixture('poe1', '', {}, [...gems, 'CritChanceCannotBeRerolled'])).offence.critChance).toBe(20);
  });

  it('moves maximum block bonuses to all four resistance caps and preserves a block override', () => {
    const mods = '+100% Chance to Block Attack Damage\n+100% Chance to Block Spell Damage\n+10% to maximum Block Chance';
    const base = calculateBuild(fixture('poe2', mods)).defence;
    const line = 'Modifiers to Maximum Block Chance instead apply to Maximum Resistances';
    const build = fixture('poe2', `${mods}\n${line}\n+10% to maximum Fire Resistance`);
    const defence = calculateBuild(build).defence;
    expect(defence).toMatchObject({ fireMaxResist: 90, coldMaxResist: 85, lightningMaxResist: 85, chaosMaxResist: 85 });
    expect(defence.blockChance).toBe(base.blockChance - 10);
    expect(defence.spellBlockChance).toBe(base.spellBlockChance - 10);
    build.config.customMods += '\nMaximum Block Chance is 50%';
    expect(calculateBuild(build).defence).toMatchObject({ blockChance: 50, spellBlockChance: 50 });
    build.config.customMods += '\nChaos Inoculation';
    const immune = calculateBuild(build).defence;
    expect(immune.life).toBe(1);
    expect(immune.mitigationBreakdown?.byType.find(row => row.damageType === 'Chaos')?.totalTakenMult).toBe(0);
  });
});
