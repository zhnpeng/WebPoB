import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type Item } from '@webpob/core';
import {
  createEmptyBuild,
  getBaseItemStats,
  hydrateCompactTree,
  registerBaseItems,
  registerGemsData,
  registerTreeData,
  type CompactBaseItemsPayload,
  type CompactGemsPayload,
  type CompactTreePayload,
} from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';

const readData = <T>(file: string): T => JSON.parse(readFileSync(
  new URL(`../../../../apps/web/public/data/${file}`, import.meta.url), 'utf8'));
const poe2Gems = readData<CompactGemsPayload>('poe2-gems.json');
const chargedFlags = ModFlag.Attack | ModFlag.Quarterstaff;

beforeAll(() => {
  registerGemsData('poe2', poe2Gems);
  registerBaseItems(readData<CompactBaseItemsPayload>('poe2-bases.json'));
  registerTreeData(hydrateCompactTree(readData<CompactTreePayload>('poe2-tree-1_0.json')));
});

function makeWeapon(baseName: string): Item {
  const baseStats = getBaseItemStats(baseName, 0, 'poe2')?.weapon;
  // Isolate modifier scope from legacy base exports that still label Quarterstaves "Staff".
  const weaponStats = baseName === 'Long Quarterstaff' && baseStats
    ? { ...baseStats, weaponType: 'Quarterstaff' as const } : baseStats;
  return { id: 'weapon', name: baseName, baseName, rarity: 'NORMAL', slotType: 'Weapon 1',
    quality: 0, implicits: [], explicits: [], ...(weaponStats ? { weaponStats } : {}) };
}

function makeBuild(mainGem = 'poe2_icestrike', weapon: string | null = 'Long Quarterstaff'): Build {
  const build = createEmptyBuild('poe2');
  build.level = 90;
  build.activeWeaponSet = 1;
  build.tree = { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [],
    weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} };
  build.items = weapon ? { weapon: makeWeapon(weapon) } : {};
  build.equipped = weapon ? { 'Weapon 1': 'weapon' } : {};
  Object.assign(build.config, { enemyIsBoss: 'None', enemyLevel: 1, enemyArmour: 0, enemyEvasion: 0,
    enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    enemyShocked: false, shockValue: 0, usePowerCharges: true, powerCharges: 3,
    customMods: "Your hits can't be Evaded\nNever deal Critical Hits" });
  build.skills = [
    { id: 'main', label: 'Main', enabled: true, weaponSets: [1],
      gems: [{ instanceId: 'main', gemId: mainGem, level: 20, quality: 0, enabled: true }] },
    { id: 'buff', label: 'Charged Staff', enabled: true, weaponSets: [1],
      gems: [{ instanceId: 'charged', gemId: 'poe2_chargedstaff', level: 20, quality: 0, enabled: true }] },
  ];
  build.mainSkillGroupId = 'main';
  return build;
}

function withoutBuff(build: Build) {
  const disabled = structuredClone(build);
  disabled.skills[1]!.enabled = false;
  return calculateBuild(disabled).offence;
}

function chargedSetupDb(build: Build) {
  const db = runCalcSetup(build).db;
  // Offence activates this condition on its child DB when consuming the configured charges.
  db.setCondition('UsePowerCharges', true);
  return db;
}

describe('PoE 2 Charged Staff Quarterstaff attack scope (#2603)', () => {
  it('scopes both Lightning endpoints in the top-level export and every exported level, leaving duration global', () => {
    expect(poe2Gems.count).toBe(1368);
    expect(poe2Gems.gems).toHaveLength(1368);
    const charged = poe2Gems.gems.find(gem => gem.id === 'poe2_chargedstaff')!;
    const levels = [charged, ...Object.values(charged.ls!)];
    for (const level of levels) {
      for (const name of ['LightningMin', 'LightningMax', 'ChargedStaffBuffDuration']) {
        const mod = level.cmods?.find(mod => mod.n === name);
        expect(mod, name).toBeDefined();
        expect(mod!.f ?? 0, name).toBe(name === 'ChargedStaffBuffDuration' ? 0 : chargedFlags);
      }
    }
    expect(chargedFlags).toBe(2097153);
    expect(chargedFlags & ModFlag.Staff).toBe(0);
  });

  it('adds substantial Lightning to Quarterstaff Ice Strike only while enabled, charged, and on the active weapon set', () => {
    const build = makeBuild();
    expect(build.items.weapon!.weaponStats!.weaponType).toBe('Quarterstaff');
    const baseline = withoutBuff(build);
    const charged = calculateBuild(build).offence;
    expect(baseline.averageHit).toBeGreaterThan(0);
    expect(charged.averageHit - baseline.averageHit).toBeGreaterThan(30);
    expect(charged.damageByType.Lightning.average).toBeGreaterThan(30);
    expect(baseline.damageByType.Lightning.average).toBe(0);
    expect(runCalcSetup(build).db.getEvalContext().multipliers.RemovablePowerCharge).toBe(3);

    build.skills[1]!.gems[0]!.enabled = false;
    expect(calculateBuild(build).offence.averageHit).toBe(baseline.averageHit);
    build.skills[1]!.gems[0]!.enabled = true;
    build.skills[1]!.enabled = false;
    expect(calculateBuild(build).offence.averageHit).toBe(baseline.averageHit);
    build.skills[1]!.enabled = true;
    build.config.powerCharges = 0;
    expect(runCalcSetup(build).db.getEvalContext().multipliers.RemovablePowerCharge).toBe(0);
    expect(calculateBuild(build).offence.averageHit).toBe(baseline.averageHit);
    build.config.powerCharges = 3;
    build.skills[1]!.weaponSets = [2];
    expect(calculateBuild(build).offence.averageHit).toBe(baseline.averageHit);
  });

  it('applies Charged Staff to unmodified poe2-bases.json Quarterstaves whose exported weaponType is Staff without leaking to Spells', () => {
    for (const baseName of ['Long Quarterstaff', 'Aegis Quarterstaff'] as const) {
      const rawWeaponStats = getBaseItemStats(baseName, 0, 'poe2')?.weapon;
      expect(rawWeaponStats?.weaponType).toBe('Staff');
      const rawItem: Item = {
        id: 'raw-qstaff', name: baseName, baseName, rarity: 'NORMAL', slotType: 'Weapon 1',
        quality: 0, implicits: [], explicits: [], weaponStats: rawWeaponStats,
      };
      const attackBuild = makeBuild('poe2_icestrike', null);
      attackBuild.items = { 'raw-qstaff': rawItem };
      attackBuild.equipped = { 'Weapon 1': 'raw-qstaff' };
      const atkBase = withoutBuff(attackBuild);
      const atkCharged = calculateBuild(attackBuild).offence;
      expect(atkCharged.averageHit - atkBase.averageHit).toBeGreaterThan(30);
      expect(atkCharged.damageByType.Lightning.average).toBeGreaterThan(30);

      const spellBuild = makeBuild('poe2_fireball', null);
      spellBuild.items = { 'raw-qstaff': rawItem };
      spellBuild.equipped = { 'Weapon 1': 'raw-qstaff' };
      expect(calculateBuild(spellBuild).offence.averageHit).toBe(withoutBuff(spellBuild).averageHit);
    }
  });

  it.each([
    ['poe2_fireball', 'Long Quarterstaff', 'Spell'],
    ['poe2_daggerstab', 'Winged Dagger', 'Attack'],
    ['poe2_fireball', 'Ashen Staff', 'Spell'],
  ])('does not add any damage to %s with %s', (skill, weapon, skillType) => {
    const build = makeBuild(skill, weapon);
    const baseline = withoutBuff(build);
    const charged = calculateBuild(build).offence;
    expect(baseline.averageHit).toBeGreaterThan(0);
    expect(charged.skillType).toBe(skillType);
    expect(charged.averageHit - baseline.averageHit).toBe(0);
    expect(charged.damageByType.Lightning.average).toBe(baseline.damageByType.Lightning.average);
  });

  it('adds Lightning to Hollow Palm Technique unarmed Ice Strike', () => {
    const build = makeBuild('poe2_icestrike', null);
    // The real keystone gives unarmed attacks Quarterstaff compatibility and flags.
    build.tree.allocatedNodeIds = [64601];
    expect(runCalcSetup(build).db.flag('HollowPalmTechnique')).toBe(true);
    const baseline = withoutBuff(build);
    const charged = calculateBuild(build).offence;
    expect(baseline.averageHit).toBeGreaterThan(0);
    expect(charged.averageHit - baseline.averageHit).toBeGreaterThan(30);
    expect(charged.damageByType.Lightning.average).toBeGreaterThan(30);
  });

  it('scales Quarterstaff Lightning and unflagged buff duration with enabled linked Heightened Charges', () => {
    const build = makeBuild();
    const baseline = withoutBuff(build);
    const charged = calculateBuild(build).offence;
    const chargedDb = chargedSetupDb(build);
    const support = { instanceId: 'heightened', gemId: 'poe2_heightenedchargessupport',
      level: 1, quality: 0, enabled: false };
    build.skills[1]!.gems.push(support);
    expect(calculateBuild(build).offence.averageHit).toBe(charged.averageHit);
    support.enabled = true;
    const heightened = calculateBuild(build).offence;
    const heightenedDb = chargedSetupDb(build);
    expect((heightened.averageHit - baseline.averageHit) /
      (charged.averageHit - baseline.averageHit)).toBeCloseTo(1.25, 3);
    for (const stat of ['LightningMin', 'LightningMax', 'ChargedStaffBuffDuration']) {
      const flags = stat === 'ChargedStaffBuffDuration' ? 0 : chargedFlags;
      const base = chargedDb.sum('BASE', stat, flags);
      expect(base, stat).toBeGreaterThan(0);
      expect(heightenedDb.sum('BASE', stat, flags) / base, stat).toBeCloseTo(1.25, 5);
    }
    expect(chargedDb.sum('BASE', 'ChargedStaffBuffDuration')).toBe(18000);
    expect(chargedDb.sum('BASE', 'LightningMin')).toBe(0);
    expect(chargedDb.sum('BASE', 'LightningMax', ModFlag.Attack | ModFlag.Staff)).toBe(0);
    expect(chargedDb.sum('BASE', 'LightningMax', ModFlag.Spell | ModFlag.Quarterstaff)).toBe(0);
  });

  it('repairs missing Lightning flags from older/custom gem exports at injection time', () => {
    const legacy = structuredClone(poe2Gems);
    const charged = legacy.gems.find(gem => gem.id === 'poe2_chargedstaff')!;
    for (const level of [charged, ...Object.values(charged.ls!)]) {
      for (const mod of level.cmods ?? []) delete mod.f;
    }
    registerGemsData('poe2', legacy);
    try {
      const attack = makeBuild();
      expect(calculateBuild(attack).offence.averageHit).toBeGreaterThan(withoutBuff(attack).averageHit * 1.5);
      const db = chargedSetupDb(attack);
      expect(db.sum('BASE', 'LightningMax', chargedFlags)).toBeGreaterThan(0);
      expect(db.sum('BASE', 'LightningMax')).toBe(0);
      expect(db.sum('BASE', 'ChargedStaffBuffDuration')).toBe(18000);
      for (const [skill, weapon] of [['poe2_fireball', 'Long Quarterstaff'], ['poe2_daggerstab', 'Winged Dagger']]) {
        const build = makeBuild(skill, weapon);
        expect(calculateBuild(build).offence.averageHit).toBe(withoutBuff(build).averageHit);
      }
    } finally {
      registerGemsData('poe2', poe2Gems);
    }
  });
});

describe('PoE 2 Viper Strike attack skill-type fallback (#2731)', () => {
  it('recognizes a stripped Viper Strike as an attack and applies increased dagger damage', () => {
    const stripped = structuredClone(poe2Gems);
    const viper = stripped.gems.find(gem => gem.id === 'poe2_viperstrike')!;
    viper.tags = viper.tags.filter(tag => tag.toLowerCase() !== 'attack');
    viper.stypes = ['Attack', 'Melee', 'Strike', 'Chaos'];
    const definitions = registerGemsData('poe2', stripped);
    try {
      const def = definitions.find(gem => gem.id === viper.id)!;
      expect(def.modFlags & ModFlag.Attack).not.toBe(0);
      const build = makeBuild(viper.id, 'Winged Dagger');
      build.skills.pop();
      const baseline = calculateBuild(build).offence;
      expect(baseline.skillType).toBe('Attack');
      expect(baseline.averageHit).toBeGreaterThan(0);
      build.config.customMods += '\n100% increased Damage with Daggers';
      expect(calculateBuild(build).offence.averageHit / baseline.averageHit).toBeCloseTo(2, 5);
    } finally {
      registerGemsData('poe2', poe2Gems);
    }
  });

  it.each(['poe1', 'poe2'] as const)('preserves attack classification for every current %s catalog entry, including supports, auras and spells', game => {
    const payload = readData<CompactGemsPayload>(`${game}-gems.json`);
    const definitions = registerGemsData(game, payload);
    const byId = new Map(definitions.flatMap(def => [def.id, ...(def.altIds ?? [])].map(id => [id, def] as const)));
    for (const entry of payload.gems) {
      const def = byId.get(entry.id);
      expect(def, entry.id).toBeDefined();
      expect(Boolean(def!.modFlags & ModFlag.Attack), entry.id)
        .toBe(entry.tags.some(tag => tag.toLowerCase() === 'attack'));
    }
  });

  it('does not infer an attack modifier scope from support applicability skill types', () => {
    const support = { id: 'synthetic_attack_applicability_support', en: 'Synthetic Attack Applicability',
      cat: 'support' as const, color: 'green' as const, tags: ['support'], stypes: ['Attack', 'Melee'] };
    const definitions = registerGemsData('poe2', { ...poe2Gems, gems: [...poe2Gems.gems, support] });
    try {
      expect(definitions.find(def => def.id === support.id)!.modFlags & ModFlag.Attack).toBe(0);
    } finally {
      registerGemsData('poe2', poe2Gems);
    }
  });
});
