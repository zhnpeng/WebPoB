import { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import type { Item } from '@webpob/core';
import { localizeStatLine, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { resolveLocalizedItemDisplay, type TradeRealm } from '../utils/itemDisplayName';
import {
  buildRareItemTradeQuery,
  computePresetMinValue,
  extractItemTradeAffixes,
  formatTradeCategoryLabel,
  inferItemTradeCategory,
  supportsRunicWard,
  type AffixMinPreset,
  type ExtractedTradeAffix,
  type TradeSlotOverride,
} from '../utils/itemTradeAffixQuery';

export function RareItemTradeModal({
  item,
  slotOverride,
  initialRealm,
  onRealmChange,
  onClose,
}: {
  item: Item;
  slotOverride?: TradeSlotOverride;
  initialRealm: TradeRealm;
  onRealmChange?: (realm: TradeRealm) => void;
  onClose: () => void;
}) {
  const { build, locale } = useWebPobStore();
  const [realm, setRealm] = useState<TradeRealm>(initialRealm);
  const [league, setLeague] = useState('');
  const [minWard, setMinWard] = useState('');
  const [restrictBaseType, setRestrictBaseType] = useState(true);
  const [preset, setPreset] = useState<AffixMinPreset>('80');
  const [affixes, setAffixes] = useState<ExtractedTradeAffix[]>(() =>
    extractItemTradeAffixes(item, build.game, '80', slotOverride),
  );
  const [copied, setCopied] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  const text = (zh: string, en: string, zhTw?: string) => uiText(locale, zh, en, zhTw);

  useEffect(() => {
    setAffixes(extractItemTradeAffixes(item, build.game, '80', slotOverride));
    setPreset('80');
    setMinWard('');
    setCopied(false);
  }, [item, build.game, slotOverride]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, [onClose]);

  const itemDisplay = useMemo(
    () => resolveLocalizedItemDisplay(item, locale, build.game),
    [item, locale, build.game],
  );
  const fallbackCategory = useMemo(
    () => inferItemTradeCategory(item, build.game, slotOverride),
    [item, build.game, slotOverride],
  );
  const fallbackCategoryLabel = useMemo(
    () => formatTradeCategoryLabel(fallbackCategory, locale),
    [fallbackCategory, locale],
  );

  const query = useMemo(
    () =>
      buildRareItemTradeQuery({
        item,
        game: build.game,
        realm,
        locale,
        league,
        affixes,
        restrictBaseType,
        minWard: minWard === '' ? undefined : Number(minWard),
        slotOverride,
      }),
    [item, build.game, realm, locale, league, affixes, restrictBaseType, minWard, slotOverride],
  );

  useEffect(() => {
    setCopied(false);
  }, [query.queryJson]);

  const applyPreset = (nextPreset: AffixMinPreset) => {
    setPreset(nextPreset);
    setAffixes((rows) =>
      rows.map((row) =>
        row.matched
          ? {
              ...row,
              minValue: row.isOptionOnly ? undefined : computePresetMinValue(row.rawValue, nextPreset),
            }
          : row,
      ),
    );
  };

  const handleRealmChange = (nextRealm: TradeRealm) => {
    setRealm(nextRealm);
    onRealmChange?.(nextRealm);
  };

  const matchedRows = affixes.filter((row) => row.matched);
  const unmatchedRows = affixes.filter((row) => !row.matched);

  const originBadge = (origin: ExtractedTradeAffix['origin']) => {
    if (origin === 'enchant') {
      return { label: text('附魔', 'Enchant', '附魔'), cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35' };
    }
    if (origin === 'desecrated') {
      return { label: text('渎灵', 'Desecrated', '褻瀆'), cls: 'bg-violet-500/15 text-violet-300 border-violet-500/35' };
    }
    if (origin === 'fractured') {
      return {
        label:
          build.game === 'poe2'
            ? text('破溃', 'Fractured', '分裂')
            : text('分裂', 'Fractured', '分裂'),
        cls: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/35',
      };
    }
    if (origin === 'implicit') {
      return {
        label: text('隐式', 'Implicit', '隱式'),
        cls: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
      };
    }
    if (origin === 'crafted') {
      return {
        label: text('工艺', 'Crafted', '工藝'),
        cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35',
      };
    }
    return {
      label: text('显式', 'Explicit', '顯式'),
      cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35',
    };
  };

  const inputClass =
    'min-w-0 w-full rounded border border-zinc-600 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-100';

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/75 flex items-center justify-center p-2 sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="rare-trade-modal-title"
        data-testid="rare-item-trade-modal"
        className="w-full max-w-full sm:max-w-2xl max-h-[92dvh] overflow-y-auto overflow-x-hidden rounded-xl border border-sky-500/40 bg-[#10131c] p-4 text-zinc-200 space-y-3 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-2 border-b border-zinc-800 pb-2.5">
          <div className="min-w-0">
            <h2
              id="rare-trade-modal-title"
              className="font-semibold text-sky-300 text-sm sm:text-base truncate"
            >
              {text('按当前词缀查市集', 'Search Trade with Item Affixes', '依當前詞綴查市集')}
            </h2>
            <div className="text-xs text-amber-200/90 truncate mt-0.5">
              {itemDisplay.listTitle}
              {itemDisplay.displayBase && itemDisplay.displayBase !== itemDisplay.listTitle
                ? ` · ${itemDisplay.displayBase}`
                : ''}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={text('关闭', 'Close', '關閉')}
            className="p-1.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Realm, League & Base/Category Scope */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          <label className="space-y-1">
            <span className="text-zinc-400">{text('市集区域', 'Trade Realm', '市集區域')}</span>
            <select
              data-testid="rare-trade-realm-select"
              className={inputClass}
              value={realm}
              onChange={(e) => handleRealmChange(e.target.value as TradeRealm)}
            >
              <option value="tencent">
                {build.game === 'poe2'
                  ? text('腾讯国服（市集 2 · 立即购买）', 'Tencent CN (Trade2 · Securable)', '騰訊國服（市集 2 · 立即購買）')
                  : text('腾讯国服（立即购买）', 'Tencent CN (Securable)', '騰訊國服（立即購買）')}
              </option>
              <option value="intl">
                {build.game === 'poe2'
                  ? text('国际服（市集 2）', 'Global (Trade2)', '國際服（市集 2）')
                  : text('国际服', 'Global', '國際服')}
              </option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-zinc-400">
              {text('赛季（留空自动匹配当前赛季）', 'League (blank = active)', '賽季（留空自動匹配當前賽季）')}
            </span>
            <input
              data-testid="rare-trade-league-input"
              className={inputClass}
              value={league}
              placeholder={
                realm === 'tencent'
                  ? text('留空=当前赛季 / 填 永久', 'Blank = active / Standard (永久)', '留空=當前賽季 / 填 永久')
                  : text('留空=当前赛季 / Standard', 'Blank = active / Standard', '留空=當前賽季 / Standard')
              }
              onChange={(e) => setLeague(e.target.value)}
            />
          </label>
          {supportsRunicWard(build.game, fallbackCategory) && (
            <label className="min-w-0 space-y-1">
              <span className="text-zinc-400">{text('最低符文结界', 'Min Runic Ward', '最低符文結界')}</span>
              <input
                data-testid="rare-trade-min-ward"
                className={inputClass}
                type="number"
                inputMode="numeric"
                min={0}
                value={minWard}
                onChange={event => setMinWard(event.target.value)}
              />
            </label>
          )}
        </div>

        {/* Base restriction toggle + min preset buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-[#0b0e16] px-3 py-2 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none min-w-0">
            <input
              type="checkbox"
              data-testid="rare-trade-restrict-base"
              checked={restrictBaseType}
              onChange={(e) => setRestrictBaseType(e.target.checked)}
              className="accent-sky-400"
            />
            <span className="text-zinc-200 truncate">
              {restrictBaseType && query.resolvedType
                ? text(
                    `限定同底材：${query.displayType ?? itemDisplay.displayBase}`,
                    `Same base: ${query.displayType ?? itemDisplay.displayBase}`,
                    `限定同底材：${query.displayType ?? itemDisplay.displayBase}`,
                  )
                : text(
                    `不限底材（按部位平替${fallbackCategoryLabel ? ` · ${fallbackCategoryLabel}` : ''}）`,
                    `Any base in slot${fallbackCategoryLabel ? ` (${fallbackCategoryLabel})` : ''}`,
                    `不限底材（按部位平替${fallbackCategoryLabel ? ` · ${fallbackCategoryLabel}` : ''}）`,
                  )}
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-zinc-400">
              {text('下限预设:', 'Min preset:', '下限預設:')}
            </span>
            {(
              [
                ['100', '100%'],
                ['80', text('80% (推荐)', '80% (Rec)', '80% (推薦)')],
                ['none', text('仅匹配词缀不限数值', 'Match only', '僅匹配詞綴不限數值')],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                data-testid={`rare-trade-preset-${key}`}
                aria-pressed={preset === key}
                onClick={() => applyPreset(key)}
                className={`px-2 py-1 rounded text-[11px] border cursor-pointer transition ${
                  preset === key
                    ? 'border-sky-400 bg-sky-500/20 text-sky-200 font-semibold'
                    : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Matched Affixes */}
        <div className="space-y-1.5" data-testid="rare-trade-affix-list">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>
              {text(
                `已匹配市集词缀（${matchedRows.length} 条）`,
                `Matched Trade Affixes (${matchedRows.length})`,
                `已匹配市集詞綴（${matchedRows.length} 條）`,
              )}
            </span>
            <span>{text('最小值', 'Min value', '最小值')}</span>
          </div>

          {matchedRows.length === 0 ? (
            <div className="rounded border border-zinc-800 bg-[#0b0e16] p-3 text-xs text-zinc-400">
              {text(
                '此装备暂无已验证匹配的市集词缀 ID，将按底材/部位直接搜索。',
                'No verified Trade stat IDs matched on this item; search will filter by base/category.',
                '此裝備暫無已驗證匹配的市集詞綴 ID，將依底材/部位直接搜尋。',
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              {matchedRows.map((row) => {
                const badge = originBadge(row.origin);
                const localizedLine = localizeStatLine(row.canonicalEn, locale, build.game);
                return (
                  <div
                    key={row.id}
                    data-testid="rare-trade-matched-row"
                    className={`grid grid-cols-[auto_minmax(0,1fr)_5.25rem] items-center gap-2 rounded border px-2.5 py-1.5 text-xs ${
                      row.enabled
                        ? 'border-zinc-700/80 bg-[#0d111b]'
                        : 'border-zinc-800/60 bg-[#090c13] opacity-60'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={row.enabled}
                      aria-label={localizedLine}
                      onChange={(e) =>
                        setAffixes((rows) =>
                          rows.map((r) => (r.id === row.id ? { ...r, enabled: e.target.checked } : r)),
                        )
                      }
                      className="accent-sky-400"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`inline-block rounded border px-1 py-0 text-[10px] shrink-0 ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                        <span className="min-w-0 text-zinc-100 break-words [overflow-wrap:anywhere]">{localizedLine}</span>
                      </div>
                      <div className="text-[10px] text-zinc-400 mt-0.5 truncate">
                        {locale === 'en' ? row.labelEn : text(row.labelZh ?? '', row.labelEn ?? '', row.labelZhTw)}
                        {row.rawValue !== undefined
                          ? ` · ${text('原值', 'Raw', '原值')} ${Number.isInteger(row.rawValue) ? row.rawValue : row.rawValue.toFixed(1)}`
                          : ''}
                      </div>
                    </div>
                    {row.isOptionOnly || row.rawValue === undefined ? (
                      <span className="min-w-0 rounded border border-sky-500/30 px-2 py-1 text-center text-[11px] text-sky-200">
                        {text('精准匹配', 'Exact', '精準匹配')}
                      </span>
                    ) : <input
                      type="number"
                      min={0}
                      step="any"
                      placeholder={text('不限', 'Any', '不限')}
                      aria-label={`${localizedLine} ${text('最小值', 'min', '最小值')}`}
                      disabled={!row.enabled}
                      value={row.minValue ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        const nextVal = raw === '' ? undefined : Math.max(0, Number(raw));
                        setAffixes((rows) =>
                          rows.map((r) =>
                            r.id === row.id
                              ? { ...r, minValue: Number.isFinite(nextVal as number) ? nextVal : undefined }
                              : r,
                          ),
                        );
                      }}
                      className="min-w-0 w-full rounded border border-zinc-600 bg-zinc-950 px-2 py-1 text-xs font-mono text-right text-sky-200 disabled:opacity-40"
                    />}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Unmatched Affixes (Safely excluded from Trade payload) */}
        {unmatchedRows.length > 0 && (
          <div className="space-y-1 pt-1" data-testid="rare-trade-unmatched-list">
            <div className="text-[11px] text-zinc-500">
              {text(
                `未加入筛选（${unmatchedRows.length} 条 · 为防止市集报错已自动跳过）`,
                `Excluded (${unmatchedRows.length} · skipped to avoid invalid Trade stat IDs)`,
                `未加入篩選（${unmatchedRows.length} 條 · 為防止市集報錯已自動跳過）`,
              )}
            </div>
            <div className="space-y-1">
              {unmatchedRows.map((row) => (
                <div
                  key={row.id}
                  className="flex items-center justify-between gap-2 rounded border border-zinc-800/70 bg-[#090b12] px-2.5 py-1 text-[11px] text-zinc-500"
                >
                  <span className="min-w-0 break-words">{localizeStatLine(row.canonicalEn, locale, build.game)}</span>
                  <span className="shrink-0 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-500">
                    {text('暂未匹配市集词缀 ID', 'No Trade stat ID', '暫未匹配市集詞綴 ID')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Action Buttons & JSON Preview */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-800 text-xs">
          <a
            data-testid="rare-trade-open-btn"
            href={query.tradeUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white font-semibold px-3 py-2 transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {text(
              `前往市集搜索 (${query.activeFilterCount} 条词缀)`,
              `Open Trade Search (${query.activeFilterCount} affixes)`,
              `前往市集搜尋 (${query.activeFilterCount} 條詞綴)`,
            )}
          </a>
          <button
            type="button"
            data-testid="rare-trade-copy-btn"
            onClick={() => {
              void navigator.clipboard
                .writeText(query.queryJson)
                .then(() => setCopied(true))
                .catch(() => setCopied(false));
            }}
            className="rounded border border-zinc-600 hover:border-zinc-400 px-3 py-2 text-zinc-200 cursor-pointer"
          >
            {copied
              ? text('已复制 JSON', 'Copied JSON', '已複製 JSON')
              : text('复制查询 JSON', 'Copy Query JSON', '複製查詢 JSON')}
          </button>
        </div>

        <details className="text-xs text-zinc-400">
          <summary className="cursor-pointer hover:text-zinc-200">
            {text('查询 JSON 预览', 'Query JSON Preview', '查詢 JSON 預覽')}
          </summary>
          <pre className="whitespace-pre-wrap break-all text-[11px] mt-2 rounded bg-[#080a10] border border-zinc-800 p-2 text-zinc-300">
            {JSON.stringify(query.payload, null, 2)}
          </pre>
        </details>
      </div>
    </div>
  );
}
