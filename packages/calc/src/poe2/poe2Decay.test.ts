import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Build, CalcDefenceOutput, SkillGroup } from '@webpob/core';
import { createSamplePoe2Build, registerGemsData, type CompactGemsPayload } from '@webpob/data';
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
    { id: 'poe2_syntheticprofanedecay', altIds: ['SyntheticProfaneDecayPlayer'], en: 'Profane Decay',
      cat: 'active', color: 'blue', tags: ['spell', 'chaos', 'triggered'], ct: 1, sdata: { decayPerSecond: 5 } },
    { id: 'decay_support', en: 'Profane Ground', cat: 'support', color: 'blue', tags: [],
      additionalGrantedEffectIds: ['SyntheticProfaneDecayPlayer'] },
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

describe('real PoE 2 1.0 gem catalog Decay end-to-end', () => {
  const realGems = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'apps/web/public/data/poe2-gems.json'), 'utf8'),
  ) as CompactGemsPayload;

  beforeEach(() => {
    registerGemsData('poe2', realGems);
  });

  function realBuild(groups: SkillGroup[], mainId = groups[0]?.id ?? ''): Build {
    const b = build(groups);
    b.mainSkillGroupId = mainId;
    return b;
  }

  it('counts Essence Drain Decay even on Projectile part, dedupes duplicates, and stacks Contagion + Decaying Hex', () => {
    const edProj = realBuild([{ ...group('ed', ['poe2_essencedrain']), skillPart: 1 }]);
    const edOut = calculateBuild(edProj).offence;
    expect(edOut.decayInflictedTotal).toBeCloseTo(13644 / 60, 2);
    expect(edOut.decayUptimeRatio).toBe(100);

    const dupEd = realBuild([group('ed1', ['poe2_essencedrain']), group('ed2', ['poe2_essencedrain'])], 'ed1');
    expect(calculateBuild(dupEd).offence.decayInflictedTotal).toBeCloseTo(13644 / 60, 2);

    const stacked = realBuild([
      group('ed', ['poe2_essencedrain']),
      group('contagion', ['poe2_contagion']),
      group('curse', ['poe2_despair', 'poe2_decayinghexsupport']),
    ], 'ed');
    expect(calculateBuild(stacked).offence.decayInflictedTotal).toBeCloseTo((13644 + 2817 + 11896) / 60, 1);
  });

  it('applies Decay support (2x Decay inflicted, 0.75x Chaos DoT) and ignores generic Damage mods for Decay rate', () => {
    const baseEd = realBuild([{ ...group('ed', ['poe2_essencedrain']), skillPart: 2 }]);
    const baseOut = calculateBuild(baseEd).offence;

    const withDmg = realBuild([{ ...group('ed', ['poe2_essencedrain']), skillPart: 2 }]);
    withDmg.config.customMods = '100% increased Damage\n50% more Damage';
    const dmgOut = calculateBuild(withDmg).offence;
    expect(dmgOut.decayInflictedTotal).toBeCloseTo(baseOut.decayInflictedTotal!, 2);

    const withDecaySup = realBuild([{ ...group('ed', ['poe2_essencedrain', 'poe2_decaysupport']), skillPart: 2 }]);
    const supOut = calculateBuild(withDecaySup).offence;
    expect(supOut.decayInflictedTotal).toBeCloseTo(baseOut.decayInflictedTotal! * 2, 1);
    expect(supOut.totalDps).toBeCloseTo(baseOut.totalDps * 0.75, 1);
  });

  it('scales Soul Extraction and Soulrend DoT bonus smoothly across 0%, partial, config-boosted, and 100% Decay uptime', () => {
    const seOnly = realBuild([group('se', ['poe2_soulextraction'])]);
    const seZero = calculateBuild(seOnly).offence;
    expect(seZero.decayUptimeRatio).toBe(0);

    const seWithEd = realBuild([group('se', ['poe2_soulextraction']), group('ed', ['poe2_essencedrain'])], 'se');
    const sePartial = calculateBuild(seWithEd).offence;
    const expectedSeUptime = (13644 / 60) / (160087 / 60);
    expect(sePartial.decayUptimeRatio).toBeCloseTo(expectedSeUptime * 100, 1);
    expect(sePartial.totalDps).toBeGreaterThan(seZero.totalDps);

    const seAlways = realBuild([group('se', ['poe2_soulextraction'])]);
    seAlways.config.conditionEnemyAlwaysDecayed = true;
    const seFull = calculateBuild(seAlways).offence;
    expect(seFull.decayUptimeRatio).toBe(100);
    expect(seFull.totalDps).toBeGreaterThan(sePartial.totalDps);

    const srOnly = realBuild([{ ...group('sr', ['poe2_soulrend']), skillPart: 2 }]);
    const srZero = calculateBuild(srOnly).offence;
    const srWithEd = realBuild([{ ...group('sr', ['poe2_soulrend']), skillPart: 2 }, group('ed', ['poe2_essencedrain'])], 'sr');
    const srPartial = calculateBuild(srWithEd).offence;
    expect(srPartial.decayUptimeRatio).toBeCloseTo(((13644 / 60) / (106725 / 60)) * 100, 1);
    expect(srPartial.totalDps).toBeGreaterThan(srZero.totalDps);
  });

  it('merges effective-level Decay overrides instead of taking max against level-20 defaults', () => {
    const edLv1 = calculateBuild(realBuild([group('ed', ['poe2_essencedrain'], 1)])).offence;
    const edLv10 = calculateBuild(realBuild([group('ed', ['poe2_essencedrain'], 10)])).offence;
    const edLv20 = calculateBuild(realBuild([group('ed', ['poe2_essencedrain'], 20)])).offence;
    expect(edLv1.decayInflictedTotal).toBeCloseTo(233 / 60, 2);
    expect(edLv10.decayInflictedTotal).toBeGreaterThan(edLv1.decayInflictedTotal!);
    expect(edLv10.decayInflictedTotal).toBeLessThan(edLv20.decayInflictedTotal!);
    expect(edLv20.decayInflictedTotal).toBeCloseTo(13644 / 60, 2);

    const mixedLv1SeLv20Ed = calculateBuild(realBuild([
      group('se', ['poe2_soulextraction'], 1),
      group('ed', ['poe2_essencedrain'], 20),
    ], 'se')).offence;
    expect(mixedLv1SeLv20Ed.decayRemovedTotal).toBeCloseTo(1554 / 60, 2);
    expect(mixedLv1SeLv20Ed.decayUptimeRatio).toBe(100);

    const mixedLv20SeLv1Ed = calculateBuild(realBuild([
      group('se', ['poe2_soulextraction'], 20),
      group('ed', ['poe2_essencedrain'], 1),
    ], 'se')).offence;
    expect(mixedLv20SeLv1Ed.decayInflictedTotal).toBeCloseTo(233 / 60, 2);
    expect(mixedLv20SeLv1Ed.decayRemovedTotal).toBeCloseTo(160087 / 60, 2);
    expect(mixedLv20SeLv1Ed.decayUptimeRatio).toBeCloseTo(((233 / 60) / (160087 / 60)) * 100, 2);
  });

  it('requires a compatible enabled source skill before counting support-granted Decay (Decaying Hex)', () => {
    const seBase = calculateBuild(realBuild([group('se', ['poe2_soulextraction'])])).offence;

    const standaloneHex = calculateBuild(realBuild([
      group('se', ['poe2_soulextraction']),
      group('hex', ['poe2_decayinghexsupport']),
    ], 'se')).offence;
    expect(standaloneHex.decayInflictedTotal).toBe(0);
    expect(standaloneHex.decayUptimeRatio).toBe(0);
    expect(standaloneHex.totalDps).toBe(seBase.totalDps);

    const fireballHex = calculateBuild(realBuild([
      group('se', ['poe2_soulextraction']),
      group('fb', ['poe2_fireball', 'poe2_decayinghexsupport']),
    ], 'se')).offence;
    expect(fireballHex.decayInflictedTotal).toBe(0);
    expect(fireballHex.decayUptimeRatio).toBe(0);
    expect(fireballHex.totalDps).toBe(seBase.totalDps);

    const disabledDespair = group('curse', ['poe2_despair', 'poe2_decayinghexsupport']);
    disabledDespair.gems[0]!.enabled = false;
    const disabledSource = calculateBuild(realBuild([
      group('se', ['poe2_soulextraction']),
      disabledDespair,
    ], 'se')).offence;
    expect(disabledSource.decayInflictedTotal).toBe(0);
    expect(disabledSource.decayUptimeRatio).toBe(0);

    const validDespair = calculateBuild(realBuild([
      group('se', ['poe2_soulextraction']),
      group('curse', ['poe2_despair', 'poe2_decayinghexsupport']),
    ], 'se')).offence;
    expect(validDespair.decayInflictedTotal).toBeCloseTo(11896 / 60, 1);
    expect(validDespair.decayUptimeRatio).toBeGreaterThan(0);
    expect(validDespair.totalDps).toBeGreaterThan(seBase.totalDps);

    const alwaysBuild = realBuild([group('curse', ['poe2_despair', 'poe2_decayinghexsupport'])]);
    alwaysBuild.config.conditionEnemyAlwaysDecayed = true;
    const breakdowns = calculateBuild(alwaysBuild).breakdowns;
    expect(breakdowns.find(r => r.label === 'Total Decay Inflicted')?.sources)
      .toContainEqual(expect.objectContaining({ source: 'Skill: Profane Decay' }));
    expect(breakdowns.find(r => r.label === 'Decay Uptime')?.sources[0]?.source)
      .toBe('Enemy always has Decay');
  });
});
