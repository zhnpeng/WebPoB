import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  registerBaseItems,
  registerCraftMeta,
  registerItemMods,
  type CompactBaseItemsPayload,
  type CompactItemModsPayload,
  type CraftMetaPayload,
} from '@webpob/data';
import {
  buildCraftDataContext,
  createBlankCraftingItem,
  instantiateRolledMod,
  type CraftDataContext,
} from '@webpob/craft';
import {
  buildActiveOmensSummary,
  buildMaterialInspectorDetail,
  findWhittlingTargetAffixes,
  formatBoneTargetLabel,
  formatCatalystQualityLabel,
  formatEssenceTierLabel,
  formatItemClassLabel,
  formatRarityLabel,
  formatResistTypeLabel,
  getCurrencyBriefTag,
  getOmenTriggerAndBrief,
} from './craftingGuide';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../../public/data');

describe('PoE 2 1.0 Crafting Guide & Live Effect Inspector', () => {
  let ctx: CraftDataContext;

  beforeAll(() => {
    const bases = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-bases.json'), 'utf8')) as CompactBaseItemsPayload;
    const mods = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-item-mods.json'), 'utf8')) as CompactItemModsPayload;
    const meta = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-craft-meta.json'), 'utf8')) as CraftMetaPayload;
    registerBaseItems(bases);
    registerItemMods(mods);
    registerCraftMeta(meta);
    const built = buildCraftDataContext();
    if (!built) throw new Error('Failed to build CraftDataContext');
    ctx = built;
  });

  it('provides clean trilingual micro-labels for all currencies, omens, bones, catalysts, and fluxes without raw English leakage in Chinese', () => {
    expect(formatRarityLabel('NORMAL', 'zh-CN')).toContain('白装');
    expect(formatRarityLabel('RARE', 'zh-TW')).toContain('黃裝');
    expect(formatItemClassLabel('Wand', 'zh-CN')).toBe('法杖');
    expect(formatEssenceTierLabel('perfect', 'zh-CN')).toContain('完美');
    expect(formatBoneTargetLabel('weapon', 'zh-CN')).toContain('武器');
    expect(formatResistTypeLabel('chaos', 'zh-CN')).toContain('混沌抗性');

    for (const cat of ctx.meta.catalysts) {
      const zhLabel = formatCatalystQualityLabel(cat.qualityTag, 'zh-CN');
      const twLabel = formatCatalystQualityLabel(cat.qualityTag, 'zh-TW');
      expect(zhLabel).not.toBe(cat.qualityTag);
      expect(twLabel).not.toBe(cat.qualityTag);
    }

    for (const cur of ctx.meta.currencies) {
      expect(getCurrencyBriefTag(cur, 'zh-CN').length).toBeGreaterThan(0);
      expect(getCurrencyBriefTag(cur, 'en').length).toBeGreaterThan(0);
      expect(getCurrencyBriefTag(cur, 'zh-TW').length).toBeGreaterThan(0);
    }

    for (const omen of ctx.meta.omens) {
      const zhInfo = getOmenTriggerAndBrief(omen, 'zh-CN');
      const enInfo = getOmenTriggerAndBrief(omen, 'en');
      expect(zhInfo.triggerLabel.length).toBeGreaterThan(0);
      expect(zhInfo.briefEffect.length).toBeGreaterThan(0);
      expect(enInfo.triggerLabel.length).toBeGreaterThan(0);
      if (omen.id.includes('Sinistral')) {
        expect(zhInfo.briefEffect).toContain('前缀');
      }
      if (omen.id.includes('Dextral')) {
        expect(zhInfo.briefEffect).toContain('后缀');
      }
    }
  });

  it('localizes PoE 2 1.0 item classes including Trap, Quarterstaff, Shield, Flask, and Transcendent Limb across en/zh-CN/zh-TW', () => {
    const cases: Array<[itemClass: string, en: string, zh: string, zhTw: string]> = [
      ['Trap', 'Trap', '陷阱', '陷阱'],
      ['Quarterstaff', 'Quarterstaff', '细杖', '細杖'],
      ['Warstaff', 'Quarterstaff', '细杖', '細杖'],
      ['Shield', 'Shield', '盾牌', '盾牌'],
      ['Buckler', 'Buckler', '轻盾', '輕盾'],
      ['Flask', 'Flask', '药剂', '藥劑'],
      ['Transcendent Limb', 'Transcendent Limb', '超凡义肢', '超凡義肢'],
    ];
    for (const [cls, en, zh, zhTw] of cases) {
      expect(formatItemClassLabel(cls, 'en')).toBe(en);
      expect(formatItemClassLabel(cls, 'zh-CN')).toBe(zh);
      expect(formatItemClassLabel(cls, 'zh-TW')).toBe(zhTw);
    }
  });

  it('explains disabled reasons on unusable orbs and previews Omen synergies & Whittling lowest-level targets', () => {
    const wand = createBlankCraftingItem('Attuned Wand', ctx, {
      itemLevel: 82,
      rarity: 'NORMAL',
    });

    // Inspecting Fracturing Orb on a Normal item still returns full description + why it's disabled
    const disabledFracture = buildMaterialInspectorDetail(
      { kind: 'currency', id: 'FracturingOrb' },
      wand,
      [],
      ctx,
      'zh-CN',
    );
    expect(disabledFracture).not.toBeNull();
    expect(disabledFracture?.isValidAction).toBe(false);
    expect(disabledFracture?.description).toContain('分裂');
    expect(disabledFracture?.disabledReason).toContain('稀有');

    // Build a Rare wand with a low-level prefix (Lv.12..25), high-level prefix (Lv≥55), and even lower-level suffix (Lv<12)
    const lowPrefixMod = ctx.mods.find((m) => m.p === 'item' && m.t === 'P' && m.lv >= 12 && m.lv <= 25 && m.s.length > 0)!;
    const highPrefixMod = ctx.mods.find((m) => m.p === 'item' && m.t === 'P' && m.lv >= 55 && m.g !== lowPrefixMod.g)!;
    const veryLowSuffixMod = ctx.mods.find((m) => m.p === 'item' && m.t === 'S' && m.lv >= 1 && m.lv < lowPrefixMod.lv && m.s.length > 0)!;

    const rareWand = {
      ...wand,
      rarity: 'RARE' as const,
      prefixes: [
        instantiateRolledMod(lowPrefixMod, 'P', () => 0.5, { tierRank: 6 }),
        instantiateRolledMod(highPrefixMod, 'P', () => 0.5, { tierRank: 1 }),
      ],
      suffixes: [
        instantiateRolledMod(veryLowSuffixMod, 'S', () => 0.5, { tierRank: 7 }),
      ],
    };

    // Whittling alone targets the overall lowest-level affix (the very low suffix)
    const overallTargets = findWhittlingTargetAffixes(rareWand, ['OmenofWhittling'], ctx);
    expect(overallTargets).toHaveLength(1);
    expect(overallTargets[0]?.modId).toBe(veryLowSuffixMod.id);

    // Whittling + Sinistral Erasure locks Suffixes and targets only the lowest-level Prefix!
    const activeOmens = ['OmenofWhittling', 'OmenofSinistralErasure'];
    const prefixTargets = findWhittlingTargetAffixes(rareWand, activeOmens, ctx);
    expect(prefixTargets).toHaveLength(1);
    expect(prefixTargets[0]?.modId).toBe(lowPrefixMod.id);

    const chaosInspector = buildMaterialInspectorDetail(
      { kind: 'currency', id: 'PerfectChaosOrb' },
      rareWand,
      activeOmens,
      ctx,
      'zh-CN',
    );
    expect(chaosInspector?.isValidAction).toBe(true);
    expect(chaosInspector?.synergyText).toContain('削切之兆');
    expect(chaosInspector?.synergyText).toContain('左旋消抹之兆');
    expect(chaosInspector?.whittlingTargets?.[0]).toContain(`Lv.${lowPrefixMod.lv}`);

    const summary = buildActiveOmensSummary(activeOmens, rareWand, ctx, 'zh-CN');
    expect(summary.items).toHaveLength(2);
    expect(summary.whittlingTargets[0]).toContain(`Lv.${lowPrefixMod.lv}`);
  });
});
