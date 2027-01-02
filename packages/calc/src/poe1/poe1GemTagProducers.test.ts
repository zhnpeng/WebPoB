import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, type Build, type BuildConfig, type EquipmentSlotId, type Item } from '@webpob/core';
import { createEmptyBuild, getGemById, getGemsForGame, registerGemsData, setRegisteredGems } from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { injectCompiledGemMods } from '../actorBusRuntime.js';
import { runCalcDefence } from '../calcDefence.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const previous = getGemsForGame('poe1');
beforeAll(() => registerGemsData('poe1', JSON.parse(readFileSync(resolve(root, 'apps/web/public/data/poe1-gems.json'), 'utf8'))));
afterAll(() => setRegisteredGems('poe1', previous));

function make(groups: string[], rawInputs: BuildConfig['rawInputs'] = {}, customMods = '') {
  const build = createEmptyBuild('poe1');
  build.skills = groups.map((label, i) => ({
    id: String(i), label, enabled: true,
    gems: label.split(' ').map((id, j) => ({
      instanceId: `${i}-${j}`, gemId: 'poe1_' + id, enabled: true, quality: 0, level: 20,
    })),
  }));
  build.mainSkillGroupId = '0';
  build.config = { ...build.config, customMods, rawInputs };
  return build;
}

function equip(build: Build, slot: EquipmentSlotId, baseName: string, ...explicits: string[]) {
  const item: Item = { id: slot, name: baseName, slotType: slot, baseName, rarity: 'RARE', quality: 0, implicits: [], explicits };
  build.items[slot] = item;
  build.equipped[slot] = slot;
  return item;
}

describe('PoE 1 actor conditions', () => {
  it('only changes the uncancellable part of Blood Sacrament reservation under Dissolution', () => {
    const run = (enabled: boolean) => {
      const b = make(['bloodsacramentunique'], { bloodSacramentReservationEHP: enabled });
      b.level = 90;
      b.skills[0]!.gems[0]!.stageCount = 10;
      const setup = runCalcSetup(b);
      setup.db.addMod({ name: 'DamageInsteadReservesLife', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Test' });
      return runCalcDefence(b, setup).defence;
    };
    const off = run(false);
    const on = run(true);
    expect(on.lifeReserved).toBe(Math.ceil(on.life * 0.2));
    expect(on.lifeUnreserved).toBe(off.lifeUnreserved);
    expect(off.mitigationBreakdown!.pools.lifeBefore).toBe(off.life);
    expect(on.mitigationBreakdown!.pools.lifeBefore).toBeCloseTo(on.life * 0.8);
    expect(on.effectiveHitPool).toBeLessThan(off.effectiveHitPool);
    const initial = runCalcSetup(make(['bloodsacramentunique']));
    expect(initial.auraEval.lifeReservations[0]?.effectivePct).toBe(66);
  });

  it('adds Gluttony projectiles only when Disgorged is spelled exactly', () => {
    const count = (raw: BuildConfig['rawInputs'], skill = 'fireball supportgluttony') =>
      calculateBuild(make([skill], raw)).offence.projectileCount;
    expect(count({})).toBe(1);
    expect(count({ disgorged: true })).toBe(1);
    expect(count({ Disgorged: true })).toBe(8);
    expect(count({ Disgorged: true }, 'fireball')).toBe(1);
  });

  it('routes both Frost Shield branches through the enemy and gates them on Effective', () => {
    const run = (inside: boolean, effective = true) => {
      const b = make(['frostshield'], { frostShieldStages: 4, conditionEnemyInFrostGlobe: inside, conditionEffective: effective });
      b.level = 90;
      const { db, auraEnemyDb, auraMinionDb } = runCalcSetup(b);
      expect(db.getEvalContext().conditions.EnemyInFrostGlobe).toBeFalsy();
      expect(auraEnemyDb.getEvalContext().conditions.InFrostGlobe).toBeFalsy();
      expect(auraEnemyDb.getEvalContext().conditions.EnemyInFrostGlobe).toBe(inside && effective);
      injectCompiledGemMods(db, auraEnemyDb, auraMinionDb, getGemById('poe1', 'poe1_frostshield')!.compiledMods!,
        'Frost Shield', { game: 'poe1' });
      expect(db.sum('BASE', 'FrostGlobeDamageMitigation')).toBe(inside && effective ? 20 : 60);
      return calculateBuild(b).defence.maxPhysHitTaken;
    };
    const outside = run(false);
    expect(run(true)).toBeLessThan(outside);
    expect(run(true, false)).toBe(outside);
  });

  it('applies both Misty Reflection debuffs only to the enemy', () => {
    for (const [enabled, effective] of [[false, true], [true, false], [true, true]] as const) {
      const b = make(['fireball', 'mistyreflection'], { enemyHitMistyReflection: enabled, conditionEffective: effective });
      const { db, auraEnemyDb } = runCalcSetup(b);
      expect(db.getEvalContext().conditions.MistyReflection).toBeFalsy();
      expect(db.sum('INC', 'DamageTaken')).toBe(0);
      expect(auraEnemyDb.sum('INC', 'DamageTaken')).toBe(enabled && effective ? 30 : 0);
      expect(auraEnemyDb.more('Damage')).toBeCloseTo(enabled && effective ? 0.7 : 1);
    }
    expect(runCalcSetup(make(['fireball'], { enemyHitMistyReflection: true })).auraEnemyDb.more('Damage')).toBe(1);
  });

  it('checks Maim on the enemy for both the active and a secondary support', () => {
    for (const skills of [['cyclone supportmaim'], ['cyclone', 'cyclone supportmaim']]) {
      const run = (enabled: boolean, effective = true) => {
        const b = make(skills, { conditionEnemyMaimed: enabled, conditionEffective: effective });
        const { db, auraEnemyDb } = runCalcSetup(b);
        expect(db.getEvalContext().conditions.Maimed).toBeFalsy();
        expect(auraEnemyDb.getEvalContext().conditions.Maimed).toBe(enabled && effective);
        return calculateBuild(b).offence.averageHit;
      };
      expect(run(true)).toBeGreaterThan(run(false));
      expect(run(true, false)).toEqual(run(false));
    }
  });

  it('requires the Searching Eye Jewel in the granting item and an attack to inflict Maim', () => {
    const b = make(['cyclone', 'cyclone supportmaim']);
    equip(b, 'Gloves', 'Iron Gauntlets', 'Has 1 Abyssal Socket',
      'With a Searching Eye Jewel socketed, Maim Enemies for 4 seconds on Hit with Attacks');
    const bonus = () => runCalcSetup(b).auraEnemyDb.sum('INC', 'PhysicalDamageTaken');
    expect(bonus()).toBe(0);
    b.items.eye = { id: 'eye', baseName: 'Searching Eye Jewel', name: 'Eye', slotType: 'Any',
      quality: 0, rarity: 'RARE', implicits: [], explicits: [] };
    Object.assign(b.equipped, { 'Gloves Abyssal Socket 1': 'eye' });
    expect(bonus()).toBe(10);
    b.config.rawInputs = { conditionEffective: false };
    expect(bonus()).toBe(0);
    b.config.rawInputs = {};
    b.skills[0]!.gems[0]!.gemId = 'poe1_fireball';
    expect(bonus()).toBe(0);
  });

  it('converts Rejuvenation Totem life regeneration only while the modifier is equipped', () => {
    const b = make(['rejuvenationtotem']);
    const line = 'Rejuvenation Totem also grants Mana Regeneration equal to 15% of its Life Regeneration';
    expect(parseModLine(line, 'Item', { game: 'poe1' })).toMatchObject([
      { name: 'Condition:RejuvenationTotemManaRegen', type: 'FLAG', value: true },
    ]);
    equip(b, 'Helmet', 'Iron Hat', line);
    const db = runCalcSetup(b).db;
    expect(db.sum('BASE', 'LifeRegen')).toBeGreaterThan(0);
    expect(db.sum('BASE', 'ManaRegen')).toBeCloseTo(db.sum('BASE', 'LifeRegen') * 0.15, 4);
    delete b.equipped.Helmet;
    expect(runCalcSetup(b).db.sum('BASE', 'ManaRegen')).toBe(0);
  });
});

describe('PoE 1 skill multipliers', () => {
  it.each([0, 2, 10])('limits Invention damage and area to 100%% after %i seconds', seconds => {
    const b = make(['firetrap supportinvention'], { inventionMineTrapPlacedDuration: seconds });
    const { db, auraEnemyDb, auraMinionDb } = runCalcSetup(b);
    injectCompiledGemMods(db, auraEnemyDb, auraMinionDb, getGemById('poe1', 'poe1_supportinvention')!.compiledMods!,
      'Invention', { game: 'poe1' });
    for (const flags of [KeywordFlag.Trap, KeywordFlag.Mine, KeywordFlag.Spell]) {
      const expected = flags === KeywordFlag.Spell ? 0 : Math.min(100, 20 * seconds);
      expect(db.sum('INC', 'AreaOfEffect', 0, flags)).toBe(expected);
      expect(db.more('Damage', 0, flags)).toBeCloseTo(1 + expected / 100);
    }
    expect(calculateBuild(b).offence.areaOfEffectMod ?? 1).toBeCloseTo(1 + Math.min(1, 0.2 * seconds));
  });

  it('scales Swiftness with removed Momentum only', () => {
    const speed = (removed: number, skill = 'cyclone supportmomentum') => runCalcSetup(make([skill], {
      MomentumStacks: 5, MomentumSwiftnessStacks: removed,
    })).db.sum('INC', 'MovementSpeed');
    expect(speed(0)).toBe(0);
    expect(speed(3)).toBe(45);
    expect(speed(3, 'fireball supportmomentum')).toBe(0);
  });

  it.each([0, 3, 8])('caps %i Steel Wards at six for projectile attacks only', count => {
    const { db } = runCalcSetup(make(['shatteringsteelaltx'], { steelWards: count }));
    expect(db.getEvalContext().multipliers.SteelWardCount).toBe(count);
    expect(db.sum('BASE', 'ProjectileBlockChance')).toBe(8 * Math.min(6, count));
    expect(db.sum('BASE', 'BlockChance')).toBe(0);
  });

  it('separates Exemplar attack crit count from the boolean and applies both total caps', () => {
    const run = (count: number, combat = true) => {
      const b = make(['summonskeletons supportexemplar'], {
        conditionCritRecently: true, multiplierCritRecently: count, conditionCombat: combat,
      });
      expect(runCalcSetup(b).db.getEvalContext().multipliers.CritRecently).toBe(combat ? count : 0);
      const { critChance, critMultiplier } = calculateBuild(b).offence;
      return [critChance, critMultiplier];
    };
    expect(run(0)).toEqual([5, 130]);
    expect(run(2)).toEqual([9, 170]);
    expect(run(20)).toEqual([15, 230]);
    expect(run(20, false)).toEqual(run(0));
  });

  it.each([3, 12])('preserves %i configured webs without applying them after the source is disabled', count => {
    let build = make(['fireball', 'aspectofthespider'], { aspectOfTheSpiderWebStacks: count });
    const cap = "Aspect of the Spider can inflict Spider's Web on Enemies an additional time";
    equip(build, 'Gloves', 'Iron Gauntlets', cap);
    equip(build, 'Boots', 'Iron Greaves', cap);
    expect(runCalcSetup(build).auraEnemyDb.sum('INC', 'DamageTaken')).toBe(5 * Math.min(count, 5));
    build.skills[1]!.enabled = false;
    for (let i = 0; i < 2; i++) {
      build = xmlToBuild(buildToPobXml(build));
      const { auraEnemyDb, db, auraMinionDb } = runCalcSetup(build);
      expect(build.config.rawInputs?.aspectOfTheSpiderWebStacks).toBe(count);
      expect(auraEnemyDb.sum('INC', 'DamageTaken')).toBe(0);
      for (const actor of [db, auraMinionDb, auraEnemyDb]) {
        expect(actor.getEvalContext().conditions.EnemySpiderWeb).toBeFalsy();
        expect(actor.getEvalContext().multipliers.SpiderWeb).toBeUndefined();
      }
    }
    build.skills[1]!.enabled = true;
    expect(runCalcSetup(build).auraEnemyDb.sum('INC', 'DamageTaken')).toBe(5 * Math.min(count, 5));
    build.skills.pop();
    expect(runCalcSetup(build).auraEnemyDb.sum('INC', 'DamageTaken')).toBe(0);
  });

  it('preserves an explicit external web condition without synthesizing local stacks', () => {
    const b = make(['fireball'], { aspectOfTheSpiderWebStacks: 12, conditionEnemySpiderWeb: true });
    b.config.customMods = "Enemies affected by your Spider's Webs deal 10% reduced Damage";
    const { db, auraEnemyDb } = runCalcSetup(b);
    expect(db.sum('INC', 'EnemyDamageDealt')).toBe(-10);
    expect(auraEnemyDb.sum('INC', 'DamageTaken')).toBe(0);
    expect(auraEnemyDb.getEvalContext().multipliers.SpiderWeb).toBeUndefined();
  });

  it.each([0, 2, 7])('applies %i webs once, capped by the local Aspect and equipment', count => {
    const b = make(['aspectofthespider'], { aspectOfTheSpiderWebStacks: count });
    for (const cap of [3, 4]) {
      if (cap === 4) equip(b, 'Gloves', 'Iron Gauntlets', "Aspect of the Spider can inflict Spider's Web on Enemies an additional time");
      const { db, auraEnemyDb } = runCalcSetup(b);
      expect(db.getEvalContext().multipliers.SpiderWebApplyStack).toBeUndefined();
      expect(auraEnemyDb.getEvalContext().multipliers.SpiderWeb).toBe(Math.min(count, cap));
      expect(auraEnemyDb.sum('INC', 'DamageTaken')).toBe(5 * Math.min(count, cap));
      expect(auraEnemyDb.getEvalContext().conditions.EnemySpiderWeb).toBe(count > 0);
    }
  });

  it.each(['cyclone', 'cyclonealtx', 'vaalcyclone', 'vaalcyclonealtx'])('uses hand-specific and unarmed range for %s', id => {
    const b = make([id]);
    const area = () => calculateBuild(b).offence.areaOfEffectMod ?? 1;
    expect(area()).toBe(1);
    b.config.customMods = '+0.2 metres to Melee Strike Range';
    expect(area()).toBe(1.3);
    for (const slot of ['Weapon 1', 'Weapon 2'] as const) {
      const main = slot === 'Weapon 1';
      const item = equip(b, slot, 'Rusted Sword', main ? '+2 to Weapon Range' : '+4 to Weapon Range');
      item.weaponStats = { physicalMin: 10, physicalMax: 10, attacksPerSecond: 1, critChance: 5, weaponType: 'Sword', twoHanded: false };
      expect(area()).toBe(main ? 1.6 : 1.75);
    }
    expect(runCalcSetup(b).db.getEvalContext().multipliers.AdditionalMeleeRange).toBeUndefined();
  });

  it('only sacrifices Rage for Ragestorm and applies separate radius and damage divisors', () => {
    const hit = (part: number, count: number) => {
      const b = make(['ragevortex'], { sacrificedRageCount: count });
      b.skills[0]!.gems[0]!.skillPart = part;
      return calculateBuild(b).offence.averageHit;
    };
    const first = hit(1, 0);
    expect(hit(1, 4)).toBe(first);
    expect(hit(2, 3) / first).toBeCloseTo(1.3, 2);
    expect(hit(2, 0) / first).toBeCloseTo(1.6, 2);
    expect(hit(2, 50)).toBe(hit(2, 0));
    const skill = new ModDB();
    injectCompiledGemMods(skill, new ModDB(), new ModDB(), getGemById('poe1', 'poe1_ragevortex')!.compiledMods!,
      'Rage Vortex', { game: 'poe1' });
    skill.setMultiplier('RageSacrificed', 3);
    expect(skill.sum('BASE', 'AreaOfEffect')).toBe(1);
    expect(skill.more('Damage')).toBeCloseTo(1.3);
  });

  it('counts queued Voltaxic Bursts as buffs only for that skill and only once per calculation', () => {
    const b = make(['voltaxicburst'], {}, '10% increased Damage per Buff on you');
    const hit = () => calculateBuild(b).offence.averageHit;
    const base = hit();
    b.config.rawInputs = { voltaxicBurstSpellsQueued: 4 };
    expect(hit() / base).toBeCloseTo(1.04 * 1.4, 4);
    expect(hit() / base).toBeCloseTo(1.04 * 1.4, 4);
    b.skills[0]!.gems[0]!.gemId = 'poe1_fireball';
    const other = hit();
    b.config.rawInputs = { voltaxicBurstSpellsQueued: 0 };
    expect(hit()).toBe(other);
  });
});

const cache = process.env.WEBPOB_POE1_ORACLE_CACHE ?? resolve(process.env.WEBPOB_ORACLE_ROOT || root, '.cache');
const upstream = resolve(cache, 'upstream-pob');
const lua = process.env.LUAJIT_BIN ?? resolve(cache, 'luajit-src/src/luajit');

it.skipIf(process.env.WEBPOB_LIVE_LUAJIT !== '1' || !existsSync(lua) || !existsSync(upstream))('checks live PoB ConfigOptions, Voltaxic buffs, Cyclone range and Ragestorm scaling', () => {
  const script = String.raw`
function loadfile(filename)
  local input, err = io.open(filename, 'r')
  if not input then return nil, err end
  local content = input:read('*a')
  input:close()
  return loadstring((content:gsub('^#@[^\r\n]*', '--')), '@' .. filename)
end
function dofile(filename) return assert(loadfile(filename))() end
local origPrint = print
print = function() end
dofile('HeadlessWrapper.lua')
local inputs = ""
for _, key in ipairs({"inventionMineTrapPlacedDuration","MomentumSwiftnessStacks","steelWards","multiplierCritRecently","sacrificedRageCount","voltaxicBurstSpellsQueued","aspectOfTheSpiderWebStacks"}) do
  inputs = inputs .. '<Input name="' .. key .. '" number="3"/>'
end
for _, key in ipairs({"bloodSacramentReservationEHP","Disgorged","conditionEnemyInFrostGlobe","enemyHitMistyReflection","conditionEnemyMaimed"}) do
  inputs = inputs .. '<Input name="' .. key .. '" boolean="true"/>'
end
local function probe(config)
  local xml = '<PathOfBuilding><Build level="90" className="Witch" ascendClassName="None" mainSocketGroup="1" targetVersion="3_0"/><Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes=""/></Tree><Skills><Skill enabled="true" mainActiveSkill="1"><Gem nameSpec="Voltaxic Burst" enabled="true" level="20" quality="0"/></Skill></Skills><Config>' .. config .. '</Config></PathOfBuilding>'
  loadBuildFromXML(xml, "TagProbe")
  runCallback("OnFrame")
  local env = build.calcsTab.mainEnv
  local player, enemy = env.player.modDB, env.enemy.modDB
  local values = {}
  for _, key in ipairs({"PlacedDuration","MomentumStacksRemoved","SteelWardCount","CritRecently","RageSacrificedStacks","VoltaxicWaitingStages","BuffOnSelf"}) do
    table.insert(values, player:GetMultiplier(key))
  end
  for _, key in ipairs({"BloodSacramentReservationEHP","Disgorged"}) do
    table.insert(values, player:Flag(nil, "Condition:" .. key) and 1 or 0)
  end
  for _, key in ipairs({"EnemyInFrostGlobe","MistyReflection","Maimed"}) do
    table.insert(values, enemy:Flag(nil, "Condition:" .. key) and 1 or 0)
  end
  origPrint("TagProbe="..table.concat(values, ","))
end
probe("")
probe(inputs)
local function melee(name, mods, config)
  local xml = [=[<PathOfBuilding>
    <Build level="90" className="Witch" ascendClassName="None" mainSocketGroup="1" targetVersion="3_0"/>
    <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes=""/></Tree>
    <Skills><Skill enabled="true" mainActiveSkill="1">
      <Gem skillPart="2" nameSpec="]=] .. name .. [=[" enabled="true" level="20" quality="0"/>
    </Skill></Skills>
    <Items activeItemSet="1"><Item id="1">
Rarity: Normal
Rusted Sword
Implicits: 0
]=] .. mods .. [=[
</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet></Items>
    <Config>]=] .. config .. '</Config></PathOfBuilding>'
  loadBuildFromXML(xml, "MeleeProbe")
  runCallback("OnFrame")
  local skill = build.calcsTab.mainEnv.player.mainSkill
  local db, cfg = skill.skillModList, skill.skillCfg
  origPrint("MeleeProbe=" .. table.concat({db:GetMultiplier("AdditionalMeleeRange"), db:Sum("INC", cfg, "AreaOfEffect"),
    db:GetMultiplier("RageSacrificed"), db:Sum("BASE", cfg, "AreaOfEffect"), db:More(cfg, "Damage")}, ","))
end
melee("Cyclone", "+0.2 metres to Melee Strike Range\n+2 to Weapon Range", "")
melee("Rage Vortex", "", "")
melee("Rage Vortex", "", inputs)
`;
  const output = execFileSync(lua, ['-e', script], {
    cwd: resolve(upstream, 'src'), encoding: 'utf8', timeout: 30000,
    env: {
      ...process.env,
      LUA_PATH: `${upstream}/runtime/lua/?.lua;${upstream}/runtime/lua/?/init.lua;${upstream}/src/?.lua;;`,
      LUA_CPATH: `${resolve(upstream, '../clibs/?.so')};;`,
    },
  });
  expect(output.match(/TagProbe=[0-9,]+/g)).toEqual([
    'TagProbe=0,0,0,0,0,0,0,0,0,0,0,0',
    'TagProbe=3,3,3,3,3,3,3,1,1,1,1,1',
  ]);
  expect(output.match(/MeleeProbe=[0-9.,]+/g)).toEqual([
    'MeleeProbe=4,60,0,0,1',
    'MeleeProbe=0,0,6,3,1.6',
    'MeleeProbe=0,0,3,1,1.3',
  ]);
}, 35000);
