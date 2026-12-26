import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerBaseItems, registerCraftMeta, registerItemMods, type CompactItemModEntry } from '@webpob/data';
import {
  analyzeOptimalItemLevels, applyCraftAction, buildBaseTierRankMap, buildCraftDataContext,
  computePoolProbabilities, createBlankCraftingItem, instantiateRolledMod, sanctifyAffix,
  type CraftDataContext,
} from '../index.js';

let ctx: CraftDataContext;
beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8',
  ));
  registerBaseItems(read('bases'));
  registerItemMods(read('item-mods'));
  registerCraftMeta(read('craft-meta'));
  ctx = buildCraftDataContext()!;
});

describe('PoE 2 sanctification', () => {
  it('preserves the fixed Onslaught duration in all three locales', () => {
    const affix = instantiateRolledMod(ctx.modById.get('OnslaughtWhenHitEssence1')!, 'S', () => 0);
    const result = sanctifyAffix(affix, () => 0.999);
    expect(result).toMatchObject({ sanctifiedMultiplier: 1.22, rolls: [], enLines: affix.enLines,
      zhLines: affix.zhLines, zhTwLines: affix.zhTwLines });
  });

  it('scales maximum stat bonuses and preserves translated conditions even without explicit units', () => {
    const scaled = (id: string) => {
      const mod = ctx.modById.get(id)!;
      return sanctifyAffix(instantiateRolledMod(mod, 'P', () => 0.5), () => 0.999, mod);
    };
    expect(scaled('MaximumDarkness1')).toMatchObject({ rolls: [6], zhLines: ['黑暗上限 +6'] });
    const duration = scaled('FlaskChillFreezeImmunity1');
    expect(duration.rolls).toEqual([7, 7]);
    expect(duration.zhLines).toEqual(duration.beforeSanctification?.zhLines);
    expect(duration.zhTwLines).toEqual(duration.beforeSanctification?.zhTwLines);
    expect(scaled('AbyssModQuiverKurgalPrefixProjectileDamageFar').enLines[0]).toContain('6m');
  });

  it('scales magnitudes and signed level bonuses while keeping structural tokens and rolls aligned', () => {
    const mod: CompactItemModEntry = {
      ...ctx.modById.get('OnslaughtWhenHitEssence1')!,
      s: ['Trigger Level 16 every 4 seconds above 75%', 'Gain (10-12) Life per 100 Mana for (3-4) seconds',
        '+(3-5) to Level of all Spell Skills', 'Gain 10 Life for each 100 Mana'],
      sz: ['高于 75% 时每 4 秒触发 16 级', '每 100 点魔力获得 (10-12) 生命，持续 (3-4) 秒',
        '所有法术技能等级 +(3-5)', '每有 100 点魔力获得 10 生命'],
      stw: ['高於75%時每4秒觸發等級16', '每100點魔力獲得(10-12)生命，持續(3-4)秒',
        '+(3-5)全部法術技能等級', '每有100點魔力獲得10生命'],
    };
    const affix = instantiateRolledMod(mod, 'S', () => 0);
    const result = sanctifyAffix(affix, () => 0.999, mod);
    expect(result.rolls).toEqual([12, 3, 4]);
    expect(result.beforeSanctification?.rolls).toEqual([10, 3, 3]);
    expect(result.enLines).toEqual([mod.s[0], 'Gain 12 Life per 100 Mana for 3 seconds',
      '+4 to Level of all Spell Skills', 'Gain 12 Life for each 100 Mana']);
    expect(result.zhLines).toEqual([mod.sz![0], '每 100 点魔力获得 12 生命，持续 3 秒',
      '所有法术技能等级 +4', '每有 100 点魔力获得 12 生命']);
    expect(result.zhTwLines).toEqual([mod.stw![0], '每100點魔力獲得12生命，持續3秒',
      '+4全部法術技能等級', '每有100點魔力獲得12生命']);
  });
});

describe('PoE 2 essence ranks and corruption', () => {
  it('keeps the natural base tier on both upgrade and replacement essences', () => {
    const gloves = createBlankCraftingItem('Burnished Gauntlets', ctx, { rarity: 'MAGIC', itemLevel: 82 });
    const life = applyCraftAction(gloves, { kind: 'essence', id: 'CurrencyLesserEssenceLife' }, [], ctx, () => 0.5);
    expect(life.addedAffixes).toMatchObject([{ modId: 'IncreasedLife3', tierRank: 7, level: 16,
      enLines: ['+35 to maximum Life'] }]);
    const ring = createBlankCraftingItem('Gold Ring', ctx, { rarity: 'RARE' });
    ring.prefixes.push(life.addedAffixes[0]!);
    const swap = applyCraftAction(ring, { kind: 'essence', id: 'CurrencyCorruptedEssenceHysteria' }, [], ctx, () => 0);
    expect(swap.addedAffixes).toMatchObject([{ modId: 'ManaRegeneration5', tierRank: 2, isCrafted: true }]);
    const exclusive = applyCraftAction(life.nextState, { kind: 'essence', id: 'CurrencyPerfectEssenceRarity' }, [], ctx, () => 0);
    expect(exclusive.addedAffixes).toMatchObject([{ modId: 'EssenceGoldDropped1', tierRank: 1 }]);
  });

  const orb = { kind: 'currency', id: 'ArchitectsOrb' } as const;
  it('requires exactly one prior corruption for the currency and rejects locked items without spending', () => {
    const item = createBlankCraftingItem('Warmonger Bow', ctx);
    for (const flags of [{}, { corrupted: true, doubleCorrupted: true }, { corrupted: true, sanctified: true },
      { corrupted: true, destroyed: true }]) {
      const result = applyCraftAction({ ...item, ...flags }, orb, ['OmenofCorruption'], ctx);
      expect(result).toMatchObject({ ok: false, consumedMaterials: {}, remainingOmenIds: ['OmenofCorruption'] });
    }
    const plain = applyCraftAction({ ...item, corrupted: true }, orb, [], ctx, () => 0);
    expect(plain.nextState.doubleCorrupted).toBe(true);
    expect(plain.logEn).toContain('no change');
  });

  it.each([orb, { kind: 'double_corrupt' } as const])('omits no-change and consumes the omen once via $kind', action => {
    const item = { ...createBlankCraftingItem('Warmonger Bow', ctx), corrupted: true };
    const result = applyCraftAction(item, action, ['OmenofCorruption', 'OmenofSanctification'], ctx, () => 0);
    expect(result).toMatchObject({ ok: true, nextState: { corrupted: true, doubleCorrupted: true },
      remainingOmenIds: ['OmenofSanctification'], consumedMaterials: { ArchitectsOrb: 1, OmenofCorruption: 1 } });
    expect(result.nextState.corruptedImplicits).toHaveLength(1);
    expect(result.logEn).not.toContain('no change');
  });

  it('applies the omen to both draws of the clean-item shortcut', () => {
    const item = createBlankCraftingItem('Warmonger Bow', ctx);
    const result = applyCraftAction(item, { kind: 'double_corrupt' }, ['OmenofCorruption'], ctx, () => 0);
    expect(result.nextState.corruptedImplicits).toHaveLength(2);
    expect(result.consumedMaterials).toEqual({ ArchitectsOrb: 1, OmenofCorruption: 1 });
  });
});

describe('PoE 2 pool indexes', () => {
  it('reuses ranks across tag order and isolates different catalogs, tags and supplied pool indexes', () => {
    const tags = new Set(['default', 'gloves']);
    const ranks = buildBaseTierRankMap('item', tags, ctx);
    expect(buildBaseTierRankMap('item', new Set(['gloves', 'default']), ctx)).toBe(ranks);
    expect(buildBaseTierRankMap('item', new Set(['default']), ctx)).not.toBe(ranks);
    const mod = ctx.modById.get('IncreasedLife3')!;
    const custom: CraftDataContext = { ...ctx, modsByPool: new Map([['item', [mod]]]) };
    expect(buildBaseTierRankMap('item', tags, custom).get(mod.id)).toBe(1);
    const item = createBlankCraftingItem('Burnished Gauntlets', ctx, { rarity: 'RARE' });
    expect(computePoolProbabilities(item, custom).prefixGroups).toMatchObject([{ group: 'IncreasedLife' }]);
  });

  it('does not rescan the catalog for repeated natural and mixed pool queries', () => {
    let reads = 0;
    const mods = new Proxy(ctx.mods, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, receiver);
      },
    });
    const catalog = { ...ctx, mods };
    const item = createBlankCraftingItem('Gold Ring', catalog, { rarity: 'RARE' });
    for (const pool of ['item', 'desecrated'] as const) {
      const first = computePoolProbabilities(item, catalog, { pool });
      reads = 0;
      expect(computePoolProbabilities(item, catalog, { pool })).toEqual(first);
      // Only O(1) sentinel stamp checks (never an O(N) full catalog rescan).
      expect(reads).toBeLessThan(32);
    }
  });
});

describe('PoE 2 exact tier cutoffs', () => {
  it('marks special tier unlocks without adding their weight to the natural pool', () => {
    const report = analyzeOptimalItemLevels('Crimson Amulet', 82, [
      { side: 'P', group: 'AllDefences', sourcePool: 'desecrated', maxTierRank: 1 },
    ], ctx);
    expect(report.breakpoints.find(b => b.itemLevel === 65)).toMatchObject({
      isUnlockedTierCutoff: true, feasible: true, targetWeightPct: 0,
    });
  });

  it.each([
    ['Crimson Amulet', 'S', 'ManaRegeneration', 79],
    ['Warmonger Bow', 'P', 'LocalFireDamage', 81],
    ['Lesser Life Flask', 'S', 'FlaskChargesUsed', 83],
    ['Lesser Mana Flask', 'P', 'FlaskIncreasedRecoveryAmount', 83],
  ] as const)('recommends the first T1 level for %s %s %s', (name, side, group, level) => {
    const report = analyzeOptimalItemLevels(name, 82, [{ side, group, maxTierRank: 1 }], ctx);
    expect(report.recommendedIlvl).toBe(level);
    const best = report.breakpoints.find(b => b.isRecommended)!;
    expect(best).toMatchObject({ itemLevel: level, feasible: true, isUnlockedTierCutoff: true });
    expect(best.targetWeightPct).toBeGreaterThan(0);
    expect(report.breakpoints.filter(b => b.itemLevel < level).every(b => !b.feasible)).toBe(true);
    const full = report.breakpoints.at(-1)!;
    expect(full.itemLevel).toBe(Math.max(82, level));
    expect(full.relativeEfficiencyVs82).toBe(1);
    for (const note of [full.noteEn, full.noteZh, full.noteZhTw]) expect(note).toContain(String(full.itemLevel));
  });

  it.each([
    ['Claymore', 'LocalAddedChaosDamageTwoHand1', 'two_hand_weapon'],
    ['Warmonger Bow', 'LocalAddedChaosDamage1', 'bow'],
  ])('includes a level 83 Chaos tier when spawnable on %s', (base, id, tag) => {
    // The shipped Chaos rows have only a zero-weight default. Supply an explicit eligible tag.
    const mod: CompactItemModEntry = { ...ctx.modById.get(id)!, wk: [[tag, 1], ['default', 0]] };
    const mods = ctx.mods.map(m => m.id === id ? mod : m);
    const eligible = { ...ctx, mods, modById: new Map(ctx.modById).set(id, mod) };
    const report = analyzeOptimalItemLevels(base, 82, [{ side: 'P', group: mod.g, maxTierRank: 1 }], eligible);
    expect(report.breakpoints.at(-1)).toMatchObject({ itemLevel: 83, isRecommended: true, isUnlockedTierCutoff: true });
    expect(report.breakpoints.find(b => b.itemLevel === 82)?.feasible).toBe(false);
  });
});
