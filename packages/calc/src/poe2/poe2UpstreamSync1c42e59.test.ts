import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Build, type BuildConfig, type GameId, type GemInstance } from '@webpob/core';
import { createEmptyBuild, getGemById } from '@webpob/data';
import { splitModDBIntoActorBuses } from '../actorBusRuntime.js';
import { runCalcDefence } from '../calcDefence.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { computeMinionGroupOffence } from '../minionOffenceEngine.js';
import { parseModLine, parseModLineWithProvenance } from '../modParser.js';
import { registerOracleData, rootDir } from '../oracleTestFixtures.js';
import { enumerateGroupActiveSkills } from './poe2SupportGrantedSkills.js';

const soulSource = 'Eat a Soul when you Hit an enemy with an Open Weakness';
const satiatedSource = 'Gain 1 Satiated each second while standing on Blood Ground';
const satiatedOnslaught = 'You have Onslaught while at maximum Satiated';
const commandingRage = 'Every five Rage also grants you 5% increased Minion Attack Speed';
const growingPeril = '1% increased Chaos Damage over Time per 1% Capped Chaos Resistance';
const frozenDuration = "8% increased Skill Effect Duration per Enemy you've Frozen in the past 8 seconds, up to 40%";
const jewelEffect = '25% increased Effect of bonuses gained from Socketed Jewel';
const ashSource = 'Nearby Enemies are Covered in Ash';
const exposure = 'Exposure you inflict does not expire on enemies affected by an Elemental Ailment';
const consumedCharge = (charge: string, element: string) =>
  `Skills that have consumed a ${charge} Charge Gain 15% of Damage as Extra ${element} Damage`;

beforeAll(registerOracleData);

function buildWith(customMods = '', rawInputs: BuildConfig['rawInputs'] = {}, game: GameId = 'poe2'): Build {
  const build = createEmptyBuild(game);
  build.tree.allocatedNodeIds = [];
  build.config = { ...build.config, customMods, rawInputs, enemyFireResist: 0, enemyChaosResist: 0,
    enemyShocked: false, shockValue: 0 };
  return build;
}

function gem(gemId: string, level = 20, corruptLevel = 0): GemInstance {
  return { gemId, instanceId: gemId, enabled: true, level, quality: 0, corruptLevel };
}

function socket(build: Build, gems: GemInstance[], mainActiveSkillIndex = 1): Build {
  build.skills = [{ id: 'main', label: 'Main', enabled: true, gems, mainActiveSkillIndex }];
  build.mainSkillGroupId = 'main';
  return build;
}

function ironStats(keystone: string, game: GameId = 'poe2') {
  const build = buildWith(`+100 to Strength\n${keystone}`, {}, game);
  const setup = runCalcSetup(build);
  const { defence, str } = runCalcDefence(build, setup);
  return {
    strength: str,
    spell: setup.db.sum('INC', 'Damage', ModFlag.Spell),
    projectile: setup.db.sum('INC', ['Damage', 'PhysicalDamage'], ModFlag.Attack | ModFlag.Projectile),
    melee: setup.db.sum('INC', ['Damage', 'PhysicalDamage'], ModFlag.Attack | ModFlag.Melee),
    life: defence.life,
    strengthLife: setup.db.calcStat('Life').sources.find(mod => mod.source === `Strength (${str})`)?.value ?? 0,
  };
}

function satiatedStats(stacks: number, hasSource = true) {
  const { db } = runCalcSetup(buildWith(
    hasSource ? `${satiatedSource}\n${satiatedOnslaught}` : satiatedOnslaught,
    { multiplierSatiated: stacks },
  ));
  return [db.getEvalContext().multipliers.SatiatedStack, db.sum('BASE', 'MaximumSatiated'),
    Number(db.calcStat('Life').sources.find(mod => mod.source === 'Satiated')?.value ?? 0), db.sum('BASE', 'DamageGainAsPhysical'),
    Number(db.getEvalContext().conditions.HaveMaximumSatiated), db.sum('INC', 'Speed', ModFlag.Attack)];
}

function rageSpeed(rage: number, effect = 0) {
  const { db } = runCalcSetup(buildWith(`${commandingRage}\n${effect}% increased Rage Effect`, { multiplierRage: rage }));
  const { playerDb, minionDb } = splitModDBIntoActorBuses(db, { game: 'poe2' });
  return [minionDb.sum('INC', 'Speed', ModFlag.Attack), minionDb.sum('INC', 'Speed', ModFlag.Spell),
    playerDb.sum('INC', 'Speed', ModFlag.Attack)];
}

function rageDecay(mods: string, game: GameId = 'poe2') {
  const { stats } = runCalcSetup(buildWith(mods, {}, game)).db.getEvalContext();
  return [stats.InherentRageLossDelay, stats.InherentRageLoss];
}

function accuracyAt(distance: number) {
  const build = buildWith('Enemies have an Accuracy Penalty against you based on Distance', { enemyDistance: distance });
  return calculateBuild(build).defence.enemyAccuracy!;
}

function frozenBonus(count: number, wording = frozenDuration) {
  return runCalcSetup(buildWith(wording, { multiplierEnemyFrozenPast8s: count })).db.sum('INC', 'Duration');
}

function growingPerilBonus(resistance: number, addedMaximum = 0) {
  const build = socket(buildWith([
    growingPeril, `${resistance >= 0 ? '+' : ''}${resistance}% to Chaos Resistance`,
    `+${addedMaximum}% to maximum Chaos Resistance`,
  ].join('\n')), [gem('poe2_essencedrain')]);
  const setup = runCalcSetup(build);
  const { defence } = runCalcDefence(build, setup);
  return [defence.chaosResist, setup.db.sum('INC', ['DotDamage', 'ChaosDamage'], ModFlag.Dot, KeywordFlag.Chaos | KeywordFlag.ChaosDot),
    setup.db.sum('INC', 'ChaosDamage', ModFlag.Hit, KeywordFlag.Chaos | KeywordFlag.Hit)];
}

function soulBonuses() {
  const { db } = runCalcSetup(buildWith(soulSource, { multiplierSoulEater: 60 }));
  return [db.getEvalContext().multipliers.SoulEater, db.sum('INC', 'Speed', ModFlag.Attack),
    db.sum('INC', 'Speed', ModFlag.Spell), db.sum('INC', 'WarcrySpeed', 0, KeywordFlag.Warcry),
    db.sum('INC', 'TotemPlacementSpeed')];
}

function demonStacks(raw?: string | number | null) {
  const { db } = runCalcSetup(socket(buildWith('', { demonFormStacks: raw } as BuildConfig['rawInputs']), [gem('poe2_demonform')]));
  return [db.getEvalContext().multipliers.DemonFlameStacks, db.sum('BASE', 'Multiplier:DemonFlameStacks')];
}

function flameStacks(raw?: string | number) {
  const { db } = runCalcSetup(buildWith('', raw === undefined ? {} : { multiplierSacrificialFlame: raw }));
  return db.sum('BASE', 'Multiplier:SacrificialFlame');
}

function ashOffence(game: GameId, automatic: boolean, configured: boolean) {
  const custom = `${automatic ? `${ashSource}\n` : ''}Never deal Critical Strikes`;
  const build = socket(buildWith(custom, { conditionEnemyCoveredInAsh: configured }, game), [gem(`${game}_fireball`)]);
  return calculateBuild(build).offence;
}

function extraDamage(charge: 'Frenzy' | 'Power' | 'Endurance', element: string, enabled: boolean, minimum = 0) {
  const build = buildWith(`${consumedCharge(charge, element)}\n+${minimum} to Minimum ${charge} Charges`);
  build.config[`use${charge}Charges`] = enabled;
  build.config[`${charge.toLowerCase() as 'frenzy' | 'power' | 'endurance'}Charges`] = 3;
  return runCalcSetup(build).db.sum('BASE', `DamageGainAs${element}`);
}

function doomBlast(level: number, levelBonus = 0) {
  const mods = levelBonus > 0 ? `+${levelBonus} to Level of all Spell Skills` : '';
  const build = socket(buildWith(mods), [gem('poe2_despair', level, 1), gem('poe2_impendingdoomsupport', 1)], 2);
  const active = enumerateGroupActiveSkills('poe2', build.skills[0]!, id => getGemById('poe2', id),
    (_def, inst) => inst.level + levelBonus)[1]!;
  const offence = calculateBuild(build).offence;
  return [active.inst.level, offence.mainSkillLevel, offence.damageByType.Chaos.average];
}

describe('PoB2 1c42e596 combat sync', () => {
  it('scopes Iron Will to spells and Iron Grip to projectile attacks and removes Strength life', () => {
    const baseline = ironStats('');
    const bonus = Math.floor(baseline.strength / 2);
    expect(baseline.strengthLife).toBe(2 * baseline.strength);
    expect(ironStats('Iron Will')).toMatchObject({ spell: bonus, projectile: 0, melee: 0, strengthLife: 0 });
    expect(ironStats('Iron Grip')).toMatchObject({ spell: 0, projectile: bonus, melee: 0, strengthLife: 0 });
    expect(ironStats('Iron Grip').life).toBeLessThan(baseline.life);
    expect(parseModLine('Iron Will', 'test', { game: 'poe1' })).toMatchObject([{ name: 'IronWill', type: 'FLAG' }]);
    expect(parseModLine('Iron Grip', 'test', { game: 'poe1' })).toMatchObject([{ name: 'IronGrip', type: 'FLAG' }]);
    expect(ironStats('Iron Will', 'poe1').life).toBe(ironStats('', 'poe1').life);
  });

  it('recognizes Soul Eater sources and caps all four speed bonuses', () => {
    for (const line of [soulSource, 'Eat a Soul when you Hit a Unique Enemy, no more than once every 0.5 seconds',
      'Eat a Soul when you Hit a Unique Enemy, no more than once every 1 second']) {
      expect(parseModLine(line, 'test', { game: 'poe2' })).toMatchObject([{ name: 'Condition:CanHaveSoulEater', type: 'FLAG' }]);
    }
    expect(soulBonuses()).toEqual([50, 50, 50, 50, 50]);
    const stalePoe2 = buildWith('', { multiplierSoulEater: 50 }, 'poe2');
    stalePoe2.skills = [{
      id: 'fb', label: 'Fireball', enabled: true, weaponSets: [1, 2],
      gems: [{ instanceId: 'fb', gemId: 'poe2_fireball', level: 20, quality: 0, enabled: true }],
    }];
    stalePoe2.mainSkillGroupId = 'fb';
    expect(runCalcSetup(stalePoe2).db.getEvalContext().multipliers.SoulEater).toBe(0);
    expect(calculateBuild(stalePoe2).offence.speed).toBeCloseTo(1 / 1.2, 2);
    const { db } = runCalcSetup(buildWith('', { multiplierSoulEater: 60 }, 'poe1'));
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(225);
    expect(db.sum('INC', 'TotemPlacementSpeed')).toBe(0);
  });

  it('uses the placeholder only for omitted Demonflame and Sacrificial Flame counts', () => {
    for (const [raw, count] of [[undefined, 10], [null, 10], ['', 10], [0, 0], ['0', 0], [2, 2]] as const) {
      expect(demonStacks(raw)).toEqual([count, count]);
    }
    expect([undefined, 0, '0', 2].map(flameStacks)).toEqual([3, 0, 0, 2]);
  });

  it('scales only minion attacks per full five effective Rage and calculates inherent loss', () => {
    expect([4, 5, 10].map(rage => rageSpeed(rage))).toEqual([[0, 0, 0], [5, 0, 0], [10, 0, 0]]);
    expect(rageSpeed(5, 100)).toEqual([10, 0, 0]);
    expect(rageDecay('')).toEqual([4, 5]);
    expect(rageDecay('Inherent Rage loss starts 2 seconds later\nInherent loss of Rage is 30% slower')).toEqual([6, 3.5]);
    expect(rageDecay('No Inherent loss of Rage')).toEqual([4, 0]);
    expect(rageDecay('', 'poe1')).toEqual([2, 10]);
    for (const [isSpell, ratio] of [[false, 1.1], [true, 1]] as const) {
      const minion = (mods: string) => {
        const { db } = runCalcSetup(buildWith(mods, { multiplierRage: 10 }));
        const { enemyDb, minionDb, playerDb } = splitModDBIntoActorBuses(db, { game: 'poe2' });
        return computeMinionGroupOffence({ game: 'poe2', minionDb, enemyDb, playerDb, explicitCount: 1,
          gemInst: gem('poe2_unearth'), minionBase: { physicalMin: 100, physicalMax: 100, castTime: 1,
            attacksPerSecond: 1, critChance: 0, critMultiplier: 200, isSpell } }).perMinion;
      };
      expect(minion('').speed).toBeGreaterThan(0);
      expect(minion(commandingRage).speed / minion('').speed).toBeCloseTo(ratio, 2);
    }
  });

  it('gates Satiated on a source and applies Onslaught only at the cap', () => {
    expect(satiatedStats(10, false)).toEqual([0, 10, 0, 0, 0, 0]);
    expect(satiatedStats(0)).toEqual([0, 10, 0, 0, 0, 0]);
    expect(satiatedStats(9)).toEqual([9, 10, 9, 18, 0, 0]);
    expect(satiatedStats(10)).toEqual([10, 10, 10, 20, 1, 20]);
    expect(satiatedStats(15)).toEqual(satiatedStats(10));
    const outOfCombat = runCalcSetup(buildWith(`${satiatedSource}\n${satiatedOnslaught}\n${frozenDuration}`,
      { conditionCombat: false, multiplierSatiated: 10, multiplierEnemyFrozenPast8s: 5 })).db;
    expect(outOfCombat.getEvalContext().multipliers.SatiatedStack).toBe(0);
    expect(outOfCombat.flag('Condition:HaveMaximumSatiated')).toBe(false);
    expect(outOfCombat.sum('INC', 'Duration')).toBe(0);
    const without = calculateBuild(socket(buildWith(satiatedSource), [gem('poe2_fireball')])).offence;
    const withStacks = calculateBuild(socket(buildWith(satiatedSource, { multiplierSatiated: 9 }), [gem('poe2_fireball')])).offence;
    expect(without.damageByType.Physical.average).toBe(0);
    expect(withStacks.damageByType.Physical.average).toBeGreaterThan(0);
  });

  it('caps the duration bonus and uses signed capped resistance for Chaos DoT only', () => {
    expect([0, 1, 5, 6].map(count => frozenBonus(count))).toEqual([0, 8, 40, 40]);
    expect(frozenBonus(6, frozenDuration.replace('past', 'last'))).toBe(40);
    expect(growingPerilBonus(-20)).toEqual([-20, -20, 0]);
    expect(growingPerilBonus(75)).toEqual([75, 75, 0]);
    expect(growingPerilBonus(110)).toEqual([75, 75, 0]);
    expect(growingPerilBonus(110, 5)).toEqual([80, 80, 0]);
  });

  it('applies the 20–90 accuracy falloff and increases base Deflect Effect with Tailwind', () => {
    const base = accuracyAt(20);
    expect(base).toBeGreaterThan(0);
    expect(accuracyAt(55)).toBe(Math.floor(base * 0.55));
    expect(accuracyAt(90)).toBe(Math.floor(base * (1 - 0.9)));
    expect(accuracyAt(120)).toBe(accuracyAt(90));
    const build = buildWith('', { multiplierTailwind: 15 });
    const setup = runCalcSetup(build);
    expect(setup.db.sum('BASE', 'DeflectEffect')).toBe(10);
    expect(runCalcDefence(build, setup).defence.deflectEffectPct).toBe(50);
  });

  it('doubles flammability for both Ash sources without increasing PoE 2 fire hits', () => {
    const baseline = ashOffence('poe2', false, false);
    expect(baseline.igniteDps).toBeGreaterThan(0);
    for (const [automatic, configured] of [[false, true], [true, false], [true, true]] as const) {
      const ash = ashOffence('poe2', automatic, configured);
      expect(ash.hitDps).toBe(baseline.hitDps);
      expect(ash.igniteDps / baseline.igniteDps).toBeCloseTo(2, 1);
    }
    const poe1Base = ashOffence('poe1', false, false);
    expect(ashOffence('poe1', false, true).hitDps / poe1Base.hitDps).toBeCloseTo(1.2, 3);
  });

  it('accepts the jewel wording and ignores the unmodelled Exposure duration clause', () => {
    expect(parseModLine(jewelEffect, 'test', { game: 'poe2' })).toMatchObject([{ name: 'SocketedJewelEffect', type: 'INC', value: 25 }]);
    expect(parseModLineWithProvenance(exposure, 'test', { game: 'poe2' })).toMatchObject({ status: 'ignored', mods: [] });
  });

  it('inherits uncapped parent levels before subtracting corruption and caps the lookup', () => {
    const entries = [39, 40, 41, 42].map(level => doomBlast(level));
    expect(entries.map(entry => entry.slice(0, 2))).toEqual([[38, 38], [39, 39], [40, 40], [41, 40]]);
    expect([18, 19, 20, 21].map(bonus => doomBlast(21, bonus))).toEqual(entries);
    expect(entries[0]![2]).toBeLessThan(entries[1]![2]!);
    expect(entries[1]![2]).toBeLessThan(entries[2]![2]!);
    expect(entries[2]![2]).toBe(entries[3]![2]);
  });

  it('gates consumed charge bonuses on a removable charge and applies each at most once', () => {
    for (const [charge, element] of [['Frenzy', 'Cold'], ['Power', 'Physical'], ['Endurance', 'Fire']] as const) {
      expect(extraDamage(charge, element, false)).toBe(0);
      expect(extraDamage(charge, element, true)).toBe(15);
      expect(extraDamage(charge, element, true, 3)).toBe(0);
    }
  });
});

const oracleCommit = '1c42e596f2306aa6a456bae393bdf51070f0472b';
const oracleCache = process.env.WEBPOB_POE2_ORACLE_CACHE ?? path.join(rootDir, '.cache');
const upstream = path.join(oracleCache, 'upstream-pob2');
const luaJit = process.env.LUAJIT_BIN ?? path.join(oracleCache, 'luajit-src/src/luajit');

// The source checkout and LuaJIT are optional for ordinary TypeScript test runs.
it.skipIf(!process.env.WEBPOB_POE2_ORACLE_CACHE && (!existsSync(upstream) || !existsSync(luaJit)))(
  'matches the pinned headless PoB2 oracle within 0.5%', { timeout: 45_000 }, () => {
    expect(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: upstream, encoding: 'utf8' }).trim()).toBe(oracleCommit);
    const script = String.raw`
function loadfile(filename)
  local input, err = io.open(filename, 'r')
  if not input then return nil, err end
  local content = input:read('*a')
  input:close()
  return loadstring((content:gsub('^#@[^\r\n]*', '--')), '@' .. filename)
end
function dofile(filename) return assert(loadfile(filename))() end
dofile('HeadlessWrapper.lua')

local function setup(gems)
  newBuild()
  if gems then
    build.skillsTab:PasteSocketGroup(gems)
    build.mainSocketGroup = 1
  end
  return build.configTab.input
end

local function recalc(mods)
  build.configTab.input.customMods = mods or ''
  build.configTab:BuildModList()
  build.modFlag = true
  build.buildFlag = true
  runCallback('OnFrame')
  local env = build.calcsTab.mainEnv
  return env.player.modDB, env.player.output, env
end

local function emit(label, ...)
  io.write('WEBPOB ', label)
  for index = 1, select('#', ...) do
    io.write(' ', string.format('%.12g', assert(select(index, ...))))
  end
  io.write('\n')
end

setup()
for _, name in ipairs({'Iron Will', 'Iron Grip'}) do
  local db, output = recalc('+100 to Strength\n' .. name)
  emit(name:gsub(' ', ''), db:Sum('INC', {flags = ModFlag.Spell}, 'Damage'),
    db:Sum('INC', {flags = bit.bor(ModFlag.Attack, ModFlag.Projectile)}, 'Damage'),
    db:Sum('INC', {flags = bit.bor(ModFlag.Attack, ModFlag.Melee)}, 'Damage'),
    db:Flag(nil, 'NoStrBonusToLife') and 1 or 0)
end

local cfg = setup('Shockwave Totem 20/0  1')
cfg.multiplierSoulEater = 60
local soulDB = recalc('${soulSource}')
emit('soul', soulDB:GetMultiplier('SoulEater'), soulDB:Sum('INC', {flags = ModFlag.Attack}, 'Speed'),
  soulDB:Sum('INC', {flags = ModFlag.Cast}, 'Speed'),
  soulDB:Sum('INC', {keywordFlags = KeywordFlag.Warcry}, 'WarcrySpeed'), soulDB:Sum('INC', nil, 'TotemPlacementSpeed'))

cfg = setup('Demon Form 20/0  1')
cfg.inDemonForm = true
for _, stack in ipairs({-1, 0, 2}) do
  cfg.demonFormStacks = stack >= 0 and stack or nil
  cfg.multiplierSacrificialFlame = stack >= 0 and stack or nil
  local db = recalc()
  emit('zero' .. stack, db:Sum('BASE', nil, 'Multiplier:DemonFlameStacks'),
    db:Sum('BASE', nil, 'Multiplier:SacrificialFlame'))
end

cfg = setup('Unearth 20/0  1')
for index, rage in ipairs({4, 5, 10, 5}) do
  cfg.multiplierRage = rage
  local db, output, env = recalc('${commandingRage}\nGain 1 Rage on Melee Hit' .. (index == 4 and '\n100% increased Rage Effect' or ''))
  emit('rage' .. index, env.minion.modDB:Sum('INC', {flags = ModFlag.Attack}, 'Speed'),
    env.minion.modDB:Sum('INC', {flags = ModFlag.Spell}, 'Speed'), db:Sum('INC', {flags = ModFlag.Attack}, 'Speed'))
end
for index, line in ipairs({'', 'Inherent Rage loss starts 2 seconds later\nInherent loss of Rage is 30% slower', 'No Inherent loss of Rage'}) do
  local _, output = recalc('Gain 1 Rage on Melee Hit\n' .. line)
  emit('decay' .. index, output.InherentRageLossDelay, output.InherentRageLoss)
end

cfg = setup()
local baseLife = recalc():Sum('INC', nil, 'Life')
for index, stack in ipairs({10, 0, 9, 10, 15}) do
  cfg.multiplierSatiated = stack
  local db = recalc((index > 1 and '${satiatedSource}\n' or '') .. '${satiatedOnslaught}')
  local max = db:Sum('BASE', nil, 'MaximumSatiated')
  emit('satiated' .. index, math.min(max, db:GetMultiplier('SatiatedStack')), max,
    db:Sum('INC', nil, 'Life') - baseLife, db:Sum('BASE', nil, 'GainAsPhysical'),
    db:Flag(nil, 'Condition:HaveMaximumSatiated') and 1 or 0, db:Sum('INC', {flags = ModFlag.Attack}, 'Speed'))
end

for _, count in ipairs({0, 1, 5, 6}) do
  cfg.multiplierEnemyFrozenPast8s = count
  local db = recalc([=[${frozenDuration}]=])
  emit('frozen' .. count, db:Sum('INC', nil, 'Duration'))
end

for index, resist in ipairs({-20, 75, 110, 110}) do
  local db, output = recalc('${growingPeril}\n' .. string.format('%+d%% to Chaos Resistance', resist) ..
    (index == 4 and '\n+5% to maximum Chaos Resistance' or ''))
  emit('resist' .. index, output.ChaosResist,
    db:Sum('INC', {flags = ModFlag.Dot, keywordFlags = bit.bor(KeywordFlag.Chaos, KeywordFlag.ChaosDot)}, 'ChaosDamage'),
    db:Sum('INC', {flags = ModFlag.Hit, keywordFlags = KeywordFlag.Hit}, 'ChaosDamage'))
end

cfg.multiplierTailwind = 15
local _, tailwindOutput = recalc('You have Tailwind')
emit('tailwind', tailwindOutput.DeflectEffect)
for _, distance in ipairs({20, 55, 90, 120}) do
  local first, last = data.misc.AccuracyFalloffStart, data.misc.AccuracyFalloffEnd
  local clamped = math.max(first, math.min(last, distance))
  emit('distance' .. distance, 1 - (clamped - first) / (last - first) * data.misc.MaxAccuracyRangePenalty / 100)
end
emit('unmodelledConstants', data.misc.EnemyStunBaseDuration, data.misc.TrapTriggerRadiusBase)

cfg = setup('Fireball 20/0  1')
local _, normal = recalc('Never deal Critical Hits')
for index = 1, 3 do
  cfg.conditionEnemyCoveredInAsh = index ~= 2
  local _, ash, env = recalc('Never deal Critical Hits' .. (index > 1 and '\n${ashSource}' or ''))
  emit('ash' .. index, env.enemy.modDB:Sum('INC', nil, 'SelfIgniteChance'),
    ash.IgniteChanceOnHit / normal.IgniteChanceOnHit, ash.AverageDamage / normal.AverageDamage)
end
local jewel = assert(modLib.parseMod('${jewelEffect}'))
local noOp, extra = modLib.parseMod('${exposure}')
emit('parser', jewel[1].name == 'SocketedJewelEffect' and jewel[1].value or 0,
  #noOp, extra and 1 or 0)

for _, entry in ipairs({{'Frenzy', 'Cold'}, {'Power', 'Physical'}, {'Endurance', 'Fire'}}) do
  local charge, element = unpack(entry)
  local line = 'Skills that have consumed a ' .. charge .. ' Charge Gain 15% of Damage as Extra ' .. element .. ' Damage'
  for index = 1, 3 do
    cfg['use' .. charge .. 'Charges'] = index > 1
    local db = recalc(line .. (index == 3 and '\n+3 to Minimum ' .. charge .. ' Charges' or ''))
    emit(charge .. index, db:Sum('BASE', nil, 'DamageGainAs' .. element))
  end
  cfg['use' .. charge .. 'Charges'] = false
end

for level = 39, 42 do
  setup('Despair 20/0  1 C+1\nImpending Doom 1/0  1')
  local _, _, env = recalc('+' .. (level - 21) .. ' to Level of all Spell Skills')
  for _, skill in ipairs(env.player.activeSkillList) do
    local effect = skill.activeEffect
    if effect.grantedEffect.id == 'DoomBlastPlayer' then
      emit('doom' .. level, effect.uncappedLevel, effect.level)
    end
  end
end
`;
    const src = path.join(upstream, 'src');
    const result = spawnSync(luaJit, ['-e', script], {
      cwd: src, encoding: 'utf8', timeout: 40_000,
      env: {
        ...process.env,
        LUA_PATH: `${path.join(upstream, 'runtime/lua/?.lua')};${path.join(upstream, 'runtime/lua/?/init.lua')};${src}/?.lua;;`,
        LUA_CPATH: `${path.join(oracleCache, 'clibs/?.so')};;`,
      },
    });
    expect(result.status, result.stderr || result.error?.message).toBe(0);
    const results = new Map(result.stdout.split('\n').filter(line => line.startsWith('WEBPOB ')).map(line => {
      const [, label, ...values] = line.split(' ');
      return [label, values.map(Number)];
    }));
    const comparisons: { label: string; expected: number | undefined; actual: number | undefined; error: number }[] = [];
    const compare = (label: string, webpob: (number | undefined)[]) => {
      const lua = results.get(label);
      for (const [index, actual] of webpob.entries()) {
        const expected = lua?.[index];
        const error = actual === expected && expected !== undefined ? 0 :
          expected && actual !== undefined ? Math.abs(actual - expected) / Math.abs(expected) : Infinity;
        comparisons.push({ label: `${label}[${index}]`, expected, actual, error });
      }
    };
    for (const name of ['Iron Will', 'Iron Grip']) {
      const stats = ironStats(name);
      compare(name.replace(' ', ''), [stats.spell, stats.projectile, stats.melee, Number(stats.strengthLife === 0)]);
    }
    compare('soul', soulBonuses());
    for (const value of [-1, 0, 2]) {
      const config = value < 0 ? undefined : value;
      compare(`zero${value}`, [demonStacks(config)[0], flameStacks(config)]);
    }
    [4, 5, 10, 5].forEach((rage, index) => compare(`rage${index + 1}`, rageSpeed(rage, index === 3 ? 100 : 0)));
    ['', 'Inherent Rage loss starts 2 seconds later\nInherent loss of Rage is 30% slower', 'No Inherent loss of Rage']
      .forEach((mods, index) => compare(`decay${index + 1}`, rageDecay(mods)));
    [10, 0, 9, 10, 15].forEach((stacks, index) => compare(`satiated${index + 1}`, satiatedStats(stacks, index !== 0)));
    [0, 1, 5, 6].forEach(count => compare(`frozen${count}`, [frozenBonus(count)]));
    [-20, 75, 110, 110].forEach((resistance, index) => compare(`resist${index + 1}`, growingPerilBonus(resistance, index === 3 ? 5 : 0)));
    compare('tailwind', [calculateBuild(buildWith('', { multiplierTailwind: 15 })).defence.deflectEffectPct]);
    for (const distance of [20, 55, 90, 120]) {
      const [factor] = results.get(`distance${distance}`)!;
      expect(accuracyAt(distance)).toBe(Math.floor(accuracyAt(20) * factor! + (distance >= 90 ? -1e-9 : 0)));
    }
    expect(results.get('unmodelledConstants')).toEqual([0.5, 16]);
    const baseline = ashOffence('poe2', false, false);
    [[false, true], [true, false], [true, true]].forEach(([automatic, configured], index) => {
      const ash = ashOffence('poe2', automatic!, configured!);
      const { auraEnemyDb } = runCalcSetup(buildWith(automatic ? ashSource : '', { conditionEnemyCoveredInAsh: configured! }));
      compare(`ash${index + 1}`, [auraEnemyDb.sum('INC', 'SelfIgniteChance'), ash.igniteDps / baseline.igniteDps, ash.hitDps / baseline.hitDps]);
    });
    const [jewel] = parseModLine(jewelEffect, 'test', { game: 'poe2' });
    const duration = parseModLineWithProvenance(exposure, 'test', { game: 'poe2' });
    compare('parser', [Number(jewel?.value), duration.mods.length, Number(duration.status !== 'ignored')]);
    for (const [charge, element] of [['Frenzy', 'Cold'], ['Power', 'Physical'], ['Endurance', 'Fire']] as const) {
      [false, true, true].forEach((enabled, index) => compare(`${charge}${index + 1}`,
        [extraDamage(charge, element, enabled, index === 2 ? 3 : 0)]));
    }
    [39, 40, 41, 42].forEach(level => compare(`doom${level}`, doomBlast(21, level - 21).slice(0, 2)));
    expect(comparisons.filter(comparison => !(comparison.error <= 0.005))).toEqual([]);
    console.info(`PoB2 ${oracleCommit.slice(0, 8)} LuaJIT compared ${comparisons.length} values with maximum relative error ${(100 * Math.max(...comparisons.map(comparison => comparison.error))).toFixed(4)}%`);
  },
);
