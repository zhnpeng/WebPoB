import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSamplePoe2Build, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { type Build, type GemInstance } from '@webpob/core';
import { calculateBuild } from '../engine.js';
import { parseModLine } from '../modParser.js';
import { ModDB } from '../modDb.js';
import { applyMountainsTeachings, hollowFocusTriggerRate, hollowResonanceTriggerRate } from './martialArtistRuntime.js';

function gem(id: string, extra: Partial<GemInstance> = {}): GemInstance {
  return { instanceId: id, gemId: id, level: 20, quality: 0, enabled: true, ...extra };
}

type SkillGroup = Build["skills"][number];

function group(id: string, gems: GemInstance[]): SkillGroup {
  return { id, label: id, enabled: true, includeInFullDps: true, gems };
}

function buildWith(...groups: SkillGroup[]): Build {
  const build = createSamplePoe2Build();
  build.tree = { ...build.tree, allocatedNodeIds: [], socketedJewels: {} };
  build.items = { weapon: {
    id: 'weapon', name: 'Synthetic staff', baseName: 'Quarterstaff', rarity: 'RARE',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Quarterstaff', twoHanded: true, physicalMin: 100, physicalMax: 100,
      attacksPerSecond: 1, critChance: 0 },
  } };
  build.equipped = { 'Weapon 1': 'weapon' };
  build.skills = groups;
  build.mainSkillGroupId = groups[0]?.id ?? '';
  build.config = { ...build.config, enemyLevel: 1, usePowerCharges: false, powerCharges: 0, customMods: 'Hits can\'t be Evaded' };
  return build;
}

function whirling(extra: Partial<GemInstance> = {}): Build {
  return buildWith(group('attack', [gem('poe2_whirlingassault', extra)]));
}

const mountainLine = "100% Surpassing chance per enemy Power to gain Mountain's Teachings on Immobilising an enemy, up to a maximum of 30";

beforeAll(() => {
  const data = JSON.parse(fs.readFileSync(path.resolve('apps/web/public/data/poe2-gems.json'), 'utf8')) as CompactGemsPayload;
  data.gems.push({ id: 'poe2_testpayloadspeed', en: 'Synthetic Payload Speed', zh: '测试载荷速度',
    cat: 'support', color: 'green', tags: ['support'], reqTypes: ['Attack'], excTypes: ['Channel'],
    cmods: [{ n: 'Speed', t: 'MORE', v: -50, f: 1 }] });
  data.gems.push({ id: 'poe2_testchannelspeed', en: 'Synthetic Channel Speed', zh: '测试引导速度',
    cat: 'support', color: 'green', tags: ['support'], reqTypes: ['Channel'],
    cmods: [{ n: 'Speed', t: 'MORE', v: 50, f: 1 }] });
  registerGemsData('poe2', data);
});

describe('Martial Artist opt-in mechanics (0.5.5.10)', () => {
  it('preserves all default outputs with false toggles and one strike', () => {
    const build = whirling();
    const baseline = calculateBuild(build);
    build.config.haveMountainsTeachings = false;
    build.config.hollowFormChannelDps = false;
    build.config.hollowBellsTriggerDps = false;
    build.skills[0]!.gems[0]!.stageCount = 1;
    expect(calculateBuild(build)).toEqual(baseline);
  });

  it('recognizes only the unconditional ascendancy line, never the glove proc alone', () => {
    expect(parseModLine(mountainLine, 'Tree', { game: 'poe2' })).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'HasWayOfTheMountain', type: 'FLAG', value: true }),
    ]));
    expect(parseModLine("30% Surpassing chance per enemy Power to gain Mountain's Teachings on Immobilising an enemy if you have the Way of the Mountain Ascendancy Passive Skill", 'Gloves', { game: 'poe2' })
      .some(mod => mod.name === 'HasWayOfTheMountain')).toBe(false);
  });

  it('applies binary 15% more attack damage only with allocation and the buff', () => {
    const build = whirling();
    const baseline = calculateBuild(build).offence;
    build.config.haveMountainsTeachings = true;
    expect(calculateBuild(build).offence).toEqual(baseline);
    build.config.customMods += `\n${mountainLine}`;
    const buffed = calculateBuild(build).offence;
    expect(buffed.averageHit).toBeCloseTo(baseline.averageHit * 1.15, 2);
    build.config.haveMountainsTeachings = false;
    expect(calculateBuild(build).offence).toEqual(baseline);
  });

  it('emits exactly 50% more stun threshold and a small-hit semantic flag', () => {
    const build = whirling();
    const db = new ModDB();
    db.addMods(parseModLine(mountainLine, 'Tree', { game: 'poe2' }));
    applyMountainsTeachings(build, db);
    expect(db.more('StunThreshold')).toBe(1);
    build.config.rawInputs = { haveMountainsTeachings: true };
    applyMountainsTeachings(build, db);
    expect(db.more('StunThreshold')).toBe(1.5);
    expect(db.flag('MountainsTeachingsSmallHitDR')).toBe(true);
  });

  it('scales Whirling Assault hit, average-display total, and Full DPS fivefold', () => {
    const one = calculateBuild(whirling({ stageCount: 1 })).offence;
    const five = calculateBuild(whirling({ stageCount: 5 })).offence;
    expect(one.hitDps).toBeGreaterThan(0);
    expect(five.hitDps).toBeCloseTo(one.hitDps * 5, 1);
    expect(five.totalDps).toBeCloseTo(one.totalDps * 5, 1);
    expect(five.fullDps).toBeCloseTo(one.fullDps! * 5, 1);
    expect(five.averageHit).toBe(one.averageHit);
    expect(five.speed).toBe(one.speed);
  });

  it('supports group strike counts as well as gem strike counts', () => {
    const build = whirling();
    build.skills[0]!.stageCount = 5;
    expect(calculateBuild(build).offence).toEqual(calculateBuild(whirling({ stageCount: 5 })).offence);
  });

  it('uses parallel channel illusions, three with charges, and multiplies meta count', () => {
    const build = buildWith(group('channel', [gem('poe2_hollowform'), gem('poe2_whirlingassault', { stageCount: 5 })]));
    const legacy = calculateBuild(build).offence;
    build.config.hollowFormChannelDps = true;
    const one = calculateBuild(build).offence;
    expect(one.speed).toBe(0.7);
    expect(one.averageHit).toBe(legacy.averageHit);
    expect(one.hitDps).toBeCloseTo(one.averageHit * 5 * 0.7, 1);
    expect(one.totalDps).toBe(one.hitDps);
    expect(one.fullDps).toBe(one.hitDps);
    build.config.usePowerCharges = true;
    build.config.powerCharges = 3;
    const three = calculateBuild(build).offence;
    expect(three.speed).toBe(2.1);
    expect(three.hitDps).toBeCloseTo(one.hitDps * 3, 1);
    build.skills[0]!.gems[0]!.count = 2;
    expect(calculateBuild(build).offence.hitDps).toBeCloseTo(three.hitDps * 2, 1);
  });

  it('scales channel speed by global melee speed and action speed', () => {
    const build = buildWith(group('channel', [gem('poe2_hollowform'), gem('poe2_whirlingassault')]));
    build.config.hollowFormChannelDps = true;
    build.config.customMods += '\n100% increased Attack Speed\n20% increased Action Speed';
    expect(calculateBuild(build).offence.speed).toBe(1.68);
  });

  it('uses supports compatible with the channel and ignores payload-only speed penalties', () => {
    const build = buildWith(group('channel', [gem('poe2_hollowform'), gem('poe2_whirlingassault')]));
    build.config.hollowFormChannelDps = true;
    const baseline = calculateBuild(build).offence;
    build.skills[0]!.gems.push(gem('poe2_testpayloadspeed'));
    expect(calculateBuild(build).offence).toEqual(baseline);
    build.skills[0]!.gems.push(gem('poe2_testchannelspeed'));
    expect(calculateBuild(build).offence.speed).toBe(1.05);
  });

  it('uses the level 20 2.05-second bell interval, CDR and primary hit caps', () => {
    expect(hollowFocusTriggerRate(20, 0, 100)).toBeCloseTo(1 / 2.05, 12);
    expect(hollowFocusTriggerRate(20, 100, 100)).toBeCloseTo(2 / 2.05, 12);
    expect(hollowFocusTriggerRate(40, 0, 100)).toBe(1 / 1.6);
    expect(hollowFocusTriggerRate(20, 0, 0.1)).toBe(0.1);
    const build = buildWith(group('focus', [gem('poe2_hollowfocus')]));
    build.config.hollowBellsTriggerDps = true;
    const result = calculateBuild(build).offence;
    expect(result.speed).toBe(0.49);
    expect(result.hitDps).toBeGreaterThan(0);
    expect(result.hitDps).toBeCloseTo(result.averageHit / 2.05, 1);
    expect(result.totalDps).toBe(result.hitDps);
    expect(result.fullDps).toBe(result.hitDps);
  });

  it('uses a 0.5-second resonance cooldown rather than stored-use burst rate', () => {
    expect(hollowResonanceTriggerRate(0, 100)).toBe(2);
    expect(hollowResonanceTriggerRate(100, 100)).toBe(4);
    const build = buildWith(group('resonance', [gem('poe2_hollowresonance')]));
    build.config.hollowBellsTriggerDps = true;
    const result = calculateBuild(build).offence;
    expect(result.speed).toBe(2);
    expect(result.hitDps).toBeCloseTo(result.averageHit * 2, 1);
    expect(result.totalDps).toBe(result.hitDps);
    build.config.customMods += '\n100% increased Cooldown Recovery Rate';
    const faster = calculateBuild(build).offence;
    expect(faster.speed).toBe(4);
    expect(faster.fullDps).toBeCloseTo(result.fullDps! * 2, 1);
  });

  it('forces Focus Shockwave damage and applies CDR to the sustained spawn rate', () => {
    const build = buildWith(group('focus', [gem('poe2_hollowfocus', { statSetIndex: 1 })]));
    build.config.hollowBellsTriggerDps = true;
    const first = calculateBuild(build).offence;
    build.skills[0]!.gems[0]!.statSetIndex = 2;
    expect(calculateBuild(build).offence).toEqual(first);
    build.config.customMods += '\n100% increased Cooldown Recovery Rate';
    const faster = calculateBuild(build).offence;
    expect(faster.speed).toBe(0.98);
    expect(faster.hitDps).toBeCloseTo(first.hitDps * 2, 1);
    expect(faster.averageHit).toBe(first.averageHit);
  });

  it('feeds channel illusions and Whirling strikes into sustained bell triggers', () => {
    const build = buildWith(
      group('channel', [gem('poe2_hollowform'), gem('poe2_whirlingassault')]),
      group('focus', [gem('poe2_hollowfocus')]),
    );
    build.config.hollowBellsTriggerDps = true;
    build.config.hollowFormChannelDps = true;
    build.config.customMods += '\n1000% increased Cooldown Recovery Rate';
    const one = calculateBuild(build).offence;
    const bellDps = one.fullDpsBreakdown!.find(row => row.groupId === 'focus')!.dps;
    build.skills[0]!.gems[1]!.stageCount = 5;
    const five = calculateBuild(build).offence;
    expect(five.fullDpsBreakdown!.find(row => row.groupId === 'focus')!.dps).toBeCloseTo(bellDps * 5, 1);
    build.config.usePowerCharges = true;
    build.config.powerCharges = 3;
    const three = calculateBuild(build).offence;
    const shockwave = buildWith(group('focus', [gem('poe2_hollowfocus')]));
    shockwave.config.hollowBellsTriggerDps = true;
    const singleBell = calculateBuild(shockwave).offence.averageHit;
    expect(three.fullDpsBreakdown!.find(row => row.groupId === 'focus')!.dps).toBeCloseTo(singleBell * 11 / 2.05, 1);
  });

  it('feeds five times the primary hit rate into bells below the spawn cap', () => {
    const build = whirling();
    build.items.weapon!.weaponStats!.attacksPerSecond = 0.05;
    build.skills.push(group('focus', [gem('poe2_hollowfocus')]));
    build.mainSkillGroupId = 'focus';
    build.config.hollowBellsTriggerDps = true;
    const one = calculateBuild(build).offence;
    build.skills[0]!.gems[0]!.stageCount = 5;
    const five = calculateBuild(build).offence;
    expect(five.hitDps).toBeCloseTo(one.hitDps * 5, 1);
  });

  it('counts guaranteed bell critical hits for resonance on a zero-crit weapon', () => {
    const build = whirling();
    build.skills.push(group('focus', [gem('poe2_hollowfocus')]), group('resonance', [gem('poe2_hollowresonance')]));
    build.mainSkillGroupId = 'resonance';
    build.config.hollowBellsTriggerDps = true;
    const result = calculateBuild(build).offence;
    expect(result.critChance).toBe(0);
    // Whirling Assault carries 1.5s additional base attack time with 100% base speed multiplier in PoE 2 1.0 (#2812),
    // giving 1 / (1 / 1.0 + 1.5) = 0.40 attacks/s into the bell trigger loop.
    expect(result.speed).toBe(0.4);
    build.skills[1]!.enabled = false;
    expect(calculateBuild(build).offence.speed).toBe(2);
  });

  it('parses the Stonefist glove attribute bypass and keeps high-requirement gloves active', () => {
    const mods = parseModLine('Ignore Attribute Requirements to equip Gloves', 'Tree', { game: 'poe2' });
    expect(mods).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'IgnoreGlovesAttributeRequirements', value: true })]));
    const build = whirling();
    build.config.customMods += '\nIgnore Attribute Requirements to equip Gloves';
    build.items.gloves = { id: 'gloves', name: 'Synthetic gloves', baseName: 'Gloves', rarity: 'RARE',
      slotType: 'Gloves', quality: 0, implicits: [], explicits: ['+100 to maximum Life'],
      rawText: "Requires: Level 1, 999 Str, 999 Dex, 999 Int" };
    const baseLife = calculateBuild(build).defence.life;
    build.equipped.Gloves = 'gloves';
    const equipped = calculateBuild(build);
    expect(equipped.defence.life).toBeGreaterThan(baseLife);
    build.items.gloves!.rawText = "Requires: Level 1";
    expect(calculateBuild(build)).toEqual(equipped);
    const db = new ModDB();
    db.addMods(mods);
    expect(db.flag('IgnoreGlovesAttributeRequirements')).toBe(true);
  });
});
