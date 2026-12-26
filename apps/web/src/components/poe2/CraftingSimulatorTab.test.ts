import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { registerBaseItems, registerCraftMeta, registerItemMods, registerLocaleOverlay, registerUniques } from '@webpob/data';
import { DEFAULT_CRAFT_PRICES, exportCraftingItemToCore, buildCraftDataContext, createBlankCraftingItem, solveCraftingRoutes, type CraftDataContext } from '@webpob/craft';
import { computeCraftConsumptionSummary, getRoutePlannerEditableMaterials, alloyCurrencyName, buildMaterialInspectorDetail, craftingCurrencies, essencePoolPreview } from '../../utils/poe2/craftingGuide';
import { getCompactOmenTag, groupCraftCurrencies, groupCraftOmens, readQuickCraftPaste } from '../../utils/poe2/craftingWorkbenchHelpers';
import { CraftingReferenceModal } from './CraftingReferenceModal';
import { CraftingRoutePlannerModal, extractReversePasteGoal } from './CraftingRoutePlannerModal';
import { AffixInlineEditor, CraftDisclaimer, CraftMaterialGroups, craftAttributeShortfalls, craftResistanceDeltas, craftWeaponDps, createGuidedBase, filterCraftBases, indexCraftBases, searchCraftUniques, bootstrapWorkbench, bindCraftDraftFlush } from './CraftingSimulatorTab';

let ctx: CraftDataContext;
beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(
    new URL('../../../public/data/poe2-' + name + '.json', import.meta.url), 'utf8'));
  registerLocaleOverlay('poe2', 'zh-TW', read('i18n-zh-TW'));
  registerUniques(read('uniques'));
  registerBaseItems(read('bases'));
  registerCraftMeta(read('craft-meta'));
  registerItemMods(read('item-mods'));
  ctx = buildCraftDataContext()!;
});

describe('PoE 2 simulator material browser', () => {
  it.each(['zh-CN', 'zh-TW'] as const)('localizes every selectable base, unique and class or slot in %s', locale => {
    const bases = indexCraftBases(ctx, locale).map(row => row.result);
    const uniques = searchCraftUniques(ctx, locale, '');
    expect(bases).toHaveLength(1866);
    expect(uniques).toHaveLength(509);
    const leaks = [...bases, ...uniques].filter(({ displayName, itemClassLabel }) =>
      !displayName || !itemClassLabel || /[a-z]|\[|\|/i.test(displayName + itemClassLabel));
    expect(leaks.map(({ enName, displayName, itemClassLabel }) => [enName, displayName, itemClassLabel])).toEqual([]);
    const cradle = uniques.find(row => row.enName === 'Cradle of Blood')!;
    expect(cradle.displayName).toContain(locale === 'zh-CN' ? '贫血药剂' : '貧血藥劑');
  });

  it.each([
    ['en', 'Swift Alloy', 'Vaal Cultivation Orb', 'replaced entirely'],
    ['zh-CN', '迅捷合金', '瓦尔培育宝珠', '整件物品将被替换'],
    ['zh-TW', '迅捷合金', '瓦爾栽培寶珠', '整件物品將被替換'],
  ] as const)('shows Alloy names and a clear replacement warning in %s', (locale, alloy, orb, warning) => {
    expect(alloyCurrencyName('AlloyAttackSpeedRing1', locale)).toBe(alloy);
    for (const currency of ctx.meta.alloyCurrencies!) {
      const name = locale === 'en' ? currency.en : locale === 'zh-CN' ? currency.zh : currency.zhTw;
      for (const id of currency.mods) expect(alloyCurrencyName(id, locale), id).toBe(name);
    }
    const currencies = craftingCurrencies(ctx).filter(c => c.id === 'VaalCultivationOrb');
    expect(currencies).toHaveLength(1);
    expect(currencies[0]?.operation).toBe('vaal_cultivate');
    const ring = createBlankCraftingItem('Gold Ring', ctx, { rarity: 'UNIQUE' });
    const detail = buildMaterialInspectorDetail({ kind: 'currency', id: 'VaalCultivationOrb' }, ring, [], ctx, locale);
    expect(detail?.name).toBe(orb);
    expect(detail?.proTip).toContain(warning);
    const names = ctx.mods.filter(m => m.p === 'alloy' && Object.keys(m.w).length)
      .map(m => alloyCurrencyName(m.id, locale));
    expect(new Set(names).size).toBe(13);
    if (locale !== 'en') expect(names.join(' ') + detail?.description + detail?.proTip).not.toMatch(/[A-Za-z]/);
  });

  it('lists shared and exclusive Essence effects alongside eligible Alloys with side and level filters', () => {
    const ring = createBlankCraftingItem('Gold Ring', ctx);
    const { report } = essencePoolPreview(ring, ctx, 'ALL', 0);
    const ids = [...report.prefixGroups, ...report.suffixGroups].flatMap(g => g.tiers.map(t => t.mod.id));
    expect(ids).toEqual(expect.arrayContaining(['EssenceBreach', 'FireResist6', 'AlloyAttackSpeedRing1', 'AlloyEffectOfResistanceMods1']));
    expect(ids).not.toContain('AlloyCastSpeedGloves1');
    const limited = essencePoolPreview(ring, ctx, 'S', 50).report;
    expect(limited.prefixGroups).toEqual([]);
    expect(limited.suffixGroups.flatMap(g => g.tiers).every(t => t.mod.lv >= 50)).toBe(true);
  });

  it('exposes all three concrete Attribute choices for Essence of the Infinite and Perfect Essence of the Infinite (P1-5)', () => {
    const ring = createBlankCraftingItem('Gold Ring', ctx);
    const ringGroups = essencePoolPreview(ring, ctx, 'S', 0).report.suffixGroups;
    for (const group of ['Strength', 'Dexterity', 'Intelligence']) {
      const found = ringGroups.find(g => g.group === group);
      expect(found, group).toBeDefined();
      expect(found!.tiers.map(t => t.mod.id)).toEqual(
        expect.arrayContaining(['EssenceDisplayAttributes1', 'EssenceDisplayAttributes2', 'EssenceDisplayAttributes3']),
      );
    }

    const amulet = createBlankCraftingItem('Gold Amulet', ctx);
    const amuletGroups = essencePoolPreview(amulet, ctx, 'S', 0).report.suffixGroups;
    for (const group of ['PercentageStrength', 'PercentageDexterity', 'PercentageIntelligence']) {
      const found = amuletGroups.find(g => g.group === group);
      expect(found, group).toBeDefined();
      expect(found!.tiers.map(t => t.mod.id)).toContain('EssenceDisplayAttributes5');
    }
  });

  it('filters out uncraftable Transcendent Limb bases and the placeholder FourRingBase Ring from Crafting Simulator base selector (P1-11)', () => {
    const index = indexCraftBases(ctx, 'en');
    expect(index.some(entry => entry.result.itemClass === 'Transcendent Limb')).toBe(false);
    expect(index.some(entry => ['Calm Leg', 'Caster Arm', 'Combat Arm'].includes(entry.result.enName))).toBe(false);
    expect(index.some(entry => entry.result.enName === 'Ring')).toBe(false);
    expect(index.some(entry => entry.result.enName === 'Gold Ring')).toBe(true);
    expect(filterCraftBases(index, 'Calm Leg', () => true)).toEqual([]);
    expect(filterCraftBases(index, '', cls => cls === 'Ring').some(r => r.enName === 'Ring')).toBe(false);
  });
});

describe('PoE 2 workbench previews', () => {
  it('uses active equipment requirements and the simulated defensive attributes', () => {
    const item = exportCraftingItemToCore(createBlankCraftingItem('Gold Ring', ctx));
    const build = {
      activeWeaponSet: 1 as const,
      equipped: { 'Ring 1': 'a', 'Weapon 1': 'b', 'Weapon 1 Swap': 'c' },
      items: { a: item, b: { ...item, baseName: 'Wand' }, c: { ...item, baseName: 'Mace' } },
    };
    expect(craftAttributeShortfalls(build, { str: 55, dex: 20, int: 30 }, {
      'Gold Ring': { req: { str: 60, dex: 20 } }, Wand: { requirements: { int: 100 } }, Mace: { req: { str: 200 } },
    })).toEqual([{ attr: 'str', deficit: 5 }, { attr: 'int', deficit: 70 }]);
  });

  it('checks each actual resistance cap after equipping', () => {
    const before = { fireResist: 75, coldResist: 0, lightningResist: 0, chaosResist: -5,
      fireMaxResist: 75, coldMaxResist: 75, lightningMaxResist: 75, chaosMaxResist: 75 };
    const rows = craftResistanceDeltas(before, { ...before, fireResist: 77, fireMaxResist: 78,
      coldResist: 75, coldMaxResist: 75, lightningResist: 72, lightningMaxResist: 75, chaosResist: -15, chaosMaxResist: 75 });
    expect(rows.filter(row => row.uncapped).map(row => row.type)).toEqual(['fire', 'lightning', 'chaos']);
    expect(rows.map(row => row.delta)).toEqual([2, 75, 72, -10]);
  });

  it('separates chaos from the elemental weapon ranges and totals before rounding', () => {
    expect(craftWeaponDps({ weaponType: 'Crossbow', twoHanded: true, critChance: 5, reloadTime: 1,
      physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.5,
      elementalDamage: { Fire: [1, 3], Cold: [2, 4], Lightning: [1, 9], Chaos: [2, 6] },
    })).toEqual({ physical: 22.5, elemental: 15, chaos: 6, total: 43.5 });
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('offers localized pricing for high-impact materials in %s', locale => {
    const materials = new Map(getRoutePlannerEditableMaterials('Ring', ctx, locale).map(m => [m.id, m.label]));
    for (const id of ['FracturingOrb', 'DivineOrb', 'ChaosOrb', 'ExaltedOrb', 'OrbofAlchemy', 'CurrencyCorrupt',
      'ArchitectsOrb', 'VaalCultivationOrb', 'PerfectOrbofTransmutation', 'PerfectOrbofAugmentation', 'essence:corrupted']) {
      expect(materials.get(id)).toMatch(locale === 'en' ? /[a-z]/i : /[\u3400-\u9fff]/);
      expect(materials.get(id)).not.toBe(id);
    }
  });

  it('sorts spend by extended cost using solver fallbacks and custom prices', () => {
    const catalyst = ctx.meta.catalysts[0]!.id;
    const prices = { ...DEFAULT_CRAFT_PRICES, divineToExalt: 60,
      materials: { ...DEFAULT_CRAFT_PRICES.materials, ChaosOrb: 5, DivineOrb: 60 } };
    const result = computeCraftConsumptionSummary({ [catalyst]: 5, ChaosOrb: 10, DivineOrb: 1 }, prices, ctx);
    expect(result.totalEx).toBe(120);
    expect(result.totalDiv).toBe(2);
    expect(result.breakdown.map(row => row.costEx)).toEqual([60, 50, 10]);
    expect(computeCraftConsumptionSummary({ ChaosOrb: 10 }, { ...prices, divineToExalt: 0 }, ctx).totalDiv).toBe(0);
  });

  it('honors calc-resolved attrReqDex and local reduced attribute requirements without false shortfalls', () => {
    const bow = exportCraftingItemToCore(createBlankCraftingItem('Warmonger Bow', ctx));
    const build = {
      activeWeaponSet: 1 as const,
      equipped: { 'Weapon 1': 'w1' },
      items: { w1: { ...bow, explicits: ['20% reduced Attribute Requirements'] } },
    };
    expect(craftAttributeShortfalls(build, { str: 0, dex: 140, int: 0, attrReqStr: 0, attrReqDex: 130, attrReqInt: 0 }, {
      'Warmonger Bow': { req: { dex: 163 } },
    })).toEqual([]);
    expect(craftAttributeShortfalls(build, { str: 0, dex: 140, int: 0 }, {
      'Warmonger Bow': { req: { dex: 163 } },
    })).toEqual([]);
  });

  it('createGuidedBase preserves Serle and Thrud craft-rule runes for 4-suffix and destruction pre-fracture goals', () => {
    const start = createBlankCraftingItem('Warmonger Bow', ctx, { itemLevel: 82, rarity: 'RARE' });
    start.socketCount = 2;
    start.runes = ["Serle's Triumph", "Thrud's Might"];
    const goal = {
      baseName: 'Warmonger Bow',
      itemLevel: 82,
      startingItem: start,
      targets: [
        { side: 'S' as const, group: 'LocalIncreasedAttackSpeed', maxTierRank: 2 },
        { side: 'S' as const, group: 'LocalCriticalStrikeChance', maxTierRank: 2 },
        { side: 'S' as const, group: 'LocalCriticalStrikeMultiplier', maxTierRank: 2 },
        { side: 'S' as const, group: 'DestructionInfluenceElementalModifierEffect', maxTierRank: 2 },
      ],
    };
    const solved = solveCraftingRoutes(goal, ctx, DEFAULT_CRAFT_PRICES);
    expect(solved.feasible).toBe(true);
    const preFrac = solved.routes.find(r => r.strategyId === 'pre_fractured') ?? solved.routes[0]!;
    const guided = createGuidedBase(goal, preFrac, ctx);
    expect(guided).not.toBeNull();
    expect(guided!.runes).toEqual(["Serle's Triumph", "Thrud's Might"]);
  });
});

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { applyCraftAction, instantiateRolledMod, createFormulaStarterItem, POE2_CRAFT_FORMULA_RECIPES } from '@webpob/craft';
import type { CalcOutput } from '@webpob/core';
import { autoRollSummary, matchesTargets, runAutoRoll } from './CraftAutoRollBar';
import { writeCraftWorkbenchDraft } from '../../storage/craftStorage';
import { CraftCheckpointsBar, readCraftCheckpoints, writeCraftCheckpoints, checkpointDiff, cloneWorkbenchSnapshot, createCraftCheckpoint } from './CraftCheckpointsBar';
import { formatPoolDelta, poolStat, sameTarget, type PinnedTarget } from './CraftModPoolPanel';
import { CraftWorkbenchHeader } from './CraftWorkbenchHeader';
import { CraftPasteDialog, CraftQuickPasteBar, craftCodeFromLocation, draftHistoryToSnapshots } from './CraftingSimulatorTab';
import { resolveCraftPoolPreview } from '../../utils/poe2/desecrationUiHelpers';

describe('PoE 2 workbench and planner paste', () => {
  const valid = 'Item Class: Rings\nRarity: Rare\nDoom Band\nGold Ring\n--------\nItem Level: 84\n--------\n+35 to maximum Life';
  it.each([
    ['en', 'Shaper Item', 'This is a PoE 1 item. Please paste a PoE 2 item.'],
    ['zh-CN', '圣战者物品', '这是 PoE 1 装备。请粘贴 PoE 2 装备文本。'],
    ['zh-TW', '聖戰者物品', '這是 PoE 1 裝備。請貼上 PoE 2 裝備文字。'],
  ] as const)('invalidates the quick preview and rejects PoE 1 in both dialogs in %s', (locale, marker, notice) => {
    const rejected = valid + '\n--------\n' + marker;
    const actions = { locale, onClose: vi.fn(), onImport: vi.fn() };
    const quick = (text: string) => renderToStaticMarkup(createElement(CraftQuickPasteBar, {
      ...actions, preview: readQuickCraftPaste(text, locale, ctx)!,
    }));
    const before = quick(valid);
    expect(before).toContain('craft-quick-paste-import-btn');
    expect(before).toContain('craft-quick-paste-route-btn');
    const after = quick(rejected);
    expect(after).toContain(notice);
    expect(after).not.toMatch(/craft-quick-paste-(import|route)-btn|Doom Band/);
    const dialog = (pasteText: string) => renderToStaticMarkup(createElement(CraftPasteDialog, {
      ...actions, pasteText, onChange: vi.fn(),
    }));
    const html = dialog(rejected);
    expect(html).toContain('role="dialog"');
    expect(html).toContain(notice);
    expect(html).toMatch(/data-testid="craft-paste-confirm-btn"[^>]* disabled=/);
    expect(dialog(valid)).not.toMatch(/role="alert"| disabled=/);
    expect(extractReversePasteGoal(rejected, locale, ctx)).toEqual({ goal: null, error: notice });
    expect(extractReversePasteGoal(valid, locale, ctx)).toMatchObject({
      error: null, goal: { baseName: 'Gold Ring', itemLevel: 84, targets: [{ group: 'IncreasedLife' }] },
    });
  });
});

describe('PoE 2 workbench branches and pinned rolls', () => {
  function scenario() {
    const item = createBlankCraftingItem('Gold Ring', ctx, { itemLevel: 82 });
    const first = applyCraftAction(item, { kind: 'currency', id: 'OrbofTransmutation' }, [], ctx, () => 0);
    const affix = first.addedAffixes[0]!;
    const target: PinnedTarget = {
      side: affix.side, group: affix.group, representative: ctx.mods.find(mod => mod.id === affix.modId)!,
    };
    const miss = { ...target, modId: 'unavailable' };
    const options = { item, ctx, targets: [target], mode: 'any' as const, currency: 'OrbofTransmutation' as const,
      cap: 10 as const, omens: [] as string[] };
    return { options, target, miss, affix, magic: first.nextState };
  }

  it('restores a saved checkpoint alongside the Magic draft and Undo after Craft → Items → Craft', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    });
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', new EventTarget());
    try {
      const { magic, options } = scenario();
      const current = {
        craftState: magic, targetSlot: 'Ring 1' as const, consumption: { OrbofTransmutation: 1 },
        activeOmenIds: [], totalCostEx: 1, dpsDeltaPct: null,
      };
      const mount = () => renderToStaticMarkup(createElement(CraftCheckpointsBar, { current, locale: 'en', onRestore: vi.fn() }));
      expect(mount()).toContain('0/5');
      expect(mount()).toMatch(/<details [^>]*data-testid="craft-checkpoints"[^>]*>/);
      expect(mount()).not.toMatch(/<details [^>]* open/);
      expect(mount()).toContain('data-testid="craft-checkpoint-save"');
      const unmount = bindCraftDraftFlush(() => writeCraftWorkbenchDraft({
        ...current, historyPast: [options.item], selectedBaseName: magic.baseName, itemLevelInput: magic.itemLevel, craftLogs: [],
      }));
      const point = createCraftCheckpoint(current, 1, 'Magic checkpoint', 'en');
      writeCraftCheckpoints([point]);
      point.craftState.rarity = 'RARE';
      unmount();
      expect(data.has('webpob.craftCheckpoints.poe2.v1')).toBe(true);
      expect(mount()).toContain('1/5');
      expect(mount()).toMatch(/<details [^>]* open/);
      expect(mount()).toContain('Magic checkpoint');
      const draft = bootstrapWorkbench(ctx, null, 'Ring 1', undefined, () => 'Gold Ring');
      expect(draft.craftState).toEqual(magic);
      expect(draft.historyPast).toEqual([options.item]);
      expect(readCraftCheckpoints()[0]!.craftState.rarity).toBe('MAGIC');
      vi.stubGlobal('localStorage', undefined);
      writeCraftCheckpoints(Array(6).fill(point));
      const restored = readCraftCheckpoints();
      expect(restored).toHaveLength(5);
      restored[0]!.craftState.rarity = 'NORMAL';
      expect(readCraftCheckpoints()[0]!.craftState.rarity).toBe('RARE');
    } finally {
      vi.stubGlobal('localStorage', { setItem: vi.fn() });
      writeCraftCheckpoints([]);
      vi.unstubAllGlobals();
    }
  });

  it('stops on the first transmutation before spending an augmentation and leaves the branch intact', () => {
    const { options, target, miss, affix } = scenario();
    const result = runAutoRoll({ ...options, targets: [miss, target] }, () => 0);
    expect(result.reason).toBe('hit');
    expect(result.attempts).toBe(1);
    expect(result.consumed).toEqual({ OrbofTransmutation: 1 });
    expect(options.item.rarity).toBe('NORMAL');
    expect(result.item.rarity).toBe('MAGIC');
    expect(sameTarget(target, miss)).toBe(false);
    expect(matchesTargets(result.item, [target, miss], 'all')).toBe(false);
    expect(matchesTargets(result.item, [{ ...target, modId: affix.modId }], 'all')).toBe(true);
    expect(matchesTargets(result.item, [{ ...target, side: target.side === 'P' ? 'S' : 'P' }], 'any')).toBe(false);
    expect(runAutoRoll({ ...options, item: result.item }).attempts).toBe(0);
  });

  it('resumes a magic item with an augmentation and stops when all targets are present', () => {
    const { options, target, magic } = scenario();
    const second = applyCraftAction(magic, { kind: 'currency', id: 'OrbofAugmentation' }, [], ctx, () => 0);
    const affix = second.addedAffixes[0]!;
    const result = runAutoRoll({ ...options, item: magic, mode: 'all',
      targets: [target, { ...target, side: affix.side, group: affix.group, modId: affix.modId }] }, () => 0);
    expect(result.reason).toBe('hit');
    expect(result.consumed).toEqual({ OrbofAugmentation: 1 });
  });

  it.each(['OrbofTransmutation', 'GreaterOrbofTransmutation', 'PerfectOrbofTransmutation'] as const)(
    'caps complete %s cycles, accounting for both currencies', currency => {
      const { options, miss } = scenario();
      const result = runAutoRoll({ ...options, targets: [miss], currency }, () => 0);
      expect(result.reason).toBe('cap');
      expect(result.consumed).toEqual({ [currency]: 10, [currency.replace('Transmutation', 'Augmentation')]: 10 });
      expect(autoRollSummary(result, 28).en).toBe('Stopped at cap 10 without hit (28 Ex)');
    },
  );

  it('resets between Alchemy attempts, consumes a matching Omen once and rolls Chaos on the resulting rare', () => {
    const { options, miss } = scenario();
    const omen = ctx.meta.omens.find(o => o.alchemyMaxSide)!.id;
    const result = runAutoRoll({ ...options, currency: 'OrbofAlchemy', targets: [miss], omens: [omen] }, () => 0);
    expect(result.consumed).toEqual({ OrbofAlchemy: 10, [omen]: 1 });
    expect(result.remaining).toEqual([]);
    expect(result.item.prefixes.length + result.item.suffixes.length).toBe(4);
    for (const currency of ['ChaosOrb', 'GreaterChaosOrb', 'PerfectChaosOrb'] as const) {
      const chaos = runAutoRoll({ ...options, currency, targets: [miss], item: result.item }, () => 0);
      expect(chaos.consumed).toEqual({ [currency]: 10 });
      expect(chaos.reason).toBe('cap');
    }
  });

  it('does not spend on an invalid item, missing pins or an invalid cap', () => {
    const { options } = scenario();
    for (const input of [{ item: { ...options.item, corrupted: true } }, { targets: [] }, { cap: Infinity as 10 }]) {
      expect(runAutoRoll({ ...options, ...input })).toMatchObject({ attempts: 0, consumed: {}, reason: 'invalid' });
    }
  });

  it('compares checkpoint DPS to the current draft and handles missing calculations', () => {
    const { options } = scenario();
    const point = { id: 1, label: 'Gold', createdAt: 1, craftState: options.item, consumption: {}, activeOmenIds: [],
      targetSlot: 'Ring 1' as const, totalCostEx: 10, dpsDeltaPct: 50 };
    expect(checkpointDiff(point, { totalCostEx: 12, dpsDeltaPct: 25 }, 'en')).toBe('-2 Ex · DPS +20%');
    expect(checkpointDiff(point, { totalCostEx: 0, dpsDeltaPct: null }, 'en')).toBe('+10 Ex');
  });

  it('reads each build-value stat, including full DPS and uncapped resistances', () => {
    const out = { offence: { totalDps: 0, fullDps: 1, critChance: 6 }, defence: {
      effectiveHitPool: 2, life: 3, energyShield: 4, spirit: 5, fireResist: 7, coldResist: 8,
      lightningResist: 9, chaosResist: -10,
    } } as CalcOutput;
    expect(['dps', 'ehp', 'life', 'es', 'spirit', 'crit', 'fireRes', 'coldRes', 'lightRes', 'chaosRes']
      .map(stat => poolStat(out, stat))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, -10]);
    expect(formatPoolDelta(1.5, 50, 'en')).toBe('+1.5 (+3%)');
    expect(formatPoolDelta(3, 0, 'en')).toBe('+3');
  });

  it('accepts fragment and query craft codes while leaving unrelated imports alone', () => {
    expect(craftCodeFromLocation({ hash: '#craft=a_b-c', search: '?lang=en&craft=fallback' })).toBe('a_b-c');
    expect(craftCodeFromLocation({ hash: '#pob=build', search: '?lang=zh-TW&craft=abc' })).toBe('abc');
    expect(craftCodeFromLocation({ hash: '#pob=build', search: '?lang=en' })).toBeNull();
  });

  it('deep-clones checkpoints on save and restore, restores per-step undo spend, previews Regal on Magic starters, and shows dynamic recipe count in header', () => {
    const { magic } = scenario();
    const firstAffix = magic.prefixes[0] ?? magic.suffixes[0]!;
    firstAffix.rolls = [15];
    const point = createCraftCheckpoint({
      craftState: magic, consumption: { ChaosOrb: 2 }, targetSlot: 'Ring 1', activeOmenIds: ['OmenofWhittling'],
      totalCostEx: 5, dpsDeltaPct: 12,
    }, 1, 'Saved', 'en', 100);
    // Mutating the source roll/consumption/omens after saving must NOT mutate the checkpoint.
    firstAffix.rolls[0] = 999;
    const savedAffix = point.craftState.prefixes[0] ?? point.craftState.suffixes[0]!;
    expect(savedAffix.rolls[0]).toBe(15);
    const restored = cloneWorkbenchSnapshot(point);
    (restored.craftState.prefixes[0] ?? restored.craftState.suffixes[0]!).rolls[0] = 777;
    expect(savedAffix.rolls[0]).toBe(15);

    // Persisted historyMetaPast restores per-step consumption (e.g. 5 Chaos -> undo back to 1 Ex).
    const snaps = draftHistoryToSnapshots({
      historyPast: [magic, magic],
      historyMetaPast: [
        { consumption: { ExaltedOrb: 1 }, targetSlot: 'Ring 1', activeOmenIds: [] },
        { consumption: { ExaltedOrb: 1, ChaosOrb: 4 }, targetSlot: 'Ring 1', activeOmenIds: [] },
      ],
      consumption: { ExaltedOrb: 1, ChaosOrb: 5 },
      targetSlot: 'Ring 1',
      activeOmenIds: [],
    });
    expect(snaps[0]?.consumption).toEqual({ ExaltedOrb: 1 });
    expect(snaps[1]?.consumption).toEqual({ ExaltedOrb: 1, ChaosOrb: 4 });

    // Regal hover preview promotes full 1P+1S Magic starters to Rare so Regal pool weight is non-zero.
    for (const recipe of POE2_CRAFT_FORMULA_RECIPES.filter(r => r.starterRarity === 'MAGIC')) {
      const starter = createFormulaStarterItem(recipe, ctx);
      const preview = resolveCraftPoolPreview(starter, [], ctx, 'normal', 'ALL', 0, { rarityOverride: 'RARE', operation: 'regal' });
      expect(preview.report.totalWeight, recipe.id).toBeGreaterThan(0);
    }

    // Header formula book tooltip uses dynamic recipe count (22), never hardcoded 16.
    const headerHtml = renderToStaticMarkup(createElement(CraftWorkbenchHeader, {
      locale: 'en', canUndo: false, canRedo: false, saveOpen: false, savedCount: 0,
      onUndo: () => {}, onRedo: () => {}, onRoute: () => {}, onBook: () => {}, onSave: () => {},
      onPlans: () => {}, onGuide: () => {}, onPaste: () => {}, onCopy: () => {}, onImport: () => {},
    }));
    expect(headerHtml).toContain('data-testid="craft-paste-open-btn"');
    expect(headerHtml).not.toContain('data-testid="craft-my-plans-btn"');
    expect(headerHtml).toContain(`Browse ${POE2_CRAFT_FORMULA_RECIPES.length} PoE 2 1.0 formula guides`);
    expect(headerHtml).not.toContain('Browse 16 PoE 2 1.0 formula guides');
  });
});

describe('crafting base picker', () => {
  const source = readFileSync(new URL('./CraftingSimulatorTab.tsx', import.meta.url), 'utf8');
  const search = source.slice(source.indexOf('data-testid="craft-base-search-input"'), source.indexOf('placeholder={uniqueMode'));

  it('ignores IME candidate keys before handling Escape, arrows or Enter', () => {
    expect(search).toMatch(/onKeyDown=\{\(e\) => \{\s*if \(e\.nativeEvent\.isComposing \|\| e\.keyCode === 229\) return;/);
  });

  it('scrolls the highlighted option in the base list only during arrow navigation', () => {
    expect(source).toContain('ref={baseListRef} className="max-h-64 overflow-y-auto');
    const arrows = search.slice(search.indexOf("e.key === 'ArrowDown'"), search.indexOf("e.key === 'Enter'"));
    expect(arrows).toContain("e.key === 'ArrowUp'");
    expect(arrows).toContain('setBaseHighlightIdx(next)');
    expect(arrows).toContain("baseListRef.current?.children[next]?.scrollIntoView({ block: 'nearest' })");
    expect(source).toContain('onMouseMove={() => setBaseHighlightIdx(idx)}');
  });

  it('gives the slot selector a full row until the three-column xl breakpoint', () => {
    const slotBar = source.slice(source.indexOf('Slot + Base + ItemLevel Controls'), source.indexOf('data-testid="craft-slot-select"'));
    expect(slotBar).toContain('sm:grid-cols-[minmax(0,1fr)_auto]');
    expect(slotBar).toContain('sm:col-span-2 xl:col-auto');
    expect(slotBar).toContain('xl:grid-cols-[minmax(260px,1fr)_minmax(0,2fr)_auto]');
    expect(slotBar).not.toContain('lg:grid-cols-');
  });
});

describe('compact crafting workbench', () => {
  it('keeps the full disclaimer behind a visible localized summary', () => {
    const html = renderToStaticMarkup(createElement(CraftDisclaimer, { locale: 'zh-CN' }));
    expect(html).toMatch(/^<details data-testid="craft-experimental-disclaimer"[^>]*><summary[^>]*>.*实验性功能.*免责声明.*展开.*<\/summary><p/);
    expect(html).not.toMatch(/<details [^>]* open/);
  });

  it('renders grouped shelves with tags in icon mode', () => {
    const html = renderToStaticMarkup(createElement(CraftMaterialGroups<(typeof ctx.meta.currencies)[number]>, {
      testId: 'craft-currency-grid', labels: false, groups: groupCraftCurrencies(craftingCurrencies(ctx), 'zh-CN'),
      renderItem: cur => createElement('button', { key: cur.id }, cur.zh),
    }));
    expect(html).toMatch(/基础升阶.*点金石.*雕琢重洗.*品质打孔与腐化/);
    const omens = renderToStaticMarkup(createElement(CraftMaterialGroups<(typeof ctx.meta.omens)[number]>, {
      testId: 'craft-omen-grid', labels: false, groups: groupCraftOmens(ctx.meta.omens, 'zh-CN'),
      renderItem: omen => createElement('button', { key: omen.id }, getCompactOmenTag(omen, 'zh-CN')),
    }));
    expect(omens).toMatch(/崇高定向.*左旋·前.*混沌 \/ 剥离.*光明.*深渊渎灵.*精髓 \/ 重组 \/ 腐化/);
  });

  it('renders the tier selector and bounded numeric and slider inputs', () => {
    const item = createBlankCraftingItem('Gold Ring', ctx, { rarity: 'RARE', itemLevel: 82 });
    const tier = resolveCraftPoolPreview(item, [], ctx, 'normal', 'P', 0).report.prefixGroups
      .find(group => group.group === 'IncreasedLife')!.tiers[0]!;
    const affix = instantiateRolledMod(tier.mod, 'P', () => 0.5, { tierRank: 1 });
    const html = renderToStaticMarkup(createElement(AffixInlineEditor, {
      item: { ...item, prefixes: [affix] }, affix, ctx, locale: 'zh-TW', commit: vi.fn(),
    }));
    expect(html).toContain('craft-affix-tier-select');
    expect(html).toContain('T2');
    expect(html).toContain('craft-affix-roll-input-0');
    expect(html).toMatch(/type="range" min="120" max="139"/);
    expect(html).not.toMatch(/\[\w+\|/);
  });

  it('marks Route Planner and Reference Guide modals as aria-modal dialogs to block global Ctrl+Z leaks', () => {
    const guide = renderToStaticMarkup(createElement(CraftingReferenceModal, {
      open: true, onClose: vi.fn(), locale: 'en', ctx, activeOmenIds: [], onToggleOmen: vi.fn(),
    }));
    expect(guide).toMatch(/role="dialog"[^>]*aria-modal="true"[^>]*data-testid="craft-guide-modal"/);
    const planner = renderToStaticMarkup(createElement(CraftingRoutePlannerModal, {
      open: true, onClose: vi.fn(), locale: 'en', ctx,
      currentWorkbenchItem: createBlankCraftingItem('Gold Ring', ctx, { itemLevel: 82 }),
      onOpenFormulaBook: vi.fn(), onStartGuidedRoute: vi.fn(),
    }));
    expect(planner).toMatch(/role="dialog"[^>]*aria-modal="true"[^>]*data-testid="craft-route-planner-modal"/);
  });
});
