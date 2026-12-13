import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild, registerBaseItems } from '@webpob/data';
import type { Build, Item } from '@webpob/core';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import {
  buildWeightedSumTradeQuery,
  computeSlotStatWeights,
  inferWeaponTradeCategory,
  slotTradeCategory,
  TRADE_SLOTS,
} from './tradeWeightedSum';

beforeAll(() => {
  for (const game of ['poe1', 'poe2']) {
    registerBaseItems(JSON.parse(fs.readFileSync(new URL(`../../public/data/${game}-bases.json`, import.meta.url), 'utf8')));
  }
});

const weaponItem = (baseName: string): Item => ({
  id: 'weapon', name: 'Synthetic', baseName, rarity: 'RARE', slotType: 'Weapon 1',
  quality: 0, implicits: [], explicits: [],
});

describe('refined weapon trade categories', () => {
  it.each([
    ['Basket Trap', 'weapon.trap'], ['Kopis', 'weapon.onesword'],
    ['Claymore', 'weapon.twosword'], ['Synthetic One Handed Axe', 'weapon.oneaxe'],
    ['Synthetic Two Hand Axe', 'weapon.twoaxe'], ['Glass Shank', 'weapon.dagger'],
    ['Synthetic Rune Dagger', 'weapon.dagger'], ['Synthetic Claw', 'weapon.claw'],
    ['Synthetic One Hand Mace', 'weapon.onemace'], ['Synthetic Two Handed Mace', 'weapon.twomace'],
    ['Synthetic Bow', 'weapon.bow'], ['Synthetic Crossbow', 'weapon.crossbow'],
    ['Synthetic Wand', 'weapon.wand'], ['Synthetic Quarterstaff', 'weapon.warstaff'],
    ['Synthetic Warstaff', 'weapon.warstaff'], ['Synthetic Staff', 'weapon.staff'],
    ['Synthetic Sceptre', 'weapon.sceptre'], ['Synthetic Spear', 'weapon.spear'],
    ['Synthetic Flail', 'weapon.flail'], ['Synthetic Talisman', 'weapon.talisman'],
    ['篮式陷阱', 'weapon.trap'], ['籃式陷阱', 'weapon.trap'], ['未知魔符', 'weapon.talisman'],
    ['Synthetic Sword', 'weapon'], ['Unknown', 'weapon'],
  ])('%s resolves to %s in all weapon sets', (baseName, expected) => {
    for (const slot of ['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap', 'Weapon 1 Set 3', 'Weapon 2 Set 3'] as const) {
      expect(slotTradeCategory(slot, weaponItem(baseName), 'poe2')).toBe(expected);
    }
  });

  it('uses Trap metadata and weapon headers independently of handedness', () => {
    registerBaseItems({ game: 'poe2', count: 1, bases: { 'Synthetic Mechanism': { t: 'Trap' } } });
    expect(inferWeaponTradeCategory(weaponItem('Synthetic Mechanism'), 'poe2')).toBe('weapon.trap');
    for (const twoHanded of [false, true]) {
      const item = weaponItem('Unknown');
      item.weaponStats = { physicalMin: 6, physicalMax: 9, attacksPerSecond: 1.8, critChance: 10, weaponType: 'Trap', twoHanded };
      expect(inferWeaponTradeCategory(item, 'poe2')).toBe('weapon.trap');
      expect(inferWeaponTradeCategory({ ...weaponItem('Basket Trap'), weaponStats: { ...item.weaponStats, weaponType: 'Bow' } }, 'poe2')).toBe('weapon.trap');
    }
    expect(slotTradeCategory('Weapon 1')).toBe('weapon');
    expect(slotTradeCategory('Weapon 2')).toBe('weapon');
    expect(inferWeaponTradeCategory(weaponItem('Synthetic Warstaff'), 'poe1')).toBe('weapon.staff');
    for (const baseName of ['Trapper Hood', 'Trapsetter Gloves', 'Strapped Boots']) {
      expect(inferWeaponTradeCategory(weaponItem(baseName), 'poe2')).toBeUndefined();
    }
  });

  it.each(['Synthetic Sceptre', '未知短杖'])('allows Spirit on %s for refined and generic weapon searches', async (baseName) => {
    const build = createEmptyBuild('poe2');
    build.items.weapon = weaponItem(baseName);
    build.equipped['Weapon 1'] = 'weapon';
    const baseline = createEmptyCalcOutput(build);
    for (const category of [undefined, 'weapon']) {
      const probed: string[] = [];
      await computeSlotStatWeights(build, 'Weapon 1', baseline, 'dps', async (probe) => {
        probed.push(probe.items.weapon!.explicits.at(-1)!);
        return baseline;
      }, category);
      expect(probed).toContain('+1 to Spirit');
      expect(probed).toContain('1% increased Spell Damage');
    }
  });

  it.each(['Basket Trap', 'Kopis'])('evaluates martial weapon probes for %s and excludes caster-only/Spirit probes', async (baseName) => {
    const build = createEmptyBuild('poe2');
    build.items.weapon = weaponItem(baseName);
    build.equipped['Weapon 1'] = 'weapon';
    const baseline = createEmptyCalcOutput(build);
    baseline.offence.fullDps = 100;
    const probed: string[] = [];
    const weights = await computeSlotStatWeights(build, 'Weapon 1', baseline, 'dps', async (probe) => {
      const mod = probe.items.weapon!.explicits.at(-1)!;
      probed.push(mod);
      const next = structuredClone(baseline);
      if (mod === '1% increased Physical Damage') next.offence.fullDps = 101;
      return next;
    });
    expect(weights.map((weight) => weight.en)).toContain('Physical Damage');
    expect(probed).toContain('Adds 1 to 1 Physical Damage');
    expect(probed).toContain('1% increased Attack Speed');
    expect(probed).not.toContain('1% increased Cast Speed');
    expect(probed).not.toContain('1% increased Spell Damage');
    expect(probed).not.toContain('+1 to Spirit');
  });

  it('defaults Trap queries to weapon.trap and preserves an explicit generic category', () => {
    const options = { game: 'poe2' as const, realm: 'intl' as const, slot: 'Weapon 1' as const,
      weights: [], minSum: 0, equippedItem: weaponItem('Basket Trap') };
    const category = (itemCategory?: string) => JSON.parse(buildWeightedSumTradeQuery({ ...options, itemCategory }).queryJson)
      .query.filters.type_filters.filters.category.option;
    expect(category()).toBe('weapon.trap');
    expect(category('weapon')).toBe('weapon');
  });
});

describe('official weighted sum trade queries', () => {
  const weights = [
    { statId: 'explicit.stat_3299347043', weight: 2.35, enabled: true },
    { statId: 'ignored.zero', weight: 0, enabled: true },
    { statId: 'ignored.disabled', weight: 3, enabled: false },
    { statId: 'ignored.nan', weight: NaN, enabled: true },
    { statId: 'ignored.negative', weight: -1, enabled: true },
  ];
  it.each([
    ['poe1', 'intl', 'https://www.pathofexile.com/trade/search'],
    ['poe1', 'tencent', 'https://poe.game.qq.com/trade/search'],
    ['poe2', 'intl', 'https://www.pathofexile.com/trade2/search/poe2'],
    ['poe2', 'tencent', 'https://poe.game.qq.com/trade2/search/poe2'],
  ] as const)('%s %s uses the official realm and lossless JSON', (game, realm, base) => {
    const result = buildWeightedSumTradeQuery({ game, realm, slot: 'Boots', weights, minSum: 12.5 });
    expect(result.tradeUrl.startsWith(base + '?q=')).toBe(true);
    expect(result.tradeUrl).not.toContain('/Standard');
    expect(new URL(result.tradeUrl).searchParams.get('q')).toBe(result.queryJson);
    expect(result.activeStatCount).toBe(1);
    const json = JSON.parse(result.queryJson);
    expect(json.query.status.option).toBe(realm === 'tencent' ? 'securable' : 'any');
    expect(json.query.stats).toEqual([
      {
        type: 'weight',
        value: { min: 12.5 },
        filters: [{ id: weights[0]!.statId, value: { weight: 2.35 } }],
      },
    ]);
    expect(json.sort).toEqual({ 'statgroup.0': 'desc' });
    expect(json.query.filters.type_filters.filters.category.option).toBe('armour.boots');
  });
  it('maps equipment slots and escapes leagues, including fallback and category override', () => {
    expect(TRADE_SLOTS.map((s) => slotTradeCategory(s))).toEqual([
      'weapon',
      'weapon',
      'armour.chest',
      'armour.helmet',
      'armour.gloves',
      'armour.boots',
      'accessory.amulet',
      'accessory.ring',
      'accessory.ring',
      'accessory.belt',
    ]);
    const query = buildWeightedSumTradeQuery({
      game: 'poe2',
      realm: 'intl',
      slot: 'Weapon 1',
      weights,
      minSum: NaN,
      league: 'Test / 测试',
      itemCategory: 'weapon.sceptre',
    });
    expect(new URL(query.tradeUrl).pathname).toContain('Test%20%2F%20');
    expect(JSON.parse(query.queryJson).query.filters.type_filters.filters.category.option).toBe(
      'weapon.sceptre',
    );
    expect(JSON.parse(query.queryJson).query.stats[0].value.min).toBe(0);

    const tencentStd = buildWeightedSumTradeQuery({
      game: 'poe1',
      realm: 'tencent',
      slot: 'Boots',
      weights,
      minSum: 1,
      league: 'Standard',
    });
    expect(tencentStd.tradeUrl.startsWith('https://poe.game.qq.com/trade/search/%E6%B0%B8%E4%B9%85?q=')).toBe(true);

    const tencentPoe2Std = buildWeightedSumTradeQuery({
      game: 'poe2',
      realm: 'tencent',
      slot: 'Boots',
      weights,
      minSum: 1,
      league: 'Standard',
    });
    expect(tencentPoe2Std.tradeUrl.startsWith('https://poe.game.qq.com/trade2/search/poe2/%E6%B0%B8%E4%B9%85?q=')).toBe(true);
    expect(JSON.parse(tencentPoe2Std.queryJson).query.status.option).toBe('securable');
  });
});

describe('marginal stat evaluation', () => {
  it('preserves negative side effects and excludes a net loss from balanced rankings', async () => {
    const build = createEmptyBuild('poe1');
    const baseline = createEmptyCalcOutput(build);
    baseline.offence.fullDps = 100;
    baseline.defence.effectiveHitPool = 1000;
    const calculate = async (probe: Build) => {
      const result = structuredClone(baseline);
      if (probe.items[probe.equipped.Boots!]!.explicits.at(-1) === '+1 to maximum Life') {
        result.offence.fullDps = 98;
        result.defence.effectiveHitPool = 1010;
      }
      return result;
    };
    expect(await computeSlotStatWeights(build, 'Boots', baseline, 'balanced', calculate)).toEqual([]);
    expect(await computeSlotStatWeights(build, 'Boots', baseline, 'dps', calculate)).toEqual([]);
    expect((await computeSlotStatWeights(build, 'Boots', baseline, 'ehp', calculate))[0]).toMatchObject({
      en: 'Maximum Life', dpsPct: -2, ehpPct: 1, weight: 10,
    });
  });
  it('perturbs baked weapon headers without mutating imported items and restricts Spirit to sceptres', async () => {
    const build = createEmptyBuild('poe2');
    build.items.weapon = {
      id: 'weapon',
      name: 'Synthetic',
      baseName: 'Synthetic Wand',
      slotType: 'Weapon 1',
      rarity: 'RARE',
      quality: 20,
      implicits: [],
      explicits: ['100% increased Physical Damage', '20% increased Attack Speed'],
      localStatsPrecomputed: true,
      weaponStats: {
        physicalMin: 24,
        physicalMax: 48,
        attacksPerSecond: 1.2,
        critChance: 5,
        weaponType: 'Wand',
        twoHanded: false,
      },
    };
    build.equipped['Weapon 1'] = 'weapon';
    const before = JSON.stringify(build);
    const baseline = createEmptyCalcOutput(build);
    const probes: Build[] = [];
    await computeSlotStatWeights(build, 'Weapon 1', baseline, 'balanced', async (probe) => {
      probes.push(probe);
      return baseline;
    });
    const itemFor = (mod: string) =>
      probes.map((p) => p.items.weapon!).find((i) => i.explicits.at(-1) === mod)!;
    expect(itemFor('1% increased Physical Damage').weaponStats!.physicalMin).toBeCloseTo(24.12);
    expect(itemFor('Adds 1 to 1 Physical Damage').weaponStats!.physicalMin).toBeCloseTo(26.4);
    expect(itemFor('1% increased Attack Speed').weaponStats!.attacksPerSecond).toBeCloseTo(1.21);
    expect(probes.some((p) => p.items.weapon!.explicits.at(-1) === '+1 to Spirit')).toBe(false);
    expect(probes.some((p) => p.items.weapon!.explicits.at(-1) === '1% increased Movement Speed')).toBe(
      false,
    );
    expect(probes.some((p) => p.items.weapon!.explicits.at(-1) === '+1 to maximum Life')).toBe(false);
    expect(
      probes.some((p) => p.items.weapon!.explicits.at(-1) === 'Adds 1 to 1 Lightning Damage to Spells'),
    ).toBe(false);
    expect(JSON.stringify(build)).toBe(before);
  });
  it.each(['poe1', 'poe2'] as const)(
    '%s evaluates modes, slot filtering, normalization and immutability',
    async (game) => {
      const build = createEmptyBuild(game);
      const before = JSON.stringify(build);
      const baseline = createEmptyCalcOutput(build);
      baseline.offence.totalDps = 100;
      baseline.offence.fullDps = 100;
      baseline.defence.effectiveHitPool = 1000;
      const probes: Build[] = [];
      const calculate = async (probe: Build) => {
        probes.push(probe);
        const output = structuredClone(baseline);
        const mod = probe.items[probe.equipped.Boots!]!.explicits.at(-1)!;
        if (mod.includes('Life')) output.defence.effectiveHitPool += 10;
        if (mod.includes('Strength')) {
          output.offence.fullDps = 102;
          output.defence.effectiveHitPool += 5;
        }
        return output;
      };
      const dps = await computeSlotStatWeights(build, 'Boots', baseline, 'dps', calculate);
      const ehp = await computeSlotStatWeights(build, 'Boots', baseline, 'ehp', calculate);
      const balanced = await computeSlotStatWeights(build, 'Boots', baseline, 'balanced', calculate);
      expect(dps.map((s) => s.en)).toEqual(['Strength']);
      expect(ehp.map((s) => s.en)).toEqual(['Maximum Life', 'Strength']);
      expect(balanced.map((s) => s.en)).toEqual(['Strength', 'Maximum Life']);
      expect(dps[0]).toMatchObject({ weight: 10, dpsPct: 2, ehpPct: 0.5 });
      expect(balanced[1]!.weight).toBe(4);
      expect(
        probes.some((p) => p.items[p.equipped.Boots!]!.explicits.includes('1% increased Spell Damage')),
      ).toBe(false);
      expect(JSON.stringify(build)).toBe(before);
      expect(
        await computeSlotStatWeights(build, 'Boots', createEmptyCalcOutput(build), 'dps', async () =>
          createEmptyCalcOutput(build),
        ),
      ).toEqual([]);
    },
  );

  it('detects Shield, Buckler, Focus, and Quiver in Weapon 2 and probes defensive/offhand stats', async () => {
    expect(slotTradeCategory('Weapon 2', { baseName: 'Titanium Spirit Shield', armourStats: { energyShield: 220, blockChance: 25 } }, 'poe1')).toBe('armour.shield');
    expect(slotTradeCategory('Weapon 2', { baseName: 'Crystal Focus', armourStats: { energyShield: 180 } }, 'poe2')).toBe('armour.focus');
    expect(slotTradeCategory('Weapon 2', { baseName: 'Ridged Buckler', armourStats: { evasion: 140, blockChance: 20 } }, 'poe2')).toBe('armour.buckler');
    expect(slotTradeCategory('Weapon 2', { baseName: 'Broadhead Quiver' }, 'poe1')).toBe('armour.quiver');
    expect(slotTradeCategory('Weapon 2', { baseName: 'Vaal Rapier', weaponStats: { physicalMin: 20, physicalMax: 40, attacksPerSecond: 1.5, critChance: 6, weaponType: 'Sword', twoHanded: false } }, 'poe1')).toBe('weapon.onesword');

    const build = createEmptyBuild('poe2');
    build.items.focus = {
      id: 'focus',
      name: 'Test Focus',
      baseName: 'Crystal Focus',
      rarity: 'RARE',
      slotType: 'Weapon 2',
      quality: 0,
      armourStats: { energyShield: 150 },
      implicits: [],
      explicits: [],
    };
    build.equipped['Weapon 2'] = 'focus';
    const baseline = createEmptyCalcOutput(build);
    baseline.defence.effectiveHitPool = 1000;
    const probedMods: string[] = [];
    const ehpWeights = await computeSlotStatWeights(build, 'Weapon 2', baseline, 'ehp', async (probe) => {
      const mod = probe.items.focus!.explicits.at(-1)!;
      probedMods.push(mod);
      const out = structuredClone(baseline);
      if (mod === '+1 to maximum Energy Shield') out.defence.effectiveHitPool += 5;
      return out;
    });
    expect(probedMods).toContain('+1 to maximum Energy Shield');
    expect(probedMods).toContain('+1 to maximum Life');
    expect(ehpWeights[0]?.en).toBe('Maximum Energy Shield');
  });
});
