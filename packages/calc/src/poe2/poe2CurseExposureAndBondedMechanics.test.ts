// Originally wave8Worker1Poe2.test.ts.
import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Item } from '@webpob/core';
import { createSamplePoe2Build, getTreeForGame, registerGemsData, registerTreeData } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { computeAuthenticAilmentAndSkillDots } from '../skillActorRuntime.js';

beforeAll(() => {
  registerGemsData('poe2', {
    game: 'poe2', count: 8,
    gems: [
      { id: 'wave8_ground_channel', en: 'Ground Channel', cat: 'active', color: 'blue',
        tags: ['spell', 'fire', 'area', 'channelling', 'duration', 'sustained'],
        stypes: ['Spell', 'Area', 'Channel', 'CreatesGroundEffect', 'DamageOverTime', 'Sustained'],
        ct: 1, cc: 0, bd: { Fire: [100, 100] } },
      { id: 'wave8_hit_spell', en: 'Hit Spell', cat: 'active', color: 'blue',
        tags: ['spell', 'fire'], stypes: ['Spell', 'Damage'],
        ct: 1, cc: 0, bd: { Fire: [100, 100] } },
      { id: 'poe2_blasphemy', en: 'Blasphemy', cat: 'active', color: 'blue',
        tags: ['aura', 'buff', 'meta'], stypes: ['Aura', 'Buff', 'Meta', 'IsBlasphemy'] },
      { id: 'wave8_hex', en: 'Synthetic Hex', cat: 'active', color: 'blue',
        tags: ['spell', 'curse'], stypes: ['Spell', 'AppliesCurse'],
        cmods: [{ n: 'FireResist', t: 'BASE', v: -56, tg: 'enemy' }],
        qmods: [{ n: 'CurseEffect', t: 'INC', v: 0.5 }] },
      { id: 'wave8_temporal_chains', en: 'Temporal Chains', cat: 'active', color: 'blue',
        tags: ['spell', 'curse'], stypes: ['Spell', 'AppliesCurse'],
        cmods: [{ n: 'BuffExpireFaster', t: 'MORE', v: -25, tg: 'enemy' }],
        qmods: [{ n: 'CurseEffect', t: 'INC', v: 0.5 }] },
      { id: 'wave8_curse_support', en: 'Synthetic Curse Support', cat: 'support', color: 'blue',
        tags: ['curse'], cmods: [{ n: 'CurseEffect', t: 'INC', v: 25 }] },
      { id: 'wave8_shield_attack', en: 'Synthetic Shield Attack', cat: 'active', color: 'red',
        tags: ['attack', 'melee'], stypes: ['Attack', 'Melee'], am: 100, cc: 0,
        sdata: { setOffHandPhysicalMin: 100, setOffHandPhysicalMax: 100, attackTime: 1000, CritChance: 0 } },
      { id: 'wave8_infernal_cry', en: 'Infernal Cry', cat: 'active', color: 'red',
        tags: ['warcry', 'buff'], stypes: ['Warcry', 'Buff'], ct: 0.8,
        sdata: { cooldown: 8 }, cmods: [{ n: 'InfernalExtraFireDamageMultiplier', t: 'BASE', v: 50 }] },
    ],
  });
  const tree = getTreeForGame('poe2');
  registerTreeData({ ...tree, version: 'wave8_weapon_sets', nodes: { ...tree.nodes,
    900001: { id: 900001, name: { en: 'Synthetic warcry speed', zh: '测试战吼速度' },
      kind: 'small', x: 0, y: 0, adjacent: [], stats: ['100% increased Warcry Speed'] },
    900002: { id: 900002, name: { en: 'Synthetic warcry recovery', zh: '测试战吼冷却' },
      kind: 'small', x: 0, y: 0, adjacent: [], stats: ['100% increased Warcry Cooldown Recovery Rate'] },
  } });
});

function spellBuild(gemId: string) {
  const build = createSamplePoe2Build();
  build.tree = { ...build.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  build.items = {};
  build.equipped = {};
  build.skills = [{ id: 'main', label: 'Synthetic skill', enabled: true,
    gems: [{ instanceId: 'main-gem', gemId, enabled: true, level: 20, quality: 20 }] }];
  build.mainSkillGroupId = 'main';
  build.config = { ...build.config, enemyIsBoss: 'None', enemyFireResist: 0,
    enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    enemyArmour: 0, enemyEvasion: 0, enemyShocked: false, shockValue: 0,
    customMods: '', rawInputs: { conditionEnemyBurning: true } };
  return build;
}

describe('PoE 2 offence mechanism regressions', () => {
  it('keeps hit-only conditional damage out of sustained ground channels', () => {
    for (const [gemId, multiplier] of [['wave8_ground_channel', 1], ['wave8_hit_spell', 1.35]] as const) {
      const build = spellBuild(gemId);
      const baseline = calculateBuild(build).offence.averageHit;
      build.config.customMods = '35% increased Damage with Hits against Burning Enemies';
      expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * multiplier, 2);
    }
    const [mod] = parseModLine('35% increased Damage with Hits against Burning Enemies', 'Synthetic passive', { game: 'poe2' });
    expect(mod?.keywordFlags).toBe(KeywordFlag.Hit);
    expect(mod?.flags).toBe(0);
  });

  it('requires the enemy Presence condition for Presence exposure', () => {
    const enemy = new ModDB();
    enemy.addMods(parseModLine('Enemies in your Presence have Exposure', 'Synthetic ascendancy', { game: 'poe2' }));
    for (const element of ['Fire', 'Cold', 'Lightning']) {
      expect(enemy.sum('BASE', `${element}Exposure`)).toBe(0);
    }
    enemy.setEvalContext({ ...enemy.getEvalContext(), actorConditions: { enemy: { EnemyInPresence: true } } });
    for (const element of ['Fire', 'Cold', 'Lightning']) {
      expect(enemy.sum('BASE', `${element}Exposure`)).toBe(30);
    }
  });

  it('keeps Mark and Curse independent for conditional passives', () => {
    const build = spellBuild('wave8_hit_spell');
    const baseline = calculateBuild(build).offence.averageHit;
    build.config.customMods = '20% increased Damage against Cursed Enemies';
    expect(calculateBuild(build).offence.averageHit).toBe(baseline);
    for (const [marked, cursed] of [[true, false], [false, true], [true, true]] as const) {
      build.config.rawInputs = { conditionEnemyMarked: marked, conditionEnemyCursed: cursed };
      expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * (cursed ? 1.2 : 1), 2);
      const conditions = runCalcSetup(build).auraEnemyDb.getEvalContext().conditions;
      expect(conditions.Marked).toBe(marked);
      expect(conditions.Cursed).toBe(cursed);
    }
  });

  function withBlasphemy(curseId: string) {
    const build = spellBuild('wave8_hit_spell');
    build.config.enemyIsBoss = 'Pinnacle';
    build.config.customMods = '64% increased Effect of your Curses\nAura Skills have 29% increased Magnitudes';
    build.skills.push({ id: 'curse', label: 'Synthetic curse', enabled: true, gems: [
      { instanceId: 'blasphemy', gemId: 'poe2_blasphemy', level: 21, quality: 36, enabled: true },
      { instanceId: 'hex', gemId: curseId, level: 20, quality: 36, enabled: true },
    ] });
    return build;
  }

  it('scales Blasphemy hex resistance using support quality and aura magnitude before rounding', () => {
    const build = withBlasphemy('wave8_hex');
    // floor(56 * (1 + (64 + 18 + 36)/100) * .60 * 1.29 * .50) = 47.
    expect(calculateBuild(build).offence.averageHit).toBe(147);
  });

  it('scales Temporal Chains expiry using the same Blasphemy curse multiplier', () => {
    const build = withBlasphemy('wave8_temporal_chains');
    build.config.customMods += '\n100% chance to Poison on Hit\nAll Damage from Hits Contributes to Poison Magnitude\nTargets can be affected by +99 of your Poisons at the same time';
    // floor(25 * .84366) = 21% slower expiry; 20 DPS per poison * 4/.79 seconds.
    expect(calculateBuild(build).offence.poisonDps).toBeCloseTo(80 / 0.79, 2);
  });

  it('applies ordinary curse support effect once', () => {
    const build = withBlasphemy('wave8_hex');
    build.skills[1]!.gems[0] = { instanceId: 'curse-support', gemId: 'wave8_curse_support',
      level: 1, quality: 0, enabled: true };
    // floor(56 * (1 + (64 + 18 + 25)/100) * .50) = 57.
    expect(calculateBuild(build).offence.averageHit).toBe(157);
  });

  it('does not unlock unidentified imported Bonded rune modifiers using an Idol-only unlock', () => {
    const belt: Item = { id: 'belt', name: 'Synthetic Belt', baseName: 'Fine Belt',
      rarity: 'RARE', slotType: 'Belt', quality: 0,
      implicits: ['Idols socketed in this item gain the benefits of their Bonded modifiers',
        'Bonded: +65% to Quality of all Skills'], explicits: [],
      rawText: 'Rarity: RARE\nSynthetic Belt\nFine Belt\nImplicits: 2\nIdols socketed in this item gain the benefits of their Bonded modifiers\nBonded: +65% to Quality of all Skills' };
    const build = spellBuild('wave8_hit_spell');
    build.items = { belt };
    build.equipped = { Belt: 'belt' };
    expect(calculateBuild(build).offence.mainSkillQuality).toBe(20);
    const unlocked = resolveItemEffectiveStats(belt, 'poe2', { allowBonded: true });
    expect(unlocked.globalImplicits.some((line) => line.includes('+65%'))).toBe(true);
    expect(calculateBuild(spellBuild('wave8_hit_spell')).offence.mainSkillQuality).toBe(20);
  });

  it('only shares skill duration with poison when the skill explicitly requests it', () => {
    const skillDb = new ModDB();
    skillDb.addMods(parseModLine('100% increased Skill Effect Duration', 'Synthetic duration', { game: 'poe2' }));
    skillDb.addMod({ name: 'PoisonChance', type: 'BASE', value: 100,
      flags: 0, keywordFlags: 0, source: 'Synthetic poison' });
    const input = { game: 'poe2' as const, skillDb, enemyDb: new ModDB(),
      baseDamageByType: { Physical: 100 }, flags: ModFlag.Attack | ModFlag.Hit,
      speed: 1, skillHasDurationTag: true, skillData: { duration: 3 } };
    expect(computeAuthenticAilmentAndSkillDots(input).poison.effectiveDurationSec).toBe(4);
    expect(computeAuthenticAilmentAndSkillDots({ ...input,
      skillData: { duration: 3, poisonDurationIsSkillDuration: true } }).poison.effectiveDurationSec).toBe(6);
  });

  it('keeps historical Poison Effect separate from increased Poison Magnitude', () => {
    const skillDb = new ModDB();
    skillDb.addMod({ name: 'PoisonChance', type: 'BASE', value: 100,
      flags: 0, keywordFlags: 0, source: 'Synthetic poison' });
    skillDb.addMod({ name: 'PoisonMagnitude', type: 'INC', value: 100,
      flags: 0, keywordFlags: 0, source: 'Synthetic magnitude' });
    skillDb.addMods(parseModLine('60% increased Effect of Poison you inflict on targets that are not Poisoned', 'Synthetic passive', { game: 'poe2' }));
    const input = { game: 'poe2' as const, skillDb, enemyDb: new ModDB(),
      baseDamageByType: { Physical: 100 }, flags: ModFlag.Attack | ModFlag.Hit, speed: 1 };
    // 20% base * 100 source * (1 + 100% magnitude) * (1 + 60% effect).
    expect(computeAuthenticAilmentAndSkillDots(input).poison.totalDps).toBe(64);
    skillDb.setCondition('EnemyPoisoned', true);
    skillDb.setMultiplier('PoisonStacks', 1);
    expect(computeAuthenticAilmentAndSkillDots(input).poison.totalDps).toBe(40);
    skillDb.setMultiplier('PoisonStacks', 2);
    expect(computeAuthenticAilmentAndSkillDots(input).poison.totalDps).toBe(40);
  });

  it('uses the shield attack time and the enabled warcry weapon set for Infernal Cry uptime', () => {
    const build = spellBuild('wave8_shield_attack');
    build.tree.treeVersion = 'wave8_weapon_sets';
    build.tree.weaponSet2NodeIds = [900001, 900002];
    build.config.enemyIsBoss = 'Pinnacle';
    build.skills.push({ id: 'warcry', label: 'Synthetic warcry', enabled: true, weaponSets: [2],
      gems: [{ instanceId: 'warcry', gemId: 'wave8_infernal_cry', level: 20, quality: 0, enabled: true }] });
    const weapon: Item = { id: 'weapon', name: 'Synthetic Fast Weapon', baseName: 'Test Mace',
      rarity: 'RARE', slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
      weaponStats: { weaponType: 'Mace', twoHanded: false, physicalMin: 1, physicalMax: 1, attacksPerSecond: 4, critChance: 0 } };
    build.items = { weapon };
    build.equipped = { 'Weapon 1': 'weapon' };
    const withoutWarcry = structuredClone(build);
    withoutWarcry.skills.pop();
    const physicalHit = calculateBuild(withoutWarcry).offence.averageHit;
    // 1 shield attack/s, 2 empowers, ceil((8 / 2)/.033)*.033 = 4.026 cooldown,
    // .8 / 2 = .4 cast time. The main-hand weapon's 4 APS must not enter this ratio.
    const expectedGain = 0.5 * 2 / (4.026 + 0.4);
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(physicalHit * (1 + expectedGain), 1);
    build.skills[1]!.weaponSets = [1];
    expect(calculateBuild(build).offence.averageHit).toBeLessThan(physicalHit * (1 + expectedGain));
  });
});
