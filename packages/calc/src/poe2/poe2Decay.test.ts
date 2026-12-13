import { beforeEach, describe, expect, it } from 'vitest';
import type { Build, CalcDefenceOutput, SkillGroup } from '@webpob/core';
import { createSamplePoe2Build, registerGemsData } from '@webpob/data';
import { buildToPobXml, parseItemText, xmlToBuild } from '@webpob/codec';
import { computePoe2DecaySummary } from './poe2Decay.js';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { splitModDBIntoActorBuses } from '../skillActorRuntime.js';
import { aggregateFullDps } from '../fullDpsAggregator.js';
import { appendDecayBreakdowns } from '../offenceBreakdown.js';

beforeEach(() => {
  registerGemsData('poe2', { game: 'poe2', count: 6, gems: [
    { id: 'decay_ed', en: 'Essence Drain', zh: '灵魂吸取', zhTw: '靈魂吸取', cat: 'active', color: 'blue',
      tags: ['spell', 'chaos', 'projectile'], stypes: ['Spell', 'Projectile', 'Damage'], ct: 1,
      parts: [{ idx: 1, name: 'Projectile', bd: { Chaos: [10, 10] } },
        { idx: 2, name: 'Damage over Time', sdata: { decayPerSecond: 1 },
          ls: { '10': { sdata: { decayPerSecond: 2 } }, '20': { sdata: { decayPerSecond: 4 } } } }] },
    { id: 'decay_contagion', en: 'Contagion', cat: 'active', color: 'blue', tags: ['spell', 'chaos'],
      ct: 1, sdata: { decayPerSecond: 3 } },
    { id: 'poe2_triggereddecayinghexplayer', altIds: ['TriggeredDecayingHexPlayer'], en: 'Profane Decay',
      cat: 'active', color: 'blue', tags: ['spell', 'chaos', 'triggered'], ct: 1, sdata: { decayPerSecond: 5 } },
    { id: 'decay_support', en: 'Profane Ground', cat: 'support', color: 'blue', tags: [],
      additionalGrantedEffectIds: ['TriggeredDecayingHexPlayer'] },
    { id: 'decay_consumer', en: 'Decay Consumer', cat: 'active', color: 'blue', tags: ['spell', 'chaos'],
      ct: 1, sdata: { decayRemovedPerSecond: 20 } },
    { id: 'decay_scaling_support', en: 'Decay Support', cat: 'support', color: 'blue', tags: [],
      st: ['100% increased Decay inflicted', '50% more Decay inflicted'] },
  ] });
});

function group(id: string, gems: string[], level = 20): SkillGroup {
  return { id, label: id, enabled: true, mainActiveSkillIndex: 1, skillPart: 1,
    gems: gems.map((gemId, i) => ({ instanceId: `${id}-${i}`, gemId, enabled: true, level, quality: 0 })) };
}

function build(groups = [group('ed', ['decay_ed'])]): Build {
  const b = createSamplePoe2Build();
  b.tree = { ...b.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  b.items = {}; b.equipped = {}; b.skills = groups; b.mainSkillGroupId = groups[0]?.id ?? '';
  b.config = { ...b.config, customMods: '', rawInputs: {} };
  return b;
}

function evaluate(b: Build, db = new ModDB()) {
  const buses = splitModDBIntoActorBuses(db, { game: b.game });
  const summary = computePoe2DecaySummary(b, buses, {} as CalcDefenceOutput);
  return { summary, buses };
}

describe('PoE 2 Decay modifiers', () => {
  it.each([
    ['17% increased Decay inflicted', 'INC', 17],
    ['31% increased amount of Decay Inflicted', 'INC', 31],
    ['50% more Decay inflicted', 'MORE', 50],
    ['20% reduced Decay inflicted', 'INC', -20],
    ['25% less amount of Decay Inflicted', 'MORE', -25],
  ])('parses %s', (line, type, value) => {
    expect(parseModLine(line, 'Test', { game: 'poe2' })).toContainEqual(expect.objectContaining({ name: 'DecayInflicted', type, value }));
  });
});

describe('build-wide Decay accounting', () => {
  it('reads an unselected stat set and its effective level, and deduplicates by strongest skill', () => {
    const b = build([group('low', ['decay_ed'], 10), group('high', ['decay_ed'])]);
    const { summary, buses } = evaluate(b);
    expect(summary.inflictedTotal).toBe(4);
    expect(summary.inflictedBySkill).toHaveLength(1);
    expect(summary.perSkillInflicted.decay_ed).toBe(4);
    expect(summary.uptimeRatio).toBe(100);
    expect(buses.enemyDb.getEvalContext().conditions.Decayed).toBe(true);
    expect(buses.playerDb.flag('DecayInteraction')).toBe(true);
  });

  it('adds distinct skills including support-granted Profane Decay', () => {
    const { summary } = evaluate(build([group('ed', ['decay_ed', 'decay_support']), group('contagion', ['decay_contagion'])]));
    expect(summary.inflictedTotal).toBe(12);
    expect(summary.inflictedBySkill.map(skill => skill.name.en)).toEqual(['Essence Drain', 'Profane Decay', 'Contagion']);
  });

  it.each(['DecayInflicted', 'DecayMagnitude', 'Damage'])('scales Decay only by Decay modifiers (%s)', name => {
    const db = new ModDB();
    for (const [type, value] of [['INC', 100], ['MORE', 50]] as const) db.addMod({ name, type, value,
      source: 'Test', flags: 0, keywordFlags: 0 });
    expect(evaluate(build(), db).summary.inflictedTotal).toBe(name === 'Damage' ? 4 : 12);
  });

  it('uses the linked skill modifier database', () => {
    expect(evaluate(build([group('ed', ['decay_ed', 'decay_scaling_support'])])).summary.inflictedTotal).toBe(12);
  });

  it('filters disabled groups and inactive weapon sets and equipment slots', () => {
    const groups = [group('ed', ['decay_ed']), { ...group('disabled', ['decay_contagion']), enabled: false },
      { ...group('otherSet', ['decay_contagion']), weaponSets: [2] as const },
      { ...group('otherSlot', ['decay_contagion']), slot: 'Weapon 1 Swap' as const }];
    const b = build(groups.map(g => ({ ...g, weaponSets: g.weaponSets ? [...g.weaponSets] : undefined })));
    b.activeWeaponSet = 1;
    expect(evaluate(b).summary.inflictedTotal).toBe(4);
  });

  it.each([[[], 0, false], [['decay_consumer'], 0, true], [['decay_ed', 'decay_consumer'], 20, true],
    [['decay_ed'], 100, true]] as const)('computes uptime for %j', (gems, uptime, interaction) => {
    const { summary, buses } = evaluate(build([group('main', [...gems])]));
    expect(summary.uptimeRatio).toBe(uptime);
    expect(summary.hasInteraction).toBe(interaction);
    expect(Boolean(buses.enemyDb.getEvalContext().conditions.Decayed)).toBe(uptime > 0);
  });

  it('adds config Decay and honors always-Decayed including an explicit false over legacy true', () => {
    const b = build([group('consumer', ['decay_consumer'])]);
    b.config.decayInflictedPerSecond = 10;
    let result = evaluate(b, runCalcSetup(b).db).summary;
    expect(result.extraInflicted).toBe(10); expect(result.uptimeRatio).toBe(50);
    b.config.decayInflictedPerSecond = 40;
    expect(evaluate(b, runCalcSetup(b).db).summary.uptimeRatio).toBe(100);
    b.config.decayInflictedPerSecond = 0; b.config.conditionEnemyAlwaysDecayed = true;
    result = evaluate(b, runCalcSetup(b).db).summary;
    expect(result.alwaysDecayed).toBe(true); expect(result.uptimeRatio).toBe(100);
    b.config.conditionEnemyAlwaysDecayed = false; b.config.rawInputs = { conditionEnemyHasDecay: true };
    expect(evaluate(b, runCalcSetup(b).db).summary.uptimeRatio).toBe(0);
    b.config.conditionEnemyAlwaysDecayed = undefined;
    expect(evaluate(b, runCalcSetup(b).db).summary.uptimeRatio).toBe(100);
    b.config.rawInputs = { decayInflictedPerSecond: 5 };
    b.config.decayInflictedPerSecond = undefined;
    expect(evaluate(b, runCalcSetup(b).db).summary.uptimeRatio).toBe(25);
  });

  it('leaves PoE 1 untouched', () => {
    const b = build(); b.game = 'poe1';
    expect(evaluate(b).summary.hasInteraction).toBe(false);
  });

  it('lists build-wide sources, config contribution and uptime formula in breakdowns', () => {
    const b = build([group('main', ['decay_ed', 'decay_consumer'])]);
    b.config.decayInflictedPerSecond = 6;
    const summary = evaluate(b, runCalcSetup(b).db).summary;
    const offence = calculateBuild(build([])).offence;
    offence.decayInflicted = 4;
    appendDecayBreakdowns(offence, summary);
    expect(offence.offenceBreakdowns?.find(row => row.label === 'Total Decay Inflicted')?.sources)
      .toContainEqual(expect.objectContaining({ source: 'Config', value: 6 }));
    expect(offence.offenceBreakdowns?.find(row => row.label === 'Decay Uptime'))
      .toEqual(expect.objectContaining({ total: 50, unit: '%', labelZhTw: '腐朽覆蓋率' }));
    expect(offence.offenceBreakdowns?.find(row => row.label === 'Total Decay Removed')?.sources[0]?.value).toBe(20);
  });

  it.each([1, 2])('counts support-granted skills without supportContext once in Full DPS (selected %i)', selected => {
    const b = build([group('main', ['decay_ed', 'decay_support'])]);
    b.skills[0]!.includeInFullDps = true; b.skills[0]!.mainActiveSkillIndex = selected;
    const empty = calculateBuild(build([]));
    const offence = aggregateFullDps((_build, _buses, _defence, g, ...args) => {
      expect(args.at(-1)).toEqual(expect.objectContaining({ inflictedTotal: 9 }));
      return { offence: { ...empty.offence, mainSkillName: { en: `Skill ${g?.mainActiveSkillIndex}`, zh: '技能' },
        skillType: 'Spell', hitDps: 10, poisonDps: 0, igniteDps: 0, bleedDps: 0 }, activeCount: 1 };
    }, b, new ModDB(), empty.defence);
    expect(offence.fullDps).toBe(20); expect(offence.fullDpsBreakdown).toHaveLength(2);
  });
});

describe('Decay XML config compatibility', () => {
  it.each([true, false])('round-trips canonical values (%s) without duplicate inputs', always => {
    const b = build(); b.config.decayInflictedPerSecond = 12.5; b.config.conditionEnemyAlwaysDecayed = always;
    b.config.rawInputs = { decayInflictedPerSecond: 999, conditionEnemyAlwaysDecayed: !always, conditionEnemyHasDecay: true };
    const xml = buildToPobXml(b);
    expect(xml.match(/name="decayInflictedPerSecond"/g)).toHaveLength(1);
    expect(xml.match(/name="conditionEnemyAlwaysDecayed"/g)).toHaveLength(1);
    expect(xml).not.toContain('name="conditionEnemyHasDecay"');
    const restored = xmlToBuild(xml);
    expect(restored.config.decayInflictedPerSecond).toBe(12.5);
    expect(restored.config.conditionEnemyAlwaysDecayed).toBe(always);
  });
  it('imports legacy Decay but lets canonical false override it regardless of input order', () => {
    const legacy = '<Input name="conditionEnemyHasDecay" boolean="true" />';
    const canonical = '<Input name="conditionEnemyAlwaysDecayed" boolean="false" />';
    for (const inputs of [legacy, legacy + canonical, canonical + legacy]) {
      const b = xmlToBuild(`<PathOfBuilding2><Build className="Witch" /><Config><ConfigSet id="1">${inputs}</ConfigSet></Config></PathOfBuilding2>`);
      expect(b.config.conditionEnemyAlwaysDecayed).toBe(inputs === legacy);
    }
  });
});

describe('PoE 2 Charm Limit source attribution', () => {
  it.each([false, true])('counts a normal belt once with source attribution (implicit=%s)', implicit => {
    const b = build([]);
    const belt = parseItemText(`Rarity: NORMAL\nRawhide Belt\n--------\nCharm Slots: 1\n--------\n${implicit ? 'Implicits: 1\nHas 1 Charm Slot\n' : ''}`, 'Belt')!;
    b.items[belt.id] = belt; b.equipped.Belt = belt.id;
    const row = calculateBuild(b).breakdowns.find(entry => entry.label === 'Charm Limit');
    expect(row).toEqual(expect.objectContaining({ total: 1, category: 'defence', labelZhTw: '護符欄位上限' }));
    expect(row?.sources).toContainEqual(expect.objectContaining({ source: expect.stringContaining('Item (Belt): Rawhide Belt'), value: 1 }));
    expect(row?.sources.filter(source => source.type === 'BASE')).toHaveLength(1);
  });
});
