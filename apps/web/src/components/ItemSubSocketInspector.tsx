import { useMemo, useState, type ReactNode } from 'react';
import { ClipboardPaste, Diamond, Plus, Sparkles, X } from 'lucide-react';
import { getDisplayItemModEntries, type Item } from '@webpob/core';
import { parseItemText } from '@webpob/codec';
import { getSlotLabel, localizeStatLine, toTraditionalZh, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { buildItemTradeSearchUrl, resolveLocalizedItemDisplay, type TradeRealm } from '../utils/itemDisplayName';
import {
  ensureParentSocketsForSubSocket,
  instantiateSubSocketPresetJewel,
  listStashJewelsForSubSocket,
  requiredJewelBase,
  SUB_SOCKET_JEWEL_PRESETS,
  type ItemSubSocketInfo,
} from '../utils/itemSubSockets';
import { Poe2RestrictedSubSocketInspector } from './poe2/ItemSubSocketInspector';

export interface ItemSubSocketInspectorProps {
  subSocket: ItemSubSocketInfo;
  children?: ReactNode;
  parentItem?: Item;
  onClose: () => void;
  onStatus?: (msg: { ok: boolean; text: string }) => void;
}

export function ItemSubSocketInspector({ tradeRealm, onWeightedTrade, onRareTrade, ...props }: ItemSubSocketInspectorProps & {
  tradeRealm: TradeRealm;
  onWeightedTrade: () => void;
  onRareTrade: (item: Item) => void;
}) {
  const { build, locale } = useWebPobStore();
  const Inspector = build.game === 'poe2' && requiredJewelBase(props.parentItem)
    ? Poe2RestrictedSubSocketInspector : SharedItemSubSocketInspector;
  const jewel = props.subSocket.equippedItem;
  const button = 'rounded border border-sky-500/40 px-2 py-1 text-xs text-sky-200 hover:bg-sky-500/20';
  return (
    <Inspector {...props}>
      <div className="flex min-w-0 flex-wrap gap-2">
        <button type="button" data-testid="sub-socket-trade-weighted" className={button} onClick={onWeightedTrade}>
          {uiText(locale, '智能淘装 (加权)', 'Trade (Weighted)', '智慧淘裝 (加權)')}
        </button>
        {jewel && (jewel.rarity === 'RARE' || jewel.rarity === 'MAGIC' ? (
          <button type="button" data-testid="sub-socket-trade-affixes" className={button} onClick={() => onRareTrade(jewel)}>
            {uiText(locale, '搜索相似珠宝', 'Find similar jewels', '搜尋相似珠寶')}
          </button>
        ) : (
          <a href={buildItemTradeSearchUrl(jewel, build.game, { realm: tradeRealm })} target="_blank" rel="noreferrer" className={button}>
            {uiText(locale, '搜索珠宝', 'Search for jewel', '搜尋珠寶')}
          </a>
        ))}
      </div>
    </Inspector>
  );
}

function SharedItemSubSocketInspector({
  subSocket,
  children,
  parentItem,
  onClose,
  onStatus,
}: ItemSubSocketInspectorProps) {
  const { locale, build, addItem, updateItem, equipItem, unequipSlot } = useWebPobStore();
  const [pasteText, setPasteText] = useState('');

  const stashJewels = useMemo(
    () => listStashJewelsForSubSocket(build, subSocket.kind),
    [build, subSocket.kind],
  );

  const presets = useMemo(
    () =>
      SUB_SOCKET_JEWEL_PRESETS.filter(
        (p) => p.kind === subSocket.kind && (!p.game || p.game === build.game),
      ),
    [subSocket.kind, build.game],
  );

  const ensureParentSockets = () => {
    if (!parentItem) return;
    const synced = ensureParentSocketsForSubSocket(parentItem, subSocket.kind, subSocket.index, build.game);
    if (synced !== parentItem) {
      updateItem(synced);
    }
  };

  const handleEquipJewel = (jewel: Item, isNew = false) => {
    ensureParentSockets();
    if (isNew) {
      addItem(jewel, subSocket.slotKey);
    } else {
      equipItem(subSocket.slotKey, jewel.id);
    }
    const label = getSlotLabel(locale, subSocket.slotKey);
    const jName = resolveLocalizedItemDisplay(jewel, locale, build.game).listTitle;
    onStatus?.({
      ok: true,
      text: uiText(locale, `已镶嵌 ${jName} → ${label}`, `Socketed ${jName} → ${label}`),
    });
  };

  const handlePasteEquip = () => {
    const parsed = parseItemText(pasteText, undefined, build.game);
    if (!parsed) {
      onStatus?.({
        ok: false,
        text: uiText(locale, '无法解析粘贴的珠宝文本', 'Could not parse pasted jewel text'),
      });
      return;
    }
    handleEquipJewel(parsed, true);
    setPasteText('');
  };

  const displayJewelName = (j: Item) => resolveLocalizedItemDisplay(j, locale, build.game).listTitle;

  const displayJewelBase = (j: Item) => resolveLocalizedItemDisplay(j, locale, build.game).displayBase;

  const slotLabel = getSlotLabel(locale, subSocket.slotKey);
  const equipped = subSocket.equippedItem;

  return (
    <div
      data-testid="item-sub-socket-inspector"
      className="pob-panel rounded-lg p-4 border-emerald-500/40 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#252b3d] pb-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
            <Diamond className="w-3.5 h-3.5 shrink-0" />
            {slotLabel}
          </span>
          {subSocket.effectPct > 0 && (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-500/15 border border-emerald-400/40 text-emerald-200">
              {uiText(
                locale,
                `插槽珠宝效果 +${subSocket.effectPct}%`,
                `+${subSocket.effectPct}% Socketed Effect`,
              )}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {equipped && (
            <button
              type="button"
              data-testid="sub-socket-unequip-btn"
              onClick={() => {
                unequipSlot(subSocket.slotKey);
                onStatus?.({
                  ok: true,
                  text: uiText(locale, `已卸下 ${slotLabel}`, `Unequipped ${slotLabel}`),
                });
              }}
              className="px-2 py-0.5 rounded text-[11px] bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/40 text-rose-200 cursor-pointer"
            >
              {uiText(locale, '卸下珠宝', 'Unequip')}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={uiText(locale, '返回父装备', 'Back to parent item')}
            className="p-1 text-zinc-400 hover:text-zinc-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {children}
      {/* Currently Socketed Jewel Tooltip */}
      {equipped ? (
        <div className="rounded border border-emerald-500/35 bg-[#0b0e16] p-3 space-y-1.5">
          <div className="text-sm font-bold text-yellow-200">{displayJewelName(equipped)}</div>
          <div className="text-xs text-zinc-400">{displayJewelBase(equipped)}</div>
          {equipped.implicits.length > 0 && (
            <div className="border-t border-[#232838] pt-1.5 space-y-0.5 text-xs text-sky-300">
              {getDisplayItemModEntries(equipped.implicits, equipped.variant).map((entry, i) => (
                <div key={i}>{localizeStatLine(entry.text, locale, build.game)}</div>
              ))}
            </div>
          )}
          <div className="border-t border-[#232838] pt-1.5 space-y-0.5 text-xs text-indigo-200">
            {getDisplayItemModEntries(equipped.explicits, equipped.variant).map((entry, i) => (
              <div
                key={i}
                className={`flex items-center gap-1.5 flex-wrap ${
                  entry.isCrafted ? 'text-cyan-300' : entry.isFractured ? 'text-amber-300' : ''
                }`}
              >
                {entry.isCrafted && (
                  <span className="px-1 py-0.2 rounded text-[9px] font-semibold bg-cyan-500/20 border border-cyan-400/50 text-cyan-200 shrink-0">
                    {uiText(locale, '工艺', 'Crafted', '工藝')}
                  </span>
                )}
                <span>{localizeStatLine(entry.text, locale, build.game)}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="rounded border border-dashed border-[#2b344b] bg-[#0b0e15] py-3 px-3 text-xs text-zinc-400 text-center">
          {uiText(
            locale,
            '该装备插槽为空 — 可从下方快速镶嵌预设珠宝、已有珠宝或粘贴珠宝文本',
            'Empty sub-socket — equip a preset jewel, stash jewel, or paste jewel text below',
          )}
        </div>
      )}

      {/* Quick Preset Jewels */}
      {presets.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-emerald-300/90 flex items-center gap-1">
            <Sparkles className="w-3 h-3" />
            {subSocket.kind === 'abyssal'
              ? uiText(locale, '快速制作深渊珠宝', 'Quick Abyssal Jewels')
              : uiText(locale, '快速制作装备珠宝', 'Quick Equipment Jewels')}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                data-testid={`sub-socket-preset-${preset.id}`}
                onClick={() => handleEquipJewel(instantiateSubSocketPresetJewel(preset, locale), true)}
                className="text-left rounded bg-[#0f1420] hover:bg-[#172033] border border-[#253048] hover:border-emerald-400/50 p-2 transition cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-semibold text-yellow-200 truncate">
                    {locale === 'zh-TW'
                      ? toTraditionalZh(preset.nameZh)
                      : locale === 'zh-CN'
                        ? preset.nameZh
                        : preset.name}
                  </span>
                  <Plus className="w-3 h-3 text-emerald-300 shrink-0" />
                </div>
                <div className="text-[10px] text-zinc-400 truncate">
                  {locale === 'zh-TW'
                    ? toTraditionalZh(preset.baseNameZh)
                    : locale === 'zh-CN'
                      ? preset.baseNameZh
                      : preset.baseName}
                </div>
                <div className="text-[10px] text-indigo-200/80 line-clamp-2 mt-0.5">
                  {preset.explicits.slice(0, 2).map((l) => localizeStatLine(l, locale, build.game)).join(' · ')}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Existing Stash Jewels */}
      {stashJewels.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-zinc-300">
            {uiText(
              locale,
              `物品栏已有珠宝 (${stashJewels.length})`,
              `Stash Jewels (${stashJewels.length})`,
            )}
          </div>
          <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
            {stashJewels.map((j) => (
              <button
                key={j.id}
                type="button"
                onClick={() => handleEquipJewel(j, false)}
                className="text-left rounded bg-[#0d111a] hover:bg-[#161e2e] border border-[#242c40] hover:border-emerald-400/45 px-2 py-1.5 cursor-pointer transition"
              >
                <div className="text-xs font-semibold text-yellow-200 truncate">
                  {displayJewelName(j)}
                </div>
                <div className="text-[10px] text-zinc-400 truncate">{displayJewelBase(j)}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Paste Custom Jewel into Sub-Socket */}
      <div className="space-y-1.5 pt-1 border-t border-[#22283a]">
        <div className="text-[11px] text-zinc-400 flex items-center gap-1">
          <ClipboardPaste className="w-3 h-3" />
          {uiText(locale, '粘贴珠宝文本并直接镶嵌到此插槽', 'Paste jewel text to socket directly')}
        </div>
        <div className="flex flex-col sm:flex-row gap-1.5">
          <textarea
            rows={2}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={uiText(
              locale,
              '粘贴游戏内 Ctrl+C 深渊珠宝 / 珠宝文本...',
              'Paste Ctrl+C Abyssal Jewel / Jewel text...',
            )}
            className="pob-input flex-1 rounded p-1.5 text-xs font-mono min-w-0"
          />
          <button
            type="button"
            onClick={handlePasteEquip}
            disabled={!pasteText.trim()}
            className="px-2.5 py-1.5 rounded text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-200 cursor-pointer shrink-0 disabled:opacity-40"
          >
            {uiText(locale, '解析并镶嵌', 'Parse & Socket')}
          </button>
        </div>
      </div>
    </div>
  );
}
