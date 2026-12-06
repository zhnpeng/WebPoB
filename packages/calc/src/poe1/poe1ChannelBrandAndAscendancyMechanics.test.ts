// Originally wave12Worker1Poe1ChannelBrand.test.ts.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { type Item, type PassiveNode } from '@webpob/core';
import { createSamplePoe1Build, registerGemsData } from '@webpob/data';
import { applyPreStatAscendancyMechanics } from '../ascendancyMods.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';

beforeAll(() => registerGemsData('poe1', { game: 'poe1', count: 5, gems: [
  { id: 'w12_attack', en: 'Synthetic Attack', cat: 'active', color: 'red', tags: ['attack', 'melee'],
    stypes: ['Attack', 'Melee'], am: 100, cc: 0 },
  { id: 'w12_spell', en: 'Synthetic Lightning Spell', cat: 'active', color: 'blue', tags: ['spell', 'lightning'],
    stypes: ['Spell', 'Damage'], ct: 1, cc: 0, bd: { Lightning: [100, 100] } },
  ...[100, 300, 400].map((partDot) => ({
    id: `w12_dot_${partDot}`, en: `Synthetic Dot ${partDot}`, cat: 'active' as const, color: 'blue' as const,
    tags: ['spell', 'cold', 'duration'], stypes: ['Spell', 'DamageOverTime', 'Duration'], ct: 1, cc: 0,
    sdata: { ColdDot: 100, dotIsSpell: true, duration: 4 },
    ls: { 21: { sdata: { ColdDot: 200 } } },
    parts: [{ idx: 1, name: 'Synthetic part', spell: true,
      sdata: { ColdDot: partDot === 400 ? 100 : partDot, dotIsSpell: true, duration: 4 },
      ...(partDot === 400 ? { ls: { 21: { sdata: { ColdDot: 400 } } } } : {}) }],
  })),
] }));

function buildFor(gemId = 'w12_attack') {
  const build = createSamplePoe1Build();
  build.tree = { ...build.tree, allocatedNodeIds: [], masteryEffects: {}, socketedJewels: {} };
  build.activeWeaponSet = 1;
  const weapon: Item = { id: 'weapon', rarity: 'RARE', name: 'Synthetic Sword', baseName: 'Test Sword',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Sword', twoHanded: false, physicalMin: 100, physicalMax: 100,
      attacksPerSecond: 1, critChance: 0 } };
  build.items = { weapon };
  build.equipped = { 'Weapon 1': 'weapon' };
  build.skills = [{ id: 'main', label: 'Synthetic skill', enabled: true,
    gems: [{ instanceId: 'main', gemId, enabled: true, level: 21, quality: 0 }] }];
  build.mainSkillGroupId = 'main';
  build.config = { ...build.config, enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0,
    enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    usePowerCharges: false, useFrenzyCharges: false, useEnduranceCharges: false,
    enemyShocked: false, shockValue: 0, customMods: '', rawInputs: {}, rage: 0 };
  return build;
}

describe('PoE 1 channel, brand and ascendancy regression mechanisms', () => {
  it('reads Rage mastery Intimidate from the enemy actor and applies it once', () => {
    const build = buildFor();
    const baseline = calculateBuild(build).offence.averageHit;
    build.tree.masteryEffects = { 9471: 'Nearby Enemies are Intimidated while you have Rage' };
    expect(calculateBuild(build).offence.averageHit).toBe(baseline);
    build.config.rage = 10;
    const withMastery = calculateBuild(build).offence.averageHit;
    build.tree.masteryEffects = {};
    const withRage = calculateBuild(build).offence.averageHit;
    expect(withMastery).toBeCloseTo(withRage * 1.1, 1);
    build.tree.masteryEffects = { 9471: 'Nearby Enemies are Intimidated while you have Rage' };
    build.config.enemyIntimidated = true;
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(withMastery, 2);
  });

  it('does not auto-enable Intimidate from chance-on-hit without config, while guaranteed Intimidate does not stack', () => {
    const build = buildFor();
    const baseline = calculateBuild(build).offence.averageHit;
    build.config.customMods = '10% chance to Intimidate Enemies for 4 seconds on Hit with Attacks';
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline, 2);
    build.config.enemyIntimidated = true;
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * 1.1, 2);
    build.config.enemyIntimidated = false;
    build.config.customMods = 'Nearby Enemies are Intimidated';
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * 1.1, 2);
    build.config.enemyIntimidated = true;
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * 1.1, 2);
  });

  it('retains the official level-5 threshold for Awakened Melee Physical Intimidate', () => {
    const payload = JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe1-gems.json', import.meta.url), 'utf8'));
    const gem = payload.gems.find((entry: { en: string }) => entry.en === 'Awakened Melee Physical Damage');
    const magnitude = (mods: Array<{ n: string; v: number }>) => mods.find((mod) => mod.n === 'IntimidateOnHitChance')?.v ?? 0;
    expect(magnitude(gem.ls['4'].cmods)).toBe(0);
    expect(magnitude(gem.ls['5'].cmods)).toBe(10);
    expect(magnitude(gem.cmods)).toBe(10);
  });

  it('publishes Soul Drinker ES overleech for a granted notable', () => {
    const db = new ModDB();
    const granted: PassiveNode = { id: 900012, name: { en: 'Soul Drinker', zh: '灵魂吸取' },
      kind: 'notable', x: 0, y: 0, adjacent: [], stats: [
        'Energy Shield Leech effects are not removed at Full Energy Shield',
      ] };
    applyPreStatAscendancyMechanics({ game: 'poe1', db, allocatedNodes: [granted] });
    expect(db.flag('CanLeechEnergyShieldOnFullEnergyShield')).toBe(true);
  });

  it('uses semantic weapon-type text to enable all one-handed melee weapon modifiers', () => {
    const build = buildFor();
    const baseline = calculateBuild(build).offence.averageHit;
    build.config.customMods = '20% increased Damage with Axes\n30% increased Damage with Claws';
    expect(calculateBuild(build).offence.averageHit).toBe(baseline);
    build.items.weapon!.explicits.push('Counts as all One Handed Melee Weapon Types');
    const allTypes = calculateBuild(build).offence.averageHit;
    build.config.customMods = '50% increased Attack Damage';
    expect(calculateBuild(build).offence.averageHit).toBe(allTypes);
  });

  it.each([[100, 200], [300, 300], [400, 400]])(
    'scales level-20 part default %s while retaining distinct part and level-table values', (part, expected) => {
      const build = buildFor(`w12_dot_${part}`);
      const result = calculateBuild(build).offence;
      expect(result.totalDps - result.hitDps).toBeCloseTo(expected, 2);
    });

  it('keeps potential Shock magnitude separate from actually being Shocked', () => {
    const build = buildFor('w12_spell');
    const baseline = calculateBuild(build).offence.averageHit;
    build.config.customMods = 'Shocks from your Hits always increase Damage taken by at least 25%\n20% increased Effect of Non-Damaging Ailments';
    expect(calculateBuild(build).offence.averageHit).toBe(baseline);
    build.config.enemyShocked = true;
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * 1.3, 2);
  });
});
