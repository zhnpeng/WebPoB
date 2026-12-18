import { useMemo, useState } from 'react';
import { BookOpen, Check, Flame, Search, Sparkles, X } from 'lucide-react';
import type { Locale } from '@webpob/core';
import type { CraftDataContext } from '@webpob/craft';
import { uiText } from '@webpob/i18n';
import { CraftMaterialIcon } from './CraftMaterialIcon';
import {
  CRAFTING_SYSTEM_GUIDE_IDS,
  getCraftingSystemGuide,
  formatMarkKindLabel,
  formatCraftText,
  formatBoneTargetLabel,
  formatCatalystQualityLabel,
  formatResistTypeLabel,
  getCatalystDescription,
  getCurrencyBriefTag,
  getOmenTriggerAndBrief,
  type CraftingSystemGuideId,
} from '../../utils/poe2/craftingGuide';

const SYSTEM_GUIDE_ICONS: Record<CraftingSystemGuideId, readonly string[]> = {
  forgemark: ['ConquerorsReforgeWeaponHigh'],
  upgrading_forgemark: ['ConquerorsReforgeWeaponModTier'],
  bloodmark: ['ConquerorsReforgeKarui'],
  refined_catalysts: ['CurrencyJewelQualityLife'],
  alchemy_omens: ['OmenofSinistralAlchemy', 'OrbofAlchemy'],
  coronation_omens: ['OmenofSinistralCoronation', 'RegalOrb'],
  greater_annulment: ['OmenofGreaterAnnulment', 'OrbofAnnulment'],
  blessed: ['OmenoftheBlessed', 'DivineOrb'],
  sanctification: ['OmenofSanctification', 'DivineOrb'],
  putrefaction: ['OmenofPutrefaction'],
  corruption: ['OmenofCorruption', 'CurrencyCorrupt'],
  vaal: ['CurrencyCorrupt'],
  runeforging: ['ArtificersOrb'],
  desecration: ['AncientJawbone'],
  abyssal_lord: ['CurrencyCorruptedEssenceAbyss'],
  unstable_desecration: ['PreservedCranium'],
  minimum_modifier_level: ['PerfectExaltedOrb'],
};

type GuideSectionId = 'all' | 'currency' | 'omen' | 'advanced';

interface CraftingReferenceModalProps {
  open: boolean;
  onClose: () => void;
  locale: Locale;
  ctx: CraftDataContext;
  activeOmenIds: readonly string[];
  onToggleOmen: (omenId: string) => void;
}

export function CraftingReferenceModal({
  open,
  onClose,
  locale,
  ctx,
  activeOmenIds,
  onToggleOmen,
}: CraftingReferenceModalProps) {
  const [section, setSection] = useState<GuideSectionId>('all');
  const [query, setQuery] = useState('');

  const q = query.trim().toLowerCase();

  const filteredCurrencies = useMemo(() => {
    if (section !== 'all' && section !== 'currency') return [];
    return ctx.meta.currencies.filter((c) => {
      if (!q) return true;
      const hay = `${c.en} ${c.zh} ${c.zhTw} ${c.descEn} ${c.descZh} ${c.descZhTw} ${getCurrencyBriefTag(c, locale)}`.toLowerCase();
      return hay.includes(q);
    });
  }, [ctx.meta.currencies, section, q, locale]);

  const filteredOmens = useMemo(() => {
    if (section !== 'all' && section !== 'omen') return [];
    return ctx.meta.omens.filter((o) => {
      if (!q) return true;
      const info = getOmenTriggerAndBrief(o, locale);
      const hay = `${o.en} ${o.zh} ${o.zhTw} ${o.descEn} ${o.descZh} ${o.descZhTw} ${info.triggerLabel} ${info.briefEffect} ${info.proTip ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [ctx.meta.omens, section, q, locale]);

  const filteredBones = useMemo(() => {
    if (section !== 'all' && section !== 'advanced') return [];
    return ctx.meta.bones.filter((b) => {
      if (!q) return true;
      const hay = `${b.en} ${b.zh} ${b.zhTw} ${b.descEn} ${b.descZh} ${b.descZhTw} ${formatBoneTargetLabel(b.targetGroup, locale)}`.toLowerCase();
      return hay.includes(q);
    });
  }, [ctx.meta.bones, section, q, locale]);

  const filteredFluxes = useMemo(() => {
    if (section !== 'all' && section !== 'advanced') return [];
    return ctx.meta.fluxes.filter((f) => {
      if (!q) return true;
      const hay = `${f.en} ${f.zh} ${f.zhTw} ${f.descEn} ${f.descZh} ${f.descZhTw}`.toLowerCase();
      return hay.includes(q);
    });
  }, [ctx.meta.fluxes, section, q]);

  const filteredCatalysts = useMemo(() => {
    if (section !== 'all' && section !== 'advanced') return [];
    return ctx.meta.catalysts.filter((c) => {
      if (!q) return true;
      const hay = `${c.en} ${c.zh} ${c.zhTw} ${formatCatalystQualityLabel(c.qualityTag, locale)}`.toLowerCase();
      return hay.includes(q);
    });
  }, [ctx.meta.catalysts, section, q, locale]);

  const guides = (section === 'all' || section === 'advanced' || section === 'omen' || section === 'currency')
    ? CRAFTING_SYSTEM_GUIDE_IDS.map((id) => getCraftingSystemGuide(id, locale)).filter((guide) =>
      (!q || `${guide.title} ${guide.description} ${guide.hint}`.toLowerCase().includes(q)) &&
      (section !== 'currency' || ['vaal', 'minimum_modifier_level'].includes(guide.id)) &&
      (section !== 'omen' || ['alchemy_omens', 'coronation_omens', 'greater_annulment', 'blessed', 'sanctification', 'putrefaction', 'corruption'].includes(guide.id)))
    : [];
  const marks = (section === 'all' || section === 'advanced') ? (ctx.meta.marks ?? []).filter((mark) =>
    !q || `${mark.en} ${mark.zh} ${mark.zhTw} ${mark.descEn} ${mark.descZh} ${mark.descZhTw}`.toLowerCase().includes(q)) : [];

  if (!open) return null;

  const showEssenceRuleCard =
    (section === 'all' || section === 'advanced') &&
    (!q ||
      '精髓 essence 蓝升黄 藍升黃 完美 腐化 结晶 結晶 lesser greater perfect corrupted'.includes(q));

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2.5 sm:p-4"
      data-testid="craft-guide-modal"
      onClick={onClose}
    >
      <div
        className="pob-panel rounded-xl max-w-3xl w-full max-h-[88vh] flex flex-col border border-amber-500/40 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#252c40] flex items-center justify-between gap-2 bg-[#111522]">
          <div className="flex items-center gap-2 min-w-0">
            <BookOpen className="w-4 h-4 text-amber-400 shrink-0" />
            <h3 className="text-sm font-bold text-amber-200 truncate">
              {uiText(
                locale,
                '流放之路 2 1.0 通货、预兆与做装机制速查百科',
                'PoE 2 1.0 Currencies, Omens & Crafting Mechanics Guide',
                '流亡黯道 2 1.0 通貨、預兆與做裝機制速查百科',
              )}
            </h3>
          </div>
          <button
            type="button"
            data-testid="craft-guide-close-btn"
            onClick={onClose}
            className="p-1 rounded text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter Tabs & Search */}
        <div className="px-4 py-2.5 border-b border-[#22283a] bg-[#0e121c] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {([
                ['all', uiText(locale, '全部速查', 'All', '全部速查')],
                ['omen', uiText(locale, '预兆与组合技', 'Omens & Combos', '預兆與組合技')],
                ['currency', uiText(locale, '通货与阶级下限', 'Currencies & Tiers', '通貨與階級下限')],
                ['advanced', uiText(locale, '精髓 · 渎灵 · 催化/溶剂', 'Essence · Abyss · Flux', '精髓 · 褻瀆 · 催化/溶劑')],
              ] as const).map(([secId, label]) => (
                <button
                  key={secId}
                  type="button"
                  data-testid={`craft-guide-tab-${secId}`}
                  onClick={() => setSection(secId)}
                  className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer transition ${
                    section === secId
                      ? 'bg-amber-500/25 text-amber-200 border border-amber-400/50'
                      : 'bg-[#151a28] text-zinc-400 hover:text-zinc-200 border border-[#262d42]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="relative flex-1 min-w-[160px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={uiText(
                  locale,
                  '搜名称 / 效果（如：消减、前缀、阿曼娜姆）...',
                  'Search orb, omen, or effect...',
                  '搜名稱 / 效果（如：削切、前綴、阿曼娜姆）...',
                )}
                className="pob-input w-full rounded pl-8 pr-2.5 py-1 text-xs"
              />
            </div>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Mnemonic & Golden Combo Recipes Cheat-Sheet */}
          {(section === 'all' || section === 'omen') && !q && (
            <div className="rounded-lg border border-purple-500/40 bg-gradient-to-br from-purple-950/35 to-[#121624] p-3 space-y-2">
              <div className="font-bold text-purple-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-purple-300 shrink-0" />
                <span>
                  {uiText(
                    locale,
                    '三大必背口诀与高频毕业组合技',
                    '3 Core Mnemonics & Endgame Omen Combos',
                    '三大必背口訣與高頻畢業組合技',
                  )}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] text-zinc-200">
                <div className="rounded bg-black/25 border border-purple-400/20 p-2 space-y-1">
                  <div className="font-semibold text-amber-200 flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-0.5 shrink-0">
                      <CraftMaterialIcon materialId="OmenofSinistralExaltation" size={18} />
                      <CraftMaterialIcon materialId="OmenofDextralExaltation" size={18} />
                    </span>
                    <span>
                      {uiText(
                        locale,
                        '① 方向口诀：左旋 = 前缀，右旋 = 后缀',
                        '① Direction: Sinistral = Prefix, Dextral = Suffix',
                        '① 方向口訣：左旋 = 前綴，右旋 = 後綴',
                      )}
                    </span>
                  </div>
                  <div className="text-zinc-400">
                    {uiText(
                      locale,
                      '游戏内物品名称前缀在左、后缀在右：所有「左旋」预兆均只作用于前缀，「右旋」均只作用于后缀。',
                      'In PoE naming, Prefixes sit on the left and Suffixes on the right: Sinistral always targets Prefixes, Dextral always targets Suffixes.',
                      '遊戲內物品名稱前綴在左、後綴在右：所有「左旋」預兆均只作用於前綴，「右旋」均只作用於後綴。',
                    )}
                  </div>
                </div>
                <div className="rounded bg-black/25 border border-purple-400/20 p-2 space-y-1">
                  <div className="font-semibold text-sky-200 flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-0.5 shrink-0">
                      <CraftMaterialIcon materialId="OmenofWhittling" size={18} />
                      <CraftMaterialIcon materialId="PerfectChaosOrb" size={18} />
                    </span>
                    <span>
                      {uiText(
                        locale,
                        '② 精准修装：消减预兆 + 左/右旋消抹 + 高阶/完美混沌石',
                        '② Precision Repair: Whittling + Sinistral/Dextral Erasure + Chaos',
                        '② 精準修裝：削切預兆 + 左/右旋消抹 + 高階/完美混沌石',
                      )}
                    </span>
                  </div>
                  <div className="text-zinc-400">
                    {uiText(
                      locale,
                      '两个预兆可同时激活：既锁死另一侧完美词缀不动，又 100% 只拆目标侧需求等级（Lv.）最低的废词！',
                      'Both Omens stack: locks the opposite side completely AND deterministically removes only the lowest-level mod on the target side!',
                      '兩個預兆可同時啟用：既鎖死另一側完美詞綴不動，又 100% 只拆目標側需求等級（Lv.）最低的廢詞！',
                    )}
                  </div>
                </div>
                <div className="rounded bg-black/25 border border-purple-400/20 p-2 space-y-1">
                  <div className="font-semibold text-emerald-200 flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-0.5 shrink-0">
                      <CraftMaterialIcon materialId="OmenofLight" size={18} />
                      <CraftMaterialIcon materialId="OrbofAnnulment" size={18} />
                    </span>
                    <span>
                      {uiText(
                        locale,
                        '③ 深渊无损重做：光明预兆 + 剥离石',
                        '③ Safe Abyss Reset: Omen of Light + Orb of Annulment',
                        '③ 深淵無損重做：光明預兆 + 剝離石',
                      )}
                    </span>
                  </div>
                  <div className="text-zinc-400">
                    {uiText(
                      locale,
                      '灵魂之井三选一没出核心词缀？激活【光明预兆】点剥离石，只会精确擦除那条深渊渎灵词缀，随后可再次打入骸骨重抽。',
                      'Bad Well of Souls reveal? Omen of Light + Annulment removes ONLY the Desecrated mod with zero risk to your regular affixes.',
                      '靈魂之井三選一沒出核心詞綴？啟用【光明預兆】點剝離石，只會精確擦除那條深淵褻瀆詞綴，隨後可再次打入骸骨重抽。',
                    )}
                  </div>
                </div>
                <div className="rounded bg-black/25 border border-purple-400/20 p-2 space-y-1">
                  <div className="font-semibold text-cyan-200 flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-0.5 shrink-0">
                      <CraftMaterialIcon materialId="FleshCatalyst" size={18} />
                      <CraftMaterialIcon materialId="OmenofCatalysingExaltation" size={18} />
                      <CraftMaterialIcon materialId="PerfectExaltedOrb" size={18} />
                    </span>
                    <span>
                      {uiText(
                        locale,
                        '④ 饰品三联爆发：+20% 催化剂 + 催化崇高 + 左/右旋 + 强效崇高',
                        '④ Jewellery Triple Stack: +20% Catalyst + Catalysing + Sinistral/Dextral + Greater Exalt',
                        '④ 飾品三聯爆發：+20% 催化劑 + 催化崇高 + 左/右旋 + 強效崇高',
                      )}
                    </span>
                  </div>
                  <div className="text-zinc-400">
                    {uiText(
                      locale,
                      '三类崇高预兆分属不同维度（方向 / 数量 / 权重），可一次性同时触发，令完美崇高石以 3 倍标签权重连出 2 条 Lv≥50 词缀。',
                      'Direction, Count, and Weighting Exalt Omens are orthogonal—stack all three so 1 Perfect Exalted Orb rolls 2 Lv≥50 mods at 3.0x tag weight.',
                      '三類崇高預兆分屬不同維度（方向 / 數量 / 權重），可一次性同時觸發，令完美崇高石以 3 倍標籤權重連出 2 條 Lv≥50 詞綴。',
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {guides.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 min-w-0" data-testid="craft-guide-1-0-systems">
              {guides.map((guide) => (
                <article key={guide.id} data-testid={`craft-guide-system-${guide.id}`} className="min-w-0 rounded-lg border border-amber-500/25 bg-[#131826] p-2.5 space-y-1 break-words">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1 shrink-0">
                      {SYSTEM_GUIDE_ICONS[guide.id].map((iconId) => (
                        <CraftMaterialIcon key={iconId} materialId={iconId} size={20} />
                      ))}
                    </span>
                    <h4 className="font-bold text-amber-200 truncate">{guide.title}</h4>
                  </div>
                  <p className="text-zinc-200">{guide.description}</p>
                  <p className="text-sky-200/90">{guide.hint}</p>
                </article>
              ))}
            </div>
          )}
          {marks.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 min-w-0">
              {marks.map((mark) => (
                <article key={mark.id} className="min-w-0 rounded-lg border border-rose-400/30 bg-[#131826] p-2.5 space-y-1 break-words">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <CraftMaterialIcon materialId={mark.id} size={22} />
                      <h4 className="font-bold text-rose-200 truncate">{formatCraftText(locale === 'en' ? mark.en : locale === 'zh-TW' ? mark.zhTw : mark.zh, locale)}</h4>
                    </div>
                    <span className="text-[10px] text-amber-200 shrink-0">{formatMarkKindLabel(mark.kind, locale)}</span>
                  </div>
                  <p className="text-zinc-300">{formatCraftText(locale === 'en' ? mark.descEn : locale === 'zh-TW' ? mark.descZhTw : mark.descZh, locale)}</p>
                </article>
              ))}
            </div>
          )}

          {/* Omens Catalog */}
          {filteredOmens.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-bold text-purple-300 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5" />
                  {uiText(
                    locale,
                    `全部做装预兆详解（${filteredOmens.length}）— 点击右侧按钮可直接激活`,
                    `Crafting Omens (${filteredOmens.length}) — Click Toggle to activate directly`,
                    `全部做裝預兆詳解（${filteredOmens.length}）— 點擊右側按鈕可直接啟用`,
                  )}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {filteredOmens.map((omen) => {
                  const active = activeOmenIds.includes(omen.id);
                  const name = locale === 'en' ? omen.en : locale === 'zh-TW' ? omen.zhTw : omen.zh;
                  const desc = locale === 'en' ? omen.descEn : locale === 'zh-TW' ? omen.descZhTw : omen.descZh;
                  const info = getOmenTriggerAndBrief(omen, locale);
                  return (
                    <div
                      key={omen.id}
                      className={`rounded-lg border p-2.5 space-y-1.5 flex flex-col justify-between ${
                        active
                          ? 'bg-purple-950/35 border-purple-400/70'
                          : 'bg-[#131826] border-[#252d42]'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2 min-w-0">
                            <CraftMaterialIcon materialId={omen.id} size={22} />
                            <div className="min-w-0">
                              <div className="font-bold text-purple-100 break-words">{formatCraftText(name, locale)}</div>
                            <div className="flex flex-wrap items-center gap-1 mt-0.5">
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-amber-500/15 border border-amber-400/35 text-amber-200">
                                {uiText(locale, '触发：', 'Trigger: ', '觸發：')}
                                {info.triggerLabel}
                              </span>
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-sky-500/15 border border-sky-400/35 text-sky-200">
                                {info.briefEffect}
                              </span>
                            </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onToggleOmen(omen.id)}
                            className={`px-2 py-1 rounded text-[11px] font-semibold border shrink-0 cursor-pointer inline-flex items-center gap-1 ${
                              active
                                ? 'bg-purple-500/30 border-purple-300 text-purple-100'
                                : 'bg-[#1a2033] hover:bg-[#232b44] border-[#2f3854] text-zinc-300'
                            }`}
                          >
                            {active && <Check className="w-3 h-3" />}
                            <span>
                              {active
                                ? uiText(locale, '已激活', 'Active', '已啟用')
                                : uiText(locale, '激活', 'Toggle', '啟用')}
                            </span>
                          </button>
                        </div>
                        <div className="text-zinc-200 leading-relaxed">{formatCraftText(desc, locale)}</div>
                      </div>
                      {info.proTip && (
                        <div className="text-[11px] text-purple-200/85 bg-black/25 rounded px-2 py-1 border border-white/5">
                          💡 {info.proTip}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Currencies Catalog */}
          {filteredCurrencies.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-bold text-amber-200">
                {uiText(
                  locale,
                  `基础与高阶/完美通货效果一览（${filteredCurrencies.length}）`,
                  `Standard, Greater & Perfect Currencies (${filteredCurrencies.length})`,
                  `基礎與高階/完美通貨效果一覽（${filteredCurrencies.length}）`,
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {filteredCurrencies.map((cur) => {
                  const name = locale === 'en' ? cur.en : locale === 'zh-TW' ? cur.zhTw : cur.zh;
                  const desc = locale === 'en' ? cur.descEn : locale === 'zh-TW' ? cur.descZhTw : cur.descZh;
                  const brief = getCurrencyBriefTag(cur, locale);
                  return (
                    <div
                      key={cur.id}
                      className="rounded-lg border border-[#252d42] bg-[#131826] p-2.5 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <CraftMaterialIcon materialId={cur.id} size={22} />
                          <span
                            className={`font-bold ${
                              cur.tier === 'perfect'
                                ? 'text-amber-300'
                                : cur.tier === 'greater'
                                  ? 'text-sky-300'
                                  : 'text-zinc-100'
                            }`}
                          >
                            {formatCraftText(name, locale)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 min-w-0">
                          <span className="px-1.5 py-0.2 rounded text-[10px] bg-white/5 border border-white/10 text-zinc-300">
                            {brief}
                          </span>
                          {cur.minLevel > 0 && (
                            <span className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-amber-500/15 border border-amber-400/40 text-amber-200">
                              Lv≥{cur.minLevel}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-zinc-300 leading-relaxed">{formatCraftText(desc, locale)}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Essences Dual-Track Explanation */}
          {showEssenceRuleCard && (
            <div className="space-y-2">
              <div className="text-xs font-bold text-sky-200">
                {uiText(
                  locale,
                  '流放之路 2 精髓双轨机制（与 1 代完全不同！）',
                  'PoE 2 Dual-Track Essence Mechanics (Different from PoE 1!)',
                  '流亡黯道 2 精髓雙軌機制（與 1 代完全不同！）',
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <div className="rounded-lg border border-sky-500/35 bg-sky-950/20 p-2.5 space-y-1">
                  <div className="font-bold text-sky-200 flex items-center gap-2">
                    <CraftMaterialIcon materialId="CurrencyGreaterEssenceLife" size={20} />
                    <span>
                      {uiText(
                        locale,
                        '次级 / 普通 / 高阶精髓 → 只能点【魔法蓝装】',
                        'Lesser / Normal / Greater Essences → Magic Items Only',
                        '次級 / 普通 / 高階精髓 → 只能點【魔法藍裝】',
                      )}
                    </span>
                  </div>
                  <div className="text-zinc-300 leading-relaxed">
                    {uiText(
                      locale,
                      '相当于「必出指定词缀的富豪石」：将一件 1~2 词缀的魔法（蓝）物品升级为稀有（黄）物品，保留原有蓝装词缀并 100% 必出该精髓对应的词缀。',
                      'Acts as a deterministic Regal Orb: upgrades a 1–2 mod Magic item to a Rare item, keeping existing Magic mods and guaranteeing the Essence modifier.',
                      '相當於「必出指定詞綴的富豪石」：將一件 1~2 詞綴的魔法（藍）物品升級為稀有（黃）物品，保留原有藍裝詞綴並 100% 必出該精髓對應的詞綴。',
                    )}
                  </div>
                </div>
                <div className="rounded-lg border border-amber-500/35 bg-amber-950/20 p-2.5 space-y-1">
                  <div className="font-bold text-amber-200 flex items-center gap-2">
                    <span className="inline-flex items-center gap-0.5 shrink-0">
                      <CraftMaterialIcon materialId="CurrencyPerfectEssenceLife" size={20} />
                      <CraftMaterialIcon materialId="CurrencyCorruptedEssenceHorror" size={20} />
                    </span>
                    <span>
                      {uiText(
                        locale,
                        '完美 / 腐化精髓 → 只能点【稀有黄装】（可配结晶预兆）',
                        'Perfect / Corrupted Essences → Rare Items Only (+ Crystallisation)',
                        '完美 / 腐化精髓 → 只能點【稀有黃裝】（可配結晶預兆）',
                      )}
                    </span>
                  </div>
                  <div className="text-zinc-300 leading-relaxed">
                    {uiText(
                      locale,
                      '相当于「定向混沌置换」：随机移除黄装上 1 条非破溃词缀并植入 T0/专属精髓词缀。激活【左旋结晶预兆】或【右旋结晶预兆】可限定只移除前缀或只移除后缀！',
                      'Removes 1 random non-fractured mod on a Rare item and implants the Perfect/Corrupted Essence mod. Pair with Sinistral/Dextral Crystallisation to restrict removal to Prefix or Suffix!',
                      '相當於「定向混沌置換」：隨機移除黃裝上 1 條非分裂詞綴並植入 T0/專屬精髓詞綴。啟用【左旋結晶預兆】或【右旋結晶預兆】可限定只移除前綴或只移除後綴！',
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Abyssal Bones */}
          {filteredBones.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-bold text-emerald-300">
                {uiText(
                  locale,
                  `深渊渎灵骸骨与灵魂之井（${filteredBones.length}）`,
                  `Abyssal Desecration Bones (${filteredBones.length})`,
                  `深淵褻瀆骸骨與靈魂之井（${filteredBones.length}）`,
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {filteredBones.map((bone) => {
                  const name = locale === 'en' ? bone.en : locale === 'zh-TW' ? bone.zhTw : bone.zh;
                  const desc = locale === 'en' ? bone.descEn : locale === 'zh-TW' ? bone.descZhTw : bone.descZh;
                  return (
                    <div
                      key={bone.id}
                      className="rounded-lg border border-emerald-500/30 bg-[#101e19] p-2.5 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <CraftMaterialIcon materialId={bone.id} size={20} />
                          <span className="font-bold text-emerald-200">{formatCraftText(name, locale)}</span>
                        </div>
                        <span className="px-1.5 py-0.2 rounded text-[10px] bg-emerald-500/15 border border-emerald-400/35 text-emerald-200">
                          {formatBoneTargetLabel(bone.targetGroup, locale)}
                          {bone.minLevel > 0 ? ` · Lv≥${bone.minLevel}` : bone.maxItemLevel ? ` · iLvl≤${bone.maxItemLevel}` : ''}
                        </span>
                      </div>
                      <div className="text-zinc-300">{formatCraftText(desc, locale)}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Fluxes & Catalysts */}
          {(filteredFluxes.length > 0 || filteredCatalysts.length > 0) && (
            <div className="space-y-2">
              <div className="text-xs font-bold text-cyan-200">
                {uiText(
                  locale,
                  '抗性转换溶剂与饰品 / 精炼催化剂',
                  'Resistance Fluxes & Jewellery / Refined Catalysts',
                  '抗性轉換溶劑與飾品 / 精煉催化劑',
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {filteredFluxes.map((fl) => {
                  const name = locale === 'en' ? fl.en : locale === 'zh-TW' ? fl.zhTw : fl.zh;
                  const desc = locale === 'en' ? fl.descEn : locale === 'zh-TW' ? fl.descZhTw : fl.descZh;
                  return (
                    <div
                      key={fl.id}
                      className="rounded-lg border border-indigo-400/35 bg-indigo-950/25 p-2.5 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <CraftMaterialIcon materialId={fl.id} size={20} />
                          <span className="font-bold text-indigo-200">{formatCraftText(name, locale)}</span>
                        </div>
                        <span className="px-1.5 py-0.2 rounded text-[10px] bg-indigo-500/20 border border-indigo-400/35 text-indigo-200">
                          {formatResistTypeLabel(fl.targetResist, locale)}
                        </span>
                      </div>
                      <div className="text-zinc-300">{formatCraftText(desc, locale)}</div>
                    </div>
                  );
                })}
                {filteredCatalysts.map((cat) => {
                  const name = locale === 'en' ? cat.en : locale === 'zh-TW' ? cat.zhTw : cat.zh;
                  return (
                    <div
                      key={cat.id}
                      className="rounded-lg border border-cyan-500/25 bg-[#121a26] p-2.5 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <CraftMaterialIcon materialId={cat.id} size={20} />
                          <span className="font-bold text-cyan-200">{formatCraftText(name, locale)}</span>
                        </div>
                        <span className="px-1.5 py-0.2 rounded text-[10px] bg-cyan-500/15 border border-cyan-400/35 text-cyan-200">
                          {formatCatalystQualityLabel(cat.qualityTag, locale)}
                        </span>
                      </div>
                      <div className="text-zinc-300">{getCatalystDescription(cat, locale)}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
