import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Build, type GemInstance, type Item, type Mod, type PassiveNode, type SkillGroup } from '@webpob/core';
import { createEmptyBuild, getGemsForGame, registerGemsData, setRegisteredGems } from '@webpob/data';
import { applyPreStatAscendancyMechanics } from '../ascendancyMods.js';
import { runCalcSetup } from '../calcSetup.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import { evaluateAurasAndWatchersEye } from '../reservationRuntime.js';
import { applyPoe1PlayerResistancesToMinions, resolvePoe1SelectedMinion } from './poe1MinionRuntime.js';

const originalGems = getGemsForGame('poe1');
beforeAll(() => {
  const data = new URL('../../../../apps/web/public/data/poe1-gems.json', import.meta.url);
  registerGemsData('poe1', JSON.parse(readFileSync(data, 'utf8')));
});
afterAll(() => setRegisteredGems('poe1', originalGems));

const gem = (id: string, level = 20, quality = 0, more: Partial<GemInstance> = {}): GemInstance => ({
  gemId: `poe1_${id}`, instanceId: id, enabled: true, level, quality, ...more,
});
const group = (gems: GemInstance[], slot?: SkillGroup['slot']): SkillGroup => ({
  id: gems[0]!.instanceId, label: gems[0]!.instanceId, enabled: true, gems, slot,
});
const mod = (name: string, type: Mod['type'], value: Mod['value'], source = 'Test'): Mod => ({
  name, type, value, source, flags: 0, keywordFlags: 0,
});

function buildWith(...skills: SkillGroup[]): Build {
  const build = createEmptyBuild('poe1');
  build.tree.allocatedNodeIds = [];
  build.skills = skills;
  build.mainSkillGroupId = skills[0]?.id ?? '';
  return build;
}

function equipGloves(build: Build, explicits: string[], name = 'Test Gloves'): void {
  const gloves: Item = { id: 'gloves', baseName: 'Wool Gloves', name, rarity: 'RARE',
    slotType: 'Gloves', quality: 0, implicits: [], explicits };
  build.items[gloves.id] = gloves;
  build.equipped.Gloves = gloves.id;
}

const auras = (build: Build, playerDb = new ModDB(), minionDb = new ModDB()) =>
  evaluateAurasAndWatchersEye({ build, playerDb, minionDb, enemyDb: new ModDB() });

describe('PoE 1 golem buffs', () => {
  it.each(['summonlightninggolem', 'summonlightninggolemaltx'])('requires Lightning Golem Wrath explicitly for %s', (id) => {
    const build = buildWith(group([gem(id)]));
    let result = auras(build);
    expect(result.playerDb.sum('BASE', 'LightningMax', ModFlag.Attack)).toBe(0);
    expect(result.minionDb.sum('BASE', 'LightningMax', ModFlag.Spell)).toBe(0);
    build.config.rawInputs = { summonLightningGolemEnableWrath: true };
    result = auras(build);
    // Path of Building shows 5–48 on Fireball after its 240% damage effectiveness.
    expect(result.playerDb.sum('BASE', 'LightningMax', ModFlag.Attack)).toBeGreaterThan(0);
    expect(result.playerDb.sum('BASE', 'LightningMin', ModFlag.Spell)).toBe(2);
    expect(result.playerDb.sum('BASE', 'LightningMax', ModFlag.Spell)).toBe(20);
    expect(result.minionDb.sum('BASE', 'LightningMax', ModFlag.Spell)).toBe(20);
    build.skills[0]!.gems[0]!.enableGlobal1 = false;
    expect(auras(build).playerDb.sum('BASE', 'LightningMax', ModFlag.Attack)).toBe(0);
  });

  it('uses the post-3.26 Stone and Chaos golem buffs', () => {
    const { playerDb } = auras(buildWith(group([gem('summonchaosgolem'), gem('summonstonegolem')])));
    expect(playerDb.sum('BASE', 'ChaosResist')).toBe(17);
    expect(playerDb.sum('INC', 'Armour')).toBe(16);
  });

  it('scales normal and Safeguarding buffs with quality, Enhance, buff effect and golem-specific modifiers', () => {
    const playerDb = new ModDB();
    playerDb.addMods([
      ...parseModLines([
        '50% increased Effect of the Buff granted by your Chaos Golems',
        '25% increased Effect of the Buff granted by your Stone Golems',
      ], 'Golem passives', { game: 'poe1' }),
      mod('StoneGolemBuffEffect', 'INC', 25),
      mod('BuffEffect', 'INC', 10),
      mod('BuffEffectOnSelf', 'INC', 20),
      mod('BuffEffectOnPlayer', 'INC', 10),
      mod('BuffEffectOnSelf', 'MORE', 25),
    ]);
    auras(buildWith(group([gem('summonchaosgolem', 20, 20), gem('summonstonegolemalty', 20, 20), gem('supportenhance', 3)])), playerDb);
    // 36 gem quality + 50 golem-specific + 40 generic, then 25% more.
    expect(playerDb.sum('BASE', 'ChaosResist')).toBe(48);
    expect(playerDb.sum('BASE', 'takenFromStoneGolemBeforeYou')).toBe(42);
    expect(playerDb.sum('INC', 'Armour')).toBe(0);
  });

  it.each([
    ['stone', 'x', 'Physical'], ['chaos', 'x', 'Chaos'], ['flame', 'x', 'Fire'], ['ice', 'x', 'Cold'],
    ['lightning', 'x', 'Lightning'], ['carrion', 'x', 'Carrion'], ['flame', 'y', 'Fire'], ['ice', 'y', 'Cold'],
    ['carrion', 'y', 'Carrion'], ['chaos', 'y', 'Chaos'],
  ])('keeps the %s alt%s golem condition without sharing its player buff', (kind, variant, condition) => {
    const { playerDb, minionDb } = auras(buildWith(group([gem(`summon${kind}golemalt${variant}`, 20, 20)])));
    expect(playerDb.getEvalContext().conditions[`Have${condition}Golem`]).toBe(true);
    expect(playerDb.entriesByPrefix('').flatMap(([, mods]) => mods).filter((entry) =>
      entry.source.startsWith('Aura/Buff:') && typeof entry.value === 'number')).toEqual([]);
    expect(minionDb.sum('BASE', 'PhysicalMax', 0, KeywordFlag.Minion)).toBe(0);
  });

  it('uses the recipient buff effect for Carrion Golem flat damage', () => {
    const minionDb = new ModDB();
    minionDb.addMods([mod('BuffEffect', 'INC', 10), mod('BuffEffectOnSelf', 'INC', 40), mod('BuffEffect', 'MORE', 20)]);
    auras(buildWith(group([gem('summoncarriongolem')])), new ModDB(), minionDb);
    expect(minionDb.sum('BASE', 'PhysicalMin', 0, KeywordFlag.Minion)).toBe(48);
    expect(minionDb.sum('BASE', 'PhysicalMax', 0, KeywordFlag.Minion)).toBe(73);
  });

  it.each([['3_26', 100], ['3_27', 50], ['3_28', 0], ['3_29', 0], ['3_30', 0]])('sets the Liege fallback for %s', (treeVersion, effect) => {
    const db = new ModDB();
    const liege: PassiveNode = { id: 1, name: { en: 'Liege of the Primordial', zh: '' }, kind: 'notable',
      x: 0, y: 0, adjacent: [], stats: [], ascendancyId: 'Elementalist' };
    applyPreStatAscendancyMechanics({ game: 'poe1', db, allocatedNodes: [liege], treeVersion });
    expect(db.sum('BASE', 'ActiveGolemLimit')).toBe(2);
    expect(db.sum('INC', 'GolemBuffEffect')).toBe(effect);
    const build = buildWith(group([gem('summonchaosgolem')]));
    auras(build, db);
    expect(db.getEvalContext().stats.ActiveGolemLimit).toBe(3);
    expect(db.sum('BASE', 'ChaosResist')).toBe(Math.trunc(17 * (1 + effect / 100)));
  });

  it('preserves parsed Liege bonuses and applies the Elemancer fallback', () => {
    const db = new ModDB();
    const liege: PassiveNode = { id: 1, name: { en: 'Liege of the Primordial', zh: '' }, kind: 'notable',
      x: 0, y: 0, adjacent: [], stats: [], ascendancyId: 'Elementalist' };
    db.addMods([mod('ActiveGolemLimit', 'BASE', 2, 'Tree: Liege of the Primordial'),
      mod('GolemBuffEffect', 'INC', 50, 'Tree: Liege of the Primordial')]);
    const elemancer: PassiveNode = { ...liege, id: 2, name: { en: 'Elemancer', zh: '' } };
    applyPreStatAscendancyMechanics({ game: 'poe1', db, allocatedNodes: [liege, elemancer], treeVersion: '3_27' });
    auras(buildWith(group([gem('summonchaosgolem')])), db);
    expect(db.getEvalContext().stats.ActiveGolemLimit).toBe(5);
    expect(db.sum('INC', 'GolemBuffEffect')).toBe(50);
  });
});

describe('PoE 1 minion counts and Bonemeld', () => {
  it('seeds Primordial Bond from the golem cap and ignores inactive weapon sets and duplicate types', () => {
    const build = buildWith(group([gem('fireball')]), group([gem('summonstonegolem')], 'Weapon 1 Swap'));
    equipGloves(build, ['+3 to maximum number of Summoned Golems', '10% increased Damage per Summoned Golem']);
    let { db } = runCalcSetup(build);
    expect(db.getEvalContext().stats.ActiveGolemLimit).toBe(0);
    expect(db.getEvalContext().multipliers).toMatchObject({ ActiveGolem: 0, SummonedGolemTypes: 0, NonVaalSummonedMinion: 0 });
    expect(db.sum('INC', 'Damage')).toBe(0);
    build.activeWeaponSet = 2;
    ({ db } = runCalcSetup(build));
    expect(db.getEvalContext().stats.ActiveGolemLimit).toBe(4);
    expect(db.getEvalContext().multipliers).toMatchObject({ ActiveGolem: 4, SummonedGolemTypes: 1, NonVaalSummonedMinion: 4 });
    expect(db.sum('INC', 'Damage')).toBe(40);
    build.skills[1]!.gems.push(gem('summonstonegolemaltx'), gem('summonchaosgolem'));
    ({ db } = runCalcSetup(build));
    expect(db.getEvalContext().multipliers).toMatchObject({ ActiveGolem: 6, SummonedGolemTypes: 2, NonVaalSummonedMinion: 6 });
    build.config.rawInputs = { multiplierActiveGolem: 2 };
    ({ db } = runCalcSetup(build));
    expect(db.getEvalContext().stats.ActiveGolemLimit).toBe(2);
    expect(db.getEvalContext().multipliers).toMatchObject({ ActiveGolem: 2, SummonedGolemTypes: 2, NonVaalSummonedMinion: 2 });
  });

  it.each(['dominatingblow', 'vaaldomination'])('uses the non-Vaal cap from %s for Bonemeld', (id) => {
    const build = buildWith(group([gem(id), gem('heraldofpurity'), gem('summonskitterbots'), gem('animateguardian'), gem('summonstonegolem')]));
    build.config.rawInputs = { resistancePenalty: 0 };
    equipGloves(build, ['+3 to maximum number of Summoned Golems', '+70% to all Resistances',
      '-2% to all Resistances per Minion from your Non-Vaal Skills',
      '4% increased Defences per Minion from your Non-Vaal Skills',
      'Minions gain added Resistances equal to 50% of your Resistances']);
    let { db, auraMinionDb } = runCalcSetup(build);
    // 9 sentinels of dominance + 4 sentinels of purity + 2 skitterbots + 1 guardian + 4 golems.
    expect(db.getEvalContext().multipliers.NonVaalSummonedMinion).toBe(20);
    expect(db.sum('INC', 'Armour')).toBe(96);
    expect(db.sum('BASE', 'FireResist')).toBe(30);
    expect(auraMinionDb.sum('BASE', 'FireResist')).toBe(15);
    expect(auraMinionDb.sum('BASE', 'ChaosResist')).toBe(15);
    build.config.rawInputs.multiplierNonVaalSummonedMinion = 2;
    ({ db, auraMinionDb } = runCalcSetup(build));
    expect(db.sum('INC', 'Armour')).toBe(24);
    expect(auraMinionDb.sum('BASE', 'FireResist')).toBe(33);
  });

  it('resolves minion limit breakpoints with socketed levels and linked Empower', () => {
    const build = buildWith(group([
      gem('raisespectre', 20), gem('raisezombie', 20), gem('summonskeletons', 20),
      gem('supportsummonphantasm', 20), gem('supportempower', 4),
    ], 'Gloves'));
    expect(runCalcSetup(build).db.getEvalContext().multipliers.NonVaalSummonedMinion).toBe(25);
    equipGloves(build, ['+2 to Level of Socketed Minion Gems']);
    expect(runCalcSetup(build).db.getEvalContext().multipliers.NonVaalSummonedMinion).toBe(29);
  });

  it('counts the remaining minion caps and the extra Scorching Skitterbot', () => {
    const build = buildWith(group([
      gem('summonragingspiritaltx'), gem('summonsentinelofradiance'), gem('summonelementalrelic'), gem('heraldofagony'),
      gem('absolution'), gem('summonholyrelic'), gem('summonreaper'), gem('raisespiders'), gem('manifestdancingdervishes'),
      gem('summonskitterbots'),
    ]));
    equipGloves(build, ['+1 to maximum number of Summoned Holy Relics', 'Summon Skitterbots also summons a Scorching Skitterbot']);
    // Enormity 6, sentinel 1, relics 3, crawler 1, Absolution 3, holy relics 2, reaper 1, spiders 20, dervishes 2, bots 3.
    expect(runCalcSetup(build).db.getEvalContext().multipliers.NonVaalSummonedMinion).toBe(42);
  });

  it('adds capped and signed player resistances once and can refresh the contribution', () => {
    const playerDb = new ModDB();
    const minionDb = new ModDB();
    playerDb.addMods([mod('MinionResFromPlayerPct', 'BASE', 50), mod('FireResist', 'BASE', 170),
      mod('ColdResist', 'BASE', 45), mod('LightningResist', 'BASE', -15), mod('ChaosResist', 'BASE', 71)]);
    applyPoe1PlayerResistancesToMinions(playerDb, minionDb);
    applyPoe1PlayerResistancesToMinions(playerDb, minionDb);
    expect(['Fire', 'Cold', 'Lightning', 'Chaos'].map((element) => minionDb.sum('BASE', `${element}Resist`)))
      .toEqual([37, 22, -8, 35]);
    applyPoe1PlayerResistancesToMinions(playerDb, minionDb, { fire: 80, cold: 10, lightning: 0, chaos: 0 });
    expect(['Fire', 'Cold', 'Lightning', 'Chaos'].map((element) => minionDb.sum('BASE', `${element}Resist`)))
      .toEqual([40, 5, 0, 0]);
  });

  it.each(['summonragingspirit', 'summonragingspiritaltx'])('uses the Instability skill for %s', (id) => {
    const db = new ModDB();
    db.addMod(mod('Instability', 'FLAG', true));
    const spirit = gem(id, 20, 0, { skillMinion: 'SummonedRagingSpirit', skillMinionSkill: 2 });
    // Monster ally life at level 70 is 1478, with a 2.16 base life multiplier for Raging Spirits.
    const damage = Math.floor(Math.floor(1478 * 2.16) * 0.33);
    expect(resolvePoe1SelectedMinion(spirit, 20, { minionLevel: 70 }, db)).toMatchObject({
      showAverage: true, profile: { critChance: 0, elementalDamage: { Fire: [damage, damage] }, limitStat: 'ActiveRagingSpiritLimit' },
    });
    expect(resolvePoe1SelectedMinion({ ...spirit, skillMinionSkill: 1 }, 20, { minionLevel: 70 }, db)).toBeUndefined();
  });
});

describe('The Hand of Phrecia', () => {
  it.each([false, true])('shares player auras with a linked minion, with Generosity %s', (generosity) => {
    const build = buildWith(group([gem('haste'), gem('wrath'), ...(generosity ? [gem('supportgenerosity')] : [])]));
    equipGloves(build, ['Non-Curse Auras from your Skills only apply to you and Linked Targets'], 'The Hand of Phrecia');
    let result = auras(build);
    expect(result.activeAurasAffectingMinions.size).toBe(0);
    expect(result.minionDb.sum('INC', 'MovementSpeed')).toBe(0);
    expect(result.minionDb.sum('BASE', 'LightningMax', ModFlag.Attack, KeywordFlag.Attack)).toBe(0);
    build.config.rawInputs = { linkedToMinion: true };
    result = auras(build);
    expect(result.activeAurasAffectingPlayer).toEqual(new Set(generosity ? [] : ['Haste', 'Wrath']));
    expect(result.activeAurasAffectingMinions).toEqual(new Set(['Haste', 'Wrath']));
    expect(result.minionDb.sum('INC', 'MovementSpeed')).toBeGreaterThan(0);
    expect(result.minionDb.sum('BASE', 'LightningMax', ModFlag.Attack, KeywordFlag.Attack)).toBeGreaterThan(0);
  });
});
