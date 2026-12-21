import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type Item } from '@webpob/core';
import { createEmptyBuild, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { computeGroupOffence } from '../calcOffence.js';
import { ModDB } from '../modDb.js';
import { calculateBuild } from '../engine.js';

const gems = JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8')) as CompactGemsPayload;
beforeAll(() => {
  // No mine gem is shipped in 1.0. Give a test skill that keyword explicitly.
  const synthetic = ['mine', 'alternating'].map(id => ({
    id: 'poe2_' + id, en: 'Synthetic ' + id, cat: 'active' as const, color: 'red' as const,
    tags: ['attack', id], stypes: ['Attack', 'Hit', ...(id === 'mine' ? ['Mine'] : [])],
    am: 100, sdata: { showAverage: true },
  }));
  const traps = ['ThrowsTrap', 'TriggeredByTrap'].map(type => ({
    id: 'poe2_' + type.toLowerCase(), en: 'Synthetic ' + type, cat: 'active' as const, color: 'green' as const,
    tags: ['attack'], stypes: ['Attack', type, 'Hit'], am: 100,
    sdata: { cooldown: type === 'ThrowsTrap' ? 6 : 0, showAverage: type !== 'ThrowsTrap' },
  }));
  registerGemsData('poe2', { ...gems, count: gems.count + synthetic.length + traps.length, gems: [...gems.gems, ...synthetic, ...traps] });
});

// Match the weapon speeds used in the fe64d19f LuaJIT probes. Flat damage
// isolates the per-part multipliers from weapon rolls, accuracy and crit.
const speeds = { Bow: 1.2, Mace: 1.35, Quarterstaff: 1.4, Dagger: 1.85, Trap: 1.8 };
function skill(name: string, weapon?: keyof typeof speeds, part = 1, customMods = ''): Build {
  const b = createEmptyBuild('poe2');
  b.level = 90;
  b.tree.allocatedNodeIds = [];
  b.items = {};
  b.equipped = {};
  if (weapon) {
    const item: Item = {
      id: 'main', name: 'Synthetic weapon', baseName: weapon, slotType: 'Weapon 1', rarity: 'NORMAL',
      quality: 0, implicits: [], explicits: [], weaponStats: {
        weaponType: weapon, twoHanded: weapon === 'Bow' || weapon === 'Quarterstaff',
        physicalMin: 100, physicalMax: 100, attacksPerSecond: speeds[weapon], critChance: 0,
      },
    };
    b.items.main = item;
    b.equipped['Weapon 1'] = 'main';
  }
  b.skills = [{ id: 'main', label: 'Main', enabled: true, gems: [
    { instanceId: 'active', gemId: 'poe2_' + name, level: 20, quality: 0, enabled: true, statSetIndex: part },
  ] }];
  b.mainSkillGroupId = 'main';
  b.config = { ...b.config, customMods, enemyIsBoss: 'None', enemyLevel: 1, enemyEvasion: 0, enemyArmour: 0,
    enemyShocked: false, shockValue: 0, enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, rawInputs: {} };
  return b;
}
const offence = (b: Build) => calculateBuild(b).offence;

describe('PoE 2 v0.27 skill stat sets (LuaJIT fe64d19f)', () => {
  it('separates the Searing Flame III hit penalty from its ignite magnitude (#2946)', () => {
    const b = skill('fireball');
    b.config.enemyFireResist = 50;
    const base = offence(b);
    b.skills[0]!.gems.push({ instanceId: 'support', gemId: 'poe2_searingflameiiisupport', enabled: true, level: 20, quality: 0 });
    const linked = offence(b);
    expect(base.averageHit).toBeCloseTo(177.8875, 2);
    expect(linked.averageHit).toBeCloseTo(106.7325, 2);
    expect(linked.averageHit / base.averageHit).toBeCloseTo(0.60, 2);
    expect(linked.igniteDps / base.igniteDps / 0.6).toBeCloseTo(2.5, 2);
  });

  it.each([
    ['iceshot', 'Bow', 1, 1, 3], ['iceshot', 'Bow', 2, 7, 7],
    ['moltenblast', 'Mace', 2, 8, 8], ['fireball', undefined, 3, 12, 12],
    ['clustertrap', 'Trap', 2, 15, 15],
  ] as const)('counts %s (%s) part %i projectiles without adding overlap (#2911)', (id, weapon, part, base, extra) => {
    const b = skill(id, weapon, part);
    const first = offence(b);
    b.config.customMods = 'Skills fire 2 additional Projectiles';
    const second = offence(b);
    expect(first.projectileCount).toBe(base);
    expect(second.projectileCount).toBe(extra);
    expect(first.averageHit).toBeGreaterThan(0);
    expect(second.hitDps).toBe(first.hitDps);
  });

  it('adds Ambushing to the Blade of Night multiplier before applying speed (#2772)', () => {
    const normal = offence(skill('bladeofnight', 'Dagger')).speed;
    const ambushing = offence(skill('bladeofnight', 'Dagger', 2)).speed;
    expect(normal).toBe(1.48);
    expect(ambushing).toBe(2.22);
    expect(ambushing / normal).toBeCloseTo(1.2 / 0.8, 8);
  });

  it.each([
    ['snipe', 'Bow', 0.54, 0.406015037594],
    ['perfectstrike', 'Mace', 0.405, 1.157142857143],
    ['gatheringstorm', 'Quarterstaff', 0.660377358491, 0.776914539401],
  ] as const)('uses the channel release interval for %s (#2909)', (id, weapon, speed, hits) => {
    for (const mult of [1, 2]) {
      const b = skill(id, weapon, 1, mult === 2 ? '100% increased Attack Speed' : '');
      const result = calculateBuild(b);
      const o = result.offence;
      const playerDb = new ModDB();
      playerDb.addMod({ name: 'CannotBeEvaded', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Test' });
      if (mult === 2) playerDb.addMod({ name: 'Speed', type: 'INC', value: 100, flags: ModFlag.Attack, keywordFlags: 0, source: 'Test' });
      const rates = computeGroupOffence(b, { playerDb, enemyDb: new ModDB(), minionDb: new ModDB() },
        result.defence, b.skills[0]).triggerSourceRates;
      expect(rates?.useRate).toBeCloseTo(hits * mult, 8);
      expect(rates?.hitRate).toBeCloseTo(hits * mult, 8);
      expect(o.speed).toBe(Math.round(speed * mult * 100) / 100);
      expect(o.hitDps / o.averageHit).toBeCloseTo(hits * mult, 4);
    }
  });

  it('applies the level 19 Frozen bonus only to Glacial Cascade Final Burst (#2952)', () => {
    for (const part of [1, 2]) {
      const b = skill('glacialcascade', 'Quarterstaff', part);
      b.skills[0]!.gems[0]!.level = 19;
      const base = offence(b).averageHit;
      b.config.rawInputs = { conditionEnemyFrozen: true };
      expect(offence(b).averageHit / base).toBeCloseTo(part === 2 ? 4.4 : 1, 2);
    }
  });

  it('adds 3–4 physical damage per Jagged Edge shard to melee attacks up to 21 (#2809)', () => {
    const b = skill('boneshatter', 'Mace');
    const buff = skill('jaggededge').skills[0]!;
    buff.id = 'buff';
    buff.gems[0]!.instanceId = 'buff';
    b.skills.push(buff);
    for (const [shards, min, max] of [[0, 0, 0], [2, 6, 8], [31, 63, 84]] as const) {
      b.config.rawInputs = { jaggedEdgeShards: shards };
      const damage = offence(b).damageByType.Physical;
      expect(damage.min).toBeCloseTo((100 + min) * 3.12, 0);
      expect(damage.max).toBeCloseTo((100 + max) * 3.12, 0);
    }
    const bow = skill('iceshot', 'Bow');
    const before = offence(bow).averageHit;
    bow.skills.push(buff);
    bow.config.rawInputs = { jaggedEdgeShards: 21 };
    expect(offence(bow).averageHit).toBe(before);
    buff.gems[0]!.level = 1;
    expect(offence(b).damageByType.Physical.max).toBe(Math.round(104 * 3.12));
    buff.enabled = false;
    expect(offence(b).damageByType.Physical.max).toBe(312);
  });

  it('routes Trap damage to the trigger and cooldown recovery to the throw (#2787)', () => {
    const b = skill('firetrap', 'Trap');
    const mods = '100% increased Trap Damage\n100% increased Cooldown Recovery Rate for throwing Traps';
    const base = offence(b);
    b.config.customMods = mods;
    expect(base.averageHit).toBeGreaterThan(0);
    expect(offence(b).averageHit).toBe(base.averageHit * 2);
    b.skills[0]!.mainActiveSkillIndex = 2;
    expect(offence(b).speed).toBe(0.33);
    expect(offence(b).averageHit).toBe(0);
    b.config.customMods = '';
    expect(offence(b).speed).toBe(0.17);
  });

  it('recognizes each 1.0 trap type independently of legacy tags (#2787)', () => {
    const trigger = skill('triggeredbytrap', 'Trap');
    const hit = offence(trigger).averageHit;
    trigger.config.customMods = '100% increased Trap Damage';
    expect(hit).toBeGreaterThan(0);
    expect(offence(trigger).averageHit).toBe(hit * 2);
    const thrown = skill('throwstrap', 'Trap');
    expect(offence(thrown).speed).toBe(0.17);
    thrown.config.customMods = '100% increased Cooldown Recovery Rate for throwing Traps';
    expect(offence(thrown).speed).toBe(0.33);
  });

  const leechMods = 'Leech 5% of Physical Damage as Life\n20% of Life Leech is Instant\nGain 10 Life per Enemy Hit with Attacks';
  it.each([
    ['perfectstrike', 'Mace', 1, 'Main hand', 10.3, 8.24],
    ['gatheringstorm', 'Quarterstaff', 1, 'Two-handed weapon', 17.4, 13.92],
    ['clustertrap', 'Trap', 2, 'Trap', 3.1, 2.48],
  ] as const)('shows one use of %s, excluding instant recovery from the rate (#2892)', (id, weapon, part, source, amount, rate) => {
    const b = skill(id, weapon, part, leechMods);
    for (const factor of [1, 2]) {
      if (factor === 2) b.config.customMods += '\nLeech Life 100% faster';
      const result = calculateBuild(b);
      const total = (label: string) => result.breakdowns.find(row => row.label === label)?.total;
      expect(total('Life Leech Base · ' + source)).toBeCloseTo(amount);
      expect(total('Life Instant Leech per Use')).toBeCloseTo(amount * 0.2);
      expect(total('Life Leech Rate')).toBeCloseTo(rate * factor);
      expect(result.defence.lifeLeechRate).toBeCloseTo(rate * factor);
      expect(total('Life Leech per Hit')).toBeCloseTo(amount);
      expect(total('Life Recovery per Hit')).toBeCloseTo(amount + 10);
    }
  });

  it('allows mines to leech and gain life on hit (#2892)', () => {
    const result = calculateBuild(skill('mine', 'Mace', 1, leechMods));
    expect(result.breakdowns.find(row => row.label === 'Life Leech Base · Mine')?.total).toBe(5);
    expect(result.breakdowns.find(row => row.label === 'Life Recovery per Hit')?.total).toBe(15);
  });

  it.each(['alternating', 'perfectstrike'])('combines %s hand amounts for one use (#2892)', id => {
    const b = skill(id, 'Mace', 1, leechMods);
    const off = structuredClone(b.items.main!);
    off.id = 'off';
    off.slotType = 'Weapon 2';
    off.weaponStats!.physicalMin = off.weaponStats!.physicalMax = 200;
    b.items.off = off;
    b.equipped['Weapon 2'] = 'off';
    const result = calculateBuild(b);
    const total = (label: string) => result.breakdowns.find(row => row.label === label)?.total;
    const main = total('Life Leech Base · Main hand')!;
    const secondary = total('Life Leech Base · Off hand')!;
    expect(main).toBeGreaterThan(0);
    expect(secondary / main).toBeCloseTo(2, 1);
    const simultaneous = id === 'perfectstrike';
    expect(total('Life Instant Leech per Use')).toBeCloseTo((main + secondary) * (simultaneous ? 0.2 : 0.1));
    expect(total('Life Leech Rate')).toBeCloseTo((simultaneous ? secondary : (main + secondary) / 2) * 0.8);
  });

  it('excludes fake hits from leech and gain on hit (#2892)', () => {
    const b = skill('gasarrow', 'Bow', 2, leechMods);
    const result = calculateBuild(b);
    expect(result.defence.lifeLeechRate ?? 0).toBe(0);
    expect(result.breakdowns.some(r => /Leech|Gain on Hit/.test(r.label))).toBe(false);
    b.skills[0]!.gems[0]!.statSetIndex = 1;
    expect(calculateBuild(b).defence.lifeLeechRate).toBeGreaterThan(0);
  });
});
