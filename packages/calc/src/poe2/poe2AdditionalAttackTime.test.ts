import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item, StatBreakdownRow } from '@webpob/core';
import { createEmptyBuild, getGemById, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { calculateBuild } from '../engine.js';

const shipped = JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8')) as CompactGemsPayload;
beforeAll(() => registerGemsData('poe2', shipped));
const round2 = (n: number) => Math.round(n * 100) / 100;

function attack(gemId: string, mainAps: number, offAps?: number, increased = 0): Build {
  const build = createEmptyBuild('poe2');
  build.level = 90;
  build.tree.allocatedNodeIds = [];
  const sword = /bloodiedblade|sandscour/.test(gemId);
  const spear = gemId === 'poe2_bloodhunt';
  const weapon = (id: string, slotType: Item['slotType'], aps: number, damage: number): Item => ({
    id, name: 'Synthetic weapon', baseName: sword ? 'Scimitar' : spear ? 'Spear' : 'Mace',
    slotType, rarity: 'RARE', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: sword ? 'Sword' : spear ? 'Spear' : 'Mace', twoHanded: false,
      physicalMin: damage, physicalMax: damage, attacksPerSecond: aps, critChance: 0 },
  });
  build.items = { main: weapon('main', 'Weapon 1', mainAps, 100) };
  build.equipped = { 'Weapon 1': 'main' };
  if (offAps !== undefined) {
    build.items.off = weapon('off', 'Weapon 2', offAps, 200);
    build.equipped['Weapon 2'] = 'off';
  }
  build.skills = [{ id: 'main', label: 'Regression', enabled: true, gems: [
    // PoB2 #2973: Rolling Slam statSet[1] is a no-damage wrapper; First Slam (part 2) deals the melee hit.
    { instanceId: 'active', gemId, enabled: true, level: 20, quality: 0, skillPart: gemId === 'poe2_rollingslam' ? 2 : 1 },
  ] }];
  build.mainSkillGroupId = 'main';
  build.config.enemyArmour = 0;
  build.config.enemyEvasion = 0;
  build.config.enemyIsBoss = 'None';
  build.config.customMods = increased ? `${increased}% increased Attack Speed` : '';
  return build;
}

// Upstream CalcOffence.lua:3044-3052,3152,3348: per-hand base time, speed scaling,
// then TotalAttackTime; both alternating and simultaneous hits combine harmonically.
function upstreamRate(aps: number[], additional: number, asm = 1, inc = 0, more = 1, flat = 0, total = 0) {
  const mult = round2((1 + inc / 100) * more);
  const times = aps.map(rate => ((1 / rate + additional) / asm + flat) / mult + total);
  return times.length / times.reduce((sum, time) => sum + time, 0);
}
function speedRow(result: ReturnType<typeof calculateBuild>): StatBreakdownRow {
  return result.breakdowns.find(row => row.label === 'Attack Speed')!;
}
function expectCadence(build: Build, expected: number) {
  const result = calculateBuild(build);
  expect(result.offence.speed).toBe(round2(expected));
  const row = speedRow(result);
  expect(row).toBeDefined();
  expect(row.total).toBe(result.offence.speed);
  // Breakdown base is displayed to two decimals; retain that rounding tolerance.
  expect(row.base * (1 + row.incPct / 100) * row.moreMultiplier).toBeCloseTo(expected, 1);
  return result;
}

describe('PoE 2 additional base attack time (#2812)', () => {
  it.each([0, 50])('scales Blood Hunt Dash total base time with %s%% increased speed', increased => {
    const result = expectCadence(attack('poe2_bloodhunt', 2, undefined, increased), (1 + increased / 100) / 0.65);
    expect(result.offence.speed).toBe(increased ? 2.31 : 1.54);
    expect(speedRow(result).sources).toContainEqual({ source: 'Added Base Time', type: 'BASE', value: '+0.15s' });
    expect(speedRow(result).sources.some(source => source.source === 'Added Base Time' && source.type === 'MORE')).toBe(false);
  });

  it.each([
    ['poe2_bloodiedblade', 0.5, 0.9], ['poe2_sandscour', 0.25, 1],
  ] as const)('matches upstream Scimitar timing for %s including +50%% speed', (id, additional, asm) => {
    for (const increased of [0, 50]) {
      const result = expectCadence(attack(id, 1.55, undefined, increased), upstreamRate([1.55], additional, asm, increased));
      expect(speedRow(result).note).toContain(`+${additional}s`);
      expect(speedRow(result).note).toContain(`/ ${asm}`);
    }
  });

  it.each([
    ['poe2_sunder', 0.7, 1], ['poe2_rollingslam', 1, 1],
  ] as const)('matches per-hand timing and DPS for %s with unequal weapons', (id, additional, asm) => {
    for (const increased of [0, 50]) {
      const main = expectCadence(attack(id, 1.2, undefined, increased), upstreamRate([1.2], additional, asm, increased));
      const off = expectCadence(attack(id, 1.6, undefined, increased), upstreamRate([1.6], additional, asm, increased));
      const rate = upstreamRate([1.2, 1.6], additional, asm, increased);
      const dual = expectCadence(attack(id, 1.2, 1.6, increased), rate);
      // The off-hand synthetic weapon has twice the damage. Both skills retain 30% less
      // dual-wield damage and hit separately with both hands; cadence itself is not doubled.
      // Round each hand's damage before applying the configured 20% Shock.
      const mainDamage = Math.round(main.offence.averageHit / 1.2 * 0.7);
      const offDamage = Math.round(off.offence.averageHit / 1.2 * 2 * 0.7);
      expect(dual.offence.hitDps).toBeCloseTo((mainDamage + offDamage) * 1.2 * rate, 2);
      expect(speedRow(dual).sources.some(source => source.source === 'Added Base Time' && source.type === 'MORE')).toBe(false);
    }
  });

  it('keeps all 33 shipped additions free of obsolete TotalAttackTime and preserves part metadata', () => {
    const affected = shipped.gems.filter(gem => Number(gem.sdata?.additionalAttackTime) > 0);
    expect(affected).toHaveLength(33);
    for (const gem of affected) {
      expect(gem.cmods?.filter(mod => mod.n === 'TotalAttackTime') ?? [], gem.id).toEqual([]);
      for (const part of gem.parts ?? []) {
        expect(part.sdata?.additionalAttackTime, `${gem.id} part ${part.idx}`).toBe(gem.sdata?.additionalAttackTime);
        expect(part.cmods?.filter(mod => mod.n === 'TotalAttackTime') ?? [], gem.id).toEqual([]);
      }
    }
  });

  it('keeps legitimate TotalAttackTime after scaling and BASE Speed inside scaling', () => {
    const modified = structuredClone(shipped);
    const blood = modified.gems.find(gem => gem.id === 'poe2_bloodhunt')!;
    for (const entry of [blood, ...(blood.parts ?? [])]) {
      entry.cmods = [...(entry.cmods ?? []), { n: 'Speed', t: 'BASE', v: 0.1 },
        { n: 'Speed', t: 'MORE', v: 20 }, { n: 'TotalAttackTime', t: 'BASE', v: 0.2 }];
    }
    registerGemsData('poe2', modified);
    try {
      const result = expectCadence(attack(blood.id, 2, undefined, 50), upstreamRate([2], 0.15, 1, 50, 1.2, 0.1, 0.2));
      expect(speedRow(result).sources.filter(source => source.source === 'Added Base Time').map(source => source.type)).toEqual(['BASE', 'MORE']);
      expect(speedRow(result).note).toContain('Total Attack Time (after speed scaling)');
    } finally { registerGemsData('poe2', shipped); }
  });

  it('ignores additional base attack time when cast time overrides attack time', () => {
    const modified = structuredClone(shipped);
    const blood = modified.gems.find(gem => gem.id === 'poe2_bloodhunt')!;
    for (const entry of [blood, ...(blood.parts ?? [])]) {
      entry.sdata = { ...entry.sdata, castTimeOverridesAttackTime: true };
    }
    registerGemsData('poe2', modified);
    try {
      const result = expectCadence(attack(blood.id, 2), 1 / (blood.ct ?? 1));
      expect(speedRow(result).note ?? '').not.toContain('Additional');
    } finally { registerGemsData('poe2', shipped); }
  });

  it.each([['poe2_sunder', 0.7, 1], ['poe2_rollingslam', 1, 1]] as const)(
    'uses the same cadence for Infernal Cry uptime on %s', (id, additional, asm) => {
      const build = attack(id, 1.2, 1.6, 50);
      build.config.enemyIsBoss = 'Guardian';
      build.config.enemyFireResist = 0;
      build.skills.push({ id: 'cry', label: 'Infernal Cry', enabled: true, gems: [
        { instanceId: 'cry', gemId: 'poe2_infernallcry', enabled: true, level: 20, quality: 0 },
      ] });
      const result = expectCadence(build, upstreamRate([1.2, 1.6], additional, asm, 50));
      const cryCycle = Math.ceil(8 / 0.033 - 1e-9) * 0.033 + 0.8;
      const uptime = Math.min(1, 2 / upstreamRate([1.2, 1.6], additional, asm, 50) / cryCycle);
      const physical = result.offence.damageByType.Physical;
      const fire = result.offence.damageByType.Fire;
      // Integer rounding on 100% base-multiplier Rolling Slam (statSet[1]) adds ~0.001 quantization noise.
      expect((fire.min + fire.max) / (physical.min + physical.max)).toBeCloseTo(0.49 * uptime, 2);
    },
  );
});

describe('PoE 2 alternating Mace Strike (#2816)', () => {
  it('preserves single-wield cadence without additional time', () => {
    const result = expectCadence(attack('poe2_playerdefault1hmace', 1.2), 1.2);
    expect(speedRow(result).sources.some(source => source.source === 'Added Base Time')).toBe(false);
  });

  it.each([0, 50])('alternates unequal weapons with +30%% base speed and %s%% increased speed', increased => {
    const id = 'poe2_playerdefault1hmace';
    const single = calculateBuild(attack(id, 1.2, undefined, increased));
    const rate = upstreamRate([1.2, 1.6], 0, 1.3, increased);
    const dual = expectCadence(attack(id, 1.2, 1.6, increased), rate);
    expect(dual.offence.averageHit).toBeCloseTo(single.offence.averageHit * 1.5, 2);
    expect(dual.offence.hitDps).toBeCloseTo(dual.offence.averageHit * rate, 1);
    expect(speedRow(dual).note).toContain('130%');
  });

  it.each(['gem', 'skillData'] as const)('honors an explicit %s attack speed multiplier instead of the dual-wield fallback', source => {
    const modified = structuredClone(shipped);
    const mace = modified.gems.find(gem => gem.id === 'poe2_playerdefault1hmace')!;
    if (source === 'gem') mace.asm = 0.8;
    else mace.sdata = { ...mace.sdata, attackSpeedMultiplier: -20 };
    registerGemsData('poe2', modified);
    try {
      expectCadence(attack(mace.id, 1.2, 1.6), upstreamRate([1.2, 1.6], 0, 0.8));
    } finally { registerGemsData('poe2', shipped); }
  });
});

describe('attack time breakdown localization and stage controls', () => {
  it('renders the base-time formula and sources in EN, ZH-CN and ZH-TW without English leakage', async () => {
    // Runtime import keeps frontend code out of the calc package's TypeScript root.
    const { localizeBreakdownSource } = await import(new URL('../../../../apps/web/src/utils/breakdownSourceLabel.ts', import.meta.url).href);
    const row = speedRow(calculateBuild(attack('poe2_sunder', 1.2, 1.6, 50)));
    expect(row.note).toContain('Additional Base Attack Time +0.7s');
    expect(row.noteZh).toContain('额外基础攻击时间 +0.7s');
    expect(row.noteZhTw).toContain('額外基礎攻擊時間 +0.7s');
    expect(row.noteZh).not.toMatch(/[A-Za-z]{2,}|\[[^\]]*\|/);
    expect(row.noteZhTw).not.toMatch(/[A-Za-z]{2,}|\[[^\]]*\|/);
    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      for (const source of row.sources) {
        expect(localizeBreakdownSource(source.source, locale, 'poe2')).not.toMatch(/Added Base Time|Skill Base Attack Speed|Dual Wield Base APS/);
      }
    }
  });

  it('retains actual stage controls without treating additional attack time as stages', async () => {
    const { showGemStageCount } = await import(new URL('../../../../apps/web/src/utils/combatControls.ts', import.meta.url).href);
    const gem = { instanceId: 'stage', gemId: '', enabled: true, level: 20, quality: 0 };
    for (const id of ['poe2_gatheringstorm', 'poe2_plasmablast', 'poe2_whirlingassault']) {
      expect(showGemStageCount(getGemById('poe2', id)!, { ...gem, gemId: id }), id).toBe(true);
    }
    for (const id of ['poe2_bloodhunt', 'poe2_bloodiedblade', 'poe2_sandscour', 'poe2_rollingslam', 'poe2_sunder']) {
      expect(showGemStageCount(getGemById('poe2', id)!, { ...gem, gemId: id }), id).toBe(false);
    }
  });
});
