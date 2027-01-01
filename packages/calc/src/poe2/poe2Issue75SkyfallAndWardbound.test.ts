import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { KeywordFlag, ModFlag, type GemInstance } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { detectActiveAllyCandidates } from '../allySummary.js';
import { prepareTriggerActivation } from '../calcOffence.js';
import { groupActivation } from '../triggerActivation.js';
import { runCalcDefence } from '../calcDefence.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { computeMinionGroupOffence, resolvePoe2MinionProfile } from '../minionOffenceEngine.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { registerOracleData } from '../oracleTestFixtures.js';

const skyfall = 'poe2_skyfall';
const wardbound = 'poe2_wardboundminions';
const feedingFrenzy = 'poe2_feedingfrenzysupporttwo';
const addedCold = 'poe2_addedcolddamagesupport';
const addedChaos = 'poe2_addedchaosdamagesupport';
const consideredCasting = 'poe2_sup_considered_casting';
const controlledDestruction = 'poe2_controlleddestructionsupport';
const spellslinger = 'poe2_spellslinger';
const castOnCritical = 'poe2_castoncriticalstrike';
const castOnElementalAilment = 'poe2_castonelementalailment';

beforeAll(registerOracleData);

function gem(gemId: string, level = 20, extra: Partial<GemInstance> = {}): GemInstance {
  return { instanceId: gemId, gemId, level, quality: 0, enabled: true, ...extra };
}

function buildWithGems(...gems: GemInstance[]) {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = '1_0';
  build.tree.allocatedNodeIds = [];
  build.config.enemyIsBoss = 'None';
  build.skills = [{ id: 'summon', label: 'Summon', enabled: true, includeInFullDps: true, gems }];
  build.mainSkillGroupId = 'summon';
  return build;
}

function buildWithSpellslingerSkyfall() {
  const build = buildWithGems(gem(spellslinger, 18, { fromItem: true }), gem(skyfall, 33));
  build.items.wand = {
    id: 'wand', rarity: 'RARE', name: 'Synthetic Wand', baseName: 'Dueling Wand',
    slotType: 'Weapon 1', quality: 0,
    implicits: ['Grants Skill: Level 18 Spellslinger'], explicits: [],
  };
  build.equipped['Weapon 1'] = 'wand';
  const group = build.skills[0]!;
  group.source = 'Item:wand:Synthetic Wand';
  group.slot = 'Weapon 1';
  return build;
}

function buildWithWindBlastAndTriggeredSkyfall(metaGemId: string) {
  const build = buildWithGems(gem(metaGemId), gem(skyfall, 33));
  build.items.staff = {
    id: 'staff', rarity: 'NORMAL', name: 'Lunar Quarterstaff', baseName: 'Lunar Quarterstaff',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
  };
  build.equipped['Weapon 1'] = 'staff';
  build.tree.allocatedNodeIds = [37872]; // Presence Present
  build.config.customMods = [
    'Regenerate 1% of maximum Life per second while an Ally is in your Presence',
    'Gain 15% of maximum Life as Extra maximum Runic Ward',
    ...(metaGemId === castOnCritical ? ['Never deal Critical Strikes'] : []),
  ].join('\n');
  build.skills.unshift({ id: 'wind-blast', label: 'Wind Blast', enabled: true, includeInFullDps: true,
    gems: [gem('poe2_windblast')] });
  build.mainSkillGroupId = 'wind-blast';
  return build;
}

function expectInactiveSkyfall(build: ReturnType<typeof buildWithGems>) {
  const out = calculateBuild(build);
  const { offence, allies } = out;
  expect(offence).toMatchObject({ triggerRate: 0, speed: 0, hitDps: 0, totalDps: 0, fullDps: 0 });
  expect(offence.minionOffence?.activeCount ?? 0).toBe(0);
  expect(offence.minionOffence?.totalDps ?? 0).toBe(0);
  expect(offence.fullDpsBreakdown?.some(entry => entry.groupId === 'summon:minion')).toBe(false);
  expect(allies).toEqual([]);
  return out;
}

describe('Non-Energy Meta skills', () => {
  it.each([
    ['Hand of Chayula', 'poe2_handofchayula', 'Lunar Quarterstaff', 0.90],
    ['Pounce', 'poe2_wolfpounce', 'Familial Talisman', 0.20],
  ] as const)('preserves the attack cadence and DPS of %s', (name, gemId, baseName, speed) => {
    const build = buildWithGems(gem(gemId));
    build.items.weapon = {
      id: 'weapon', rarity: 'NORMAL', name: baseName, baseName,
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    };
    build.equipped['Weapon 1'] = 'weapon';

    const { offence } = calculateBuild(build);
    expect(offence.mainSkillName.en).toBe(name);
    expect(offence.speed).toBe(speed);
    expect(offence.totalDps).toBeGreaterThan(0);
    if (gemId === 'poe2_handofchayula') expect(offence.totalDps).toBeCloseTo(40.89, 2);
    expect(offence.triggerRate).toBeUndefined();
    expect(offence.triggerInfoMessage).toBeUndefined();
  });

  it('includes Spark in Full DPS when socketed in Dead Ringer', () => {
    const build = buildWithGems(gem('poe2_deadringer'), gem('poe2_spark'));
    const { offence } = calculateBuild(build);
    expect(offence.mainSkillName.en).toBe('Spark');
    expect(offence.fullDps).toBeCloseTo(148.46, 2);
    expect(offence.triggerRate).toBeUndefined();
    expect(offence.triggerInfoMessage).toBeUndefined();
  });
});

describe('Skyfall comet and Verisium Octopus', () => {
  it('uses the level 33 octopus profile alongside the comet and counts both in Full DPS', () => {
    const build = buildWithGems(gem(skyfall, 33));
    const { offence, allies } = calculateBuild(build);
    expect(offence.mainSkillName.en).toBe('Skyfall');
    expect(offence.hitDps).toBeGreaterThan(0);
    expect(offence.minionOffence).toMatchObject({ activeCount: 12, maxCount: 12 });
    expect(offence.minionOffence!.totalDps).toBeGreaterThan(0);
    expect(resolvePoe2MinionProfile(gem(skyfall), undefined, 33)?.elementalDamage?.Cold).toEqual([838, 1257]);
    expect(allies).toMatchObject([{
      gemId: skyfall, activeCount: 12, maxCount: 12, isTemporary: true, coldResist: 75,
      averageHit: offence.minionOffence!.averageHit, totalDps: offence.minionOffence!.totalDps,
    }]);
    expect(allies![0]!.life).toBeGreaterThan(0);
    expect(allies![0]!.evasion).toBeGreaterThan(0);
    expect(offence.fullDpsBreakdown).toMatchObject([
      { groupId: 'summon', skillName: { en: 'Skyfall' }, count: 1 },
      { groupId: 'summon:minion', skillName: { en: 'Skyfall (Minions)', zh: '天降杀机（召唤生物）' }, count: 12,
        dps: offence.minionOffence!.totalDps },
    ]);
    expect(offence.fullDps).toBeCloseTo(offence.hitDps + offence.minionOffence!.totalDps, 2);
  });

  it('assigns the octopuses a separate contribution and gates them on the same player cast', () => {
    const build = buildWithSpellslingerSkyfall();
    const source = gem('poe2_spark');
    build.skills.unshift({ id: 'spark', label: '', enabled: true, gems: [source] });
    for (const count of [0, 1]) {
      source.count = count;
      const setup = runCalcSetup(build);
      const graph = prepareTriggerActivation(build, setup, runCalcDefence(build, setup));
      const cast = groupActivation(graph, 'summon')!;
      const army = graph.byKey[graph.summons[cast.key]!]!;
      expect(army).toMatchObject({ parent: cast.key, executor: 'minion', temporary: true,
        count: count * 12, canGenerate: false, canDamage: Boolean(count), nearby: count * 12 });
      expect(army.contributionKey).not.toBe(cast.contributionKey);
      expect(structuredClone(graph)).toEqual(graph);
      const out = calculateBuild(build);
      expect(out.allyPresence?.effectiveNearbyAllies).toBe(count * 12);
      expect(out.offence.minionOffence?.activeCount ?? 0).toBe(count * 12);
    }
  });

  it('requires Spellslinger Energy for both the comet and the octopuses', () => {
    const build = buildWithSpellslingerSkyfall();
    const inactive = expectInactiveSkyfall(build);
    expect(inactive.offence.triggerInfoMessage).toBe('No Spellslinger Triggering Skill Found');
    expect(inactive.breakdowns.find(row => row.label === 'Cast Speed')).toMatchObject({
      note: '0 /s: No Spellslinger Triggering Skill Found',
      noteZh: '0 /s：未找到可为「法术节魔」提供能量的触发技能',
      noteZhTw: '0 /s：未找到可為「拋法者」提供能量的觸發技能',
      sources: [{ source: 'No Triggering Skill Found', type: 'OVERRIDE', value: '0.00 /s' }],
    });
    expect(detectActiveAllyCandidates(build)).toEqual([]);

    const spark = { id: 'spark', label: 'Spark', enabled: true, gems: [gem('poe2_spark')] };
    build.skills.push({ ...spark, weaponSets: [2] });
    expectInactiveSkyfall(build);
    build.skills[1] = spark;

    const { offence, allies } = calculateBuild(build);
    expect(offence.triggerRate).toBeGreaterThan(0);
    expect(offence.hitDps).toBeGreaterThan(0);
    expect(offence.totalDps).toBeGreaterThan(0);
    expect(offence.minionOffence?.activeCount).toBe(12);
    expect(offence.minionOffence?.totalDps).toBeGreaterThan(0);
    expect(offence.fullDps).toBeCloseTo(offence.hitDps + offence.minionOffence!.totalDps, 2);
    expect(allies).toMatchObject([{ gemId: skyfall, activeCount: 12, totalDps: offence.minionOffence!.totalDps }]);

    build.skills[0]!.gems.push(gem('poe2_comet'), gem('poe2_comet', 20, { instanceId: 'second-comet' }));
    const insufficientCapacity = expectInactiveSkyfall(build);
    expect(insufficientCapacity.offence.triggerInfoMessage)
      .toBe('Spellslinger cannot store enough Energy to trigger its socketed skills');
    expect(insufficientCapacity.breakdowns.find(row => row.label === 'Cast Speed')).toMatchObject({
      note: '0 /s: Spellslinger cannot store enough Energy to trigger its socketed skills',
      noteZh: '0 /s：「法术节魔」最大能量上限不足以触发插槽内技能',
      noteZhTw: '0 /s：「拋法者」最大能量上限不足以觸發插槽內技能',
      sources: [{ source: 'Insufficient Maximum Energy', type: 'OVERRIDE', value: '0.00 /s' }],
    });
  });

  it('requires a critical-hit source for a summon socketed in Cast on Critical', () => {
    const build = buildWithGems(gem(castOnCritical), gem(skyfall, 33));
    expectInactiveSkyfall(build);
    expect(detectActiveAllyCandidates(build)).toEqual([]);
    build.skills.push({ id: 'spark', label: 'Spark', enabled: true, gems: [gem('poe2_spark')] });
    const { offence, allies } = calculateBuild(build);
    expect(offence.triggerRate).toBeGreaterThan(0);
    expect(allies).toMatchObject([{ gemId: skyfall, activeCount: 12 }]);
  });

  it.each([
    ['Cast on Critical with NeverCrit', castOnCritical, 0],
    ['Cast on Elemental Ailment with physical-only Wind Blast', castOnElementalAilment, 12],
  ] as const)('excludes untriggerable octopuses from offence and defence for %s', (_name, metaGemId, setupCount) => {
    const build = buildWithWindBlastAndTriggeredSkyfall(metaGemId);
    const setup = runCalcSetup(build);
    expect(setup.allyPresence.effectiveNearbyAllies).toBe(setupCount);
    const solo = calculateBuild({ ...build, skills: build.skills.slice(0, 1) });
    if (setupCount > 0) {
      expect(runCalcDefence(build, setup).defence.lifeRegen).toBeGreaterThan(solo.defence.lifeRegen);
    }
    const out = calculateBuild(build);

    expect(out.allies).toEqual([]);
    expect(out.allyPresence).toMatchObject({
      autoDetectedAllyCount: 0, autoSources: [], effectiveNearbyAllies: 0, allyInPresence: false,
    });
    expect(out.offence.mainSkillName.en).toBe('Wind Blast');
    expect(solo.offence.hitDps).toBeGreaterThan(0);
    expect(out.offence.hitDps).toBe(solo.offence.hitDps);
    expect(out.offence.fullDps).toBe(solo.offence.fullDps);
    expect(out.defence.evasion).toBe(solo.defence.evasion);
    expect(out.defence.lifeRegen).toBe(solo.defence.lifeRegen);
    expect(solo.defence.ward).toBeGreaterThan(0);
    expect(out.defence.ward).toBe(solo.defence.ward);
    expect(out.breakdowns.find(row => row.label === 'Maximum Runic Ward')?.sources
      .filter(source => source.source === 'Life Gained as Extra Runic Ward')).toHaveLength(1);
  });

  it.each([
    [castOnCritical, { multiplierNearbyAlly: 5 }, 5],
    [castOnCritical, { conditionAllyInPresence: true }, 1],
    [castOnElementalAilment, { multiplierNearbyAlly: 5 }, 5],
    [castOnElementalAilment, { conditionAllyInPresence: true }, 1],
  ] as const)('honors manual NearbyAlly settings with an untriggerable %s payload (%j)', (metaGemId, rawInputs, count) => {
    const build = buildWithWindBlastAndTriggeredSkyfall(metaGemId);
    const solo = calculateBuild({ ...build, skills: build.skills.slice(0, 1) });
    build.config.rawInputs = rawInputs;
    const soloWithOverride = calculateBuild({ ...build, skills: build.skills.slice(0, 1) });
    const out = calculateBuild(build);

    expect(out.allies).toEqual([]);
    expect(out.allyPresence).toMatchObject({
      autoDetectedAllyCount: 0, autoSources: [], effectiveNearbyAllies: count, allyInPresence: true, isAutoDefault: false,
    });
    expect(out.offence.hitDps).toBe(soloWithOverride.offence.hitDps);
    expect(out.defence.lifeRegen).toBe(soloWithOverride.defence.lifeRegen);
    expect(out.offence.hitDps).toBeGreaterThan(solo.offence.hitDps);
    expect(out.defence.lifeRegen).toBeGreaterThan(solo.defence.lifeRegen);
  });

  it.each(['multiplierSummonedMinion', 'multiplierMinionsInPresence'])(
    'uses the explicit %s fallback when the only configured summon cannot trigger', key => {
      const build = buildWithWindBlastAndTriggeredSkyfall(castOnElementalAilment);
      build.config.rawInputs = { [key]: 3 };
      const out = calculateBuild(build);
      expect(out.allies).toEqual([]);
      expect(out.allyPresence).toMatchObject({
        autoDetectedAllyCount: 3, effectiveNearbyAllies: 3,
        autoSources: [{ en: 'Summoned Minions', zh: '召唤生物', zhTw: '召喚物' }],
      });
    },
  );

  it('keeps an imported party member in Presence when Skyfall cannot trigger', () => {
    const build = buildWithWindBlastAndTriggeredSkyfall(castOnElementalAilment);
    build.config.importedPartyMods = parseModLine('+10% to Fire Resistance', 'Synthetic party member', { game: 'poe2' });
    expect(runCalcSetup(build).allyPresence.effectiveNearbyAllies).toBe(13);
    const out = calculateBuild(build);
    expect(out.allies).toEqual([]);
    expect(out.allyPresence).toMatchObject({
      autoDetectedAllyCount: 1, effectiveNearbyAllies: 1,
      autoSources: [{ en: 'Party Member', zh: '队伍成员', zhTw: '隊伍成員' }],
    });
  });

  it('triggers item-socketed Skyfall, applies its linked supports and requires the Spellslinger grant', () => {
    const build = buildWithSpellslingerSkyfall();
    const group = build.skills[0]!;
    build.skills.push({ id: 'spark', label: 'Spark', enabled: true, gems: [gem('poe2_spark')] });
    const unsupported = calculateBuild(build).offence;
    expect(unsupported.triggerRate).toBeGreaterThan(0);
    expect(unsupported.hitDps).toBeGreaterThan(0);
    expect(unsupported.minionOffence?.activeCount).toBe(12);
    group.gems.push(gem(feedingFrenzy));
    const withFeedingFrenzy = calculateBuild(build).offence;
    expect(withFeedingFrenzy.hitDps).toBe(unsupported.hitDps);
    expect(withFeedingFrenzy.minionOffence!.totalDps / unsupported.minionOffence!.totalDps).toBeCloseTo(1.35, 3);
    group.gems.push(gem(addedChaos));
    const withChaos = calculateBuild(build).offence;
    expect(withChaos.damageByType.Chaos.average).toBeGreaterThan(0);
    expect(withChaos.minionOffence!.totalDps).toBeGreaterThan(withFeedingFrenzy.minionOffence!.totalDps);
    group.gems.push(gem(addedCold, 1));
    const { offence, allies } = calculateBuild(build);
    expect(offence.hitDps).toBeGreaterThan(unsupported.hitDps);
    expect(offence.minionOffence!.totalDps).toBeGreaterThan(unsupported.minionOffence!.totalDps);
    expect(offence.damageByType.Cold.average).toBeGreaterThan(withChaos.damageByType.Cold.average);
    expect(offence.minionOffence!.totalDps).toBeGreaterThan(withChaos.minionOffence!.totalDps);
    expect(allies).toMatchObject([{ gemId: skyfall, activeCount: 12 }]);
    expect(offence.fullDpsBreakdown?.filter(entry => entry.groupId === group.id)).toHaveLength(1);
    delete build.equipped['Weapon 1'];
    expect(detectActiveAllyCandidates(build)).toEqual([]);
    expect(calculateBuild(build).offence.mainSkillGemInstanceId).not.toBe(skyfall);
  });
});

describe('Wardbound spell damage', () => {
  it.each([[20, 326, 489], [21, 370, 556], [32, 1349, 2024]])(
    'scales base Cold damage once at level %d',
    (level, min, max) => {
      const gemInst = gem(wardbound, level);
      const minionBase = resolvePoe2MinionProfile(gemInst, undefined, level)!;
      const result = computeMinionGroupOffence({
        game: 'poe2', gemInst, minionBase, minionDb: new ModDB(), enemyDb: new ModDB(),
      });
      expect(minionBase.elementalDamage?.Cold).toEqual([min, max]);
      expect(result.levelDamageScale).toBe(1);
      expect(result.perMinion.damageByType.Cold).toMatchObject({ min, max });
      expect(result.breakdownContext!.flags & (ModFlag.Spell | ModFlag.Cast | ModFlag.Area))
        .toBe(ModFlag.Spell | ModFlag.Cast | ModFlag.Area);
      expect(result.breakdownContext!.kwFlags & (KeywordFlag.Spell | KeywordFlag.Cold))
        .toBe(KeywordFlag.Spell | KeywordFlag.Cold);
    },
  );

  it('applies Considered Casting and Controlled Destruction to the minion spell', () => {
    const build = buildWithGems(gem(wardbound, 32));
    build.level = 90;
    build.config.enemyColdResist = 0;
    const base = calculateBuild(build).offence;
    // LuaJIT PoB 2 reference for the unsupported level-32 spell against a normal enemy.
    expect(base.hitDps).toBeCloseTo(2165.466, 2);
    build.skills[0]!.gems.push(gem(consideredCasting));
    const considered = calculateBuild(build).offence;
    expect(considered.damageByType.Cold.average / base.damageByType.Cold.average).toBeCloseTo(1.35, 3);
    expect(considered.speed).toBeCloseTo(0.85, 3);
    expect(considered.hitDps / base.hitDps).toBeCloseTo(1.35 * 0.85, 3);
    build.skills[0]!.gems.push(gem(controlledDestruction));
    const controlled = calculateBuild(build).offence;
    // The 1.0 catalog uses 30% more hit damage. Combined more multipliers round to two decimals.
    expect(controlled.damageByType.Cold.average / base.damageByType.Cold.average).toBeCloseTo(1.76, 3);
    expect(controlled.critChance).toBe(0);
    expect(controlled.hitDps / considered.hitDps).toBeCloseTo(1.76 / (1.35 * 1.07), 3);
    build.config.customMods = 'Allies in your Presence have 20% increased Cast Speed';
    const withPresence = calculateBuild(build).offence;
    expect(withPresence.speed).toBeCloseTo(1.2 * 0.85, 3);
    expect(withPresence.hitDps / controlled.hitDps).toBeCloseTo(1.2, 3);
  });

  it('uses cast speed granted by an ally in Presence', () => {
    const gemInst = gem(wardbound);
    const minionBase = resolvePoe2MinionProfile(gemInst)!;
    const playerDb = new ModDB();
    playerDb.addMods(parseModLine('Allies in your Presence have 20% increased Cast Speed', 'Synthetic ally', { game: 'poe2' }));
    const input = { game: 'poe2' as const, gemInst, minionBase, playerDb, minionDb: new ModDB(), enemyDb: new ModDB() };
    expect(computeMinionGroupOffence(input).perMinion.speed).toBe(1.2);
    expect(computeMinionGroupOffence({ ...input, minionInPresence: false }).perMinion.speed).toBe(1);
  });
});

it('scales Necromantic Conduit for Lich minions only while in Presence and above Low Mana', () => {
  const build = buildWithGems(gem(skyfall, 33));
  build.classId = 'Witch';
  build.ascendancyId = 'Lich';
  build.tree.allocatedNodeIds = [26085, 2877];
  const playerDb = runCalcSetup(build).db;
  playerDb.setStat('Mana', 7400);
  expect(playerDb.sum('INC', 'UnholyMightEffect')).toBe(296);
  const gemInst = build.skills[0]!.gems[0]!;
  const minionBase = resolvePoe2MinionProfile(gemInst, undefined, 33)!;
  const input = { game: 'poe2' as const, gemInst, minionBase, playerDb, minionDb: new ModDB(), enemyDb: new ModDB() };
  const gain = (result: ReturnType<typeof computeMinionGroupOffence>) =>
    result.breakdownContext!.minionDb.sum('BASE', 'DamageGainAsChaos');
  expect(gain(computeMinionGroupOffence(input))).toBeCloseTo(118.8, 5);
  expect(gain(computeMinionGroupOffence({ ...input, minionInPresence: false }))).toBe(0);
  input.minionDb.addMod({ name: 'BuffEffectOnSelf', type: 'INC', value: 25, flags: 0, keywordFlags: 0, source: 'Synthetic buff' });
  expect(gain(computeMinionGroupOffence(input))).toBeCloseTo(148.5, 5);
  playerDb.setCondition('LowMana', true);
  expect(playerDb.flag('Poe2UnholyMight')).toBe(false);
  expect(playerDb.flag('MinionUnholyMight')).toBe(false);
  expect(gain(computeMinionGroupOffence(input))).toBe(0);
});

it('makes the equipped rune count available to player modifiers granted to minions', () => {
  const gemInst = gem(skyfall);
  const playerDb = new ModDB();
  playerDb.addMod({
    name: 'AllyDamageGainAsChaos', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Synthetic rune',
    tags: [{ type: 'Multiplier', var: 'SocketedRune' }],
  });
  const result = computeMinionGroupOffence({
    game: 'poe2', gemInst, minionBase: resolvePoe2MinionProfile(gemInst)!, playerDb,
    minionDb: new ModDB(), enemyDb: new ModDB(), equipmentAugments: { idols: 0, nonIdols: 3, runes: 2 },
  });
  expect(result.perMinion.damageByType.Chaos.average).toBeCloseTo(result.perMinion.damageByType.Cold.average * 0.2, 2);
});

const issue76Xml = process.env.WEBPOB_ISSUE76_XML;
it.skipIf(!issue76Xml)('calculates both minion armies from the full Issue 76 PoB export', () => {
  const build = xmlToBuild(readFileSync(issue76Xml!, 'utf8'));
  build.mainSkillGroupId = build.skills.find(group => group.gems.some(inst => inst.gemId === skyfall))!.id;
  const { offence, allies } = calculateBuild(build);
  expect(offence.mainSkillName.en).toBe('Skyfall');
  expect(offence.triggerRate).toBeGreaterThan(0);
  expect(offence.hitDps).toBeGreaterThan(0);
  expect(offence.minionOffence?.activeCount).toBe(12);
  expect(offence.minionOffence!.totalDps).toBeGreaterThan(0);
  for (const id of [skyfall, wardbound]) {
    expect(allies?.find(ally => ally.gemId === id)?.totalDps).toBeGreaterThan(0);
  }
});
