import { useEffect, useRef, useState } from 'react';
import { isMainHandWeaponSlot, isOffHandWeaponSlot, type Build } from '@webpob/core';
import { isSubSocketKey } from '../utils/itemSubSockets';
import { getSlotLabel, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { formatTradeCategoryLabel } from '../utils/itemTradeAffixQuery';
import {
  buildWeightedSumTradeQuery,
  computeSlotStatWeights,
  equippedTradeItem,
  type TradeSlot,
  OFFHAND_TRADE_CATEGORIES,
  slotTradeCategory,
  TRADE_SLOTS,
  type StatWeight,
  type TradeRealm,
  type WeightMode,
} from '../utils/tradeWeightedSum';

interface TradeOptions {
  mode: WeightMode;
  realm: TradeRealm;
  league: string;
  minSum: number;
  offhandCategory?: string;
  enabledOverrides: ReadonlyMap<string, boolean>;
}

interface TradeSession {
  sourceKey: string;
  targetKey: string;
  slot: TradeSlot;
  options: TradeOptions;
}

let lastTradeSession: TradeSession | undefined;

export function resetTradeWeightedModalSessionCache(): void {
  lastTradeSession = undefined;
}

function tradeTargetKey(build: Build, slot: TradeSlot): string {
  return `${build.id}::${build.game}::${slot}::${equippedTradeItem(build, slot)?.id ?? ''}`;
}

function defaultTradeOptions(realm: TradeRealm): TradeOptions {
  return { mode: 'dps', realm, league: '', minSum: 0, enabledOverrides: new Map() };
}

export function TradeWeightedSumModal({
  selectedSlot,
  onClose,
}: {
  selectedSlot: TradeSlot;
  onClose: () => void;
}) {
  const { build, calc, locale } = useWebPobStore();
  const slotOptions: TradeSlot[] = isSubSocketKey(selectedSlot) ? [selectedSlot, ...TRADE_SLOTS] : TRADE_SLOTS;
  const initialSlot = slotOptions.includes(selectedSlot) ? selectedSlot : 'Weapon 1';
  const sourceKey = tradeTargetKey(build, selectedSlot);
  const defaultRealm = locale === 'zh-CN' ? 'tencent' : 'intl';
  const [session, setSession] = useState<TradeSession>(() => {
    const previous = lastTradeSession?.sourceKey === sourceKey ? lastTradeSession : undefined;
    const slot = previous?.slot ?? initialSlot;
    const targetKey = tradeTargetKey(build, slot);
    const options = previous?.targetKey === targetKey ? previous.options : defaultTradeOptions(defaultRealm);
    return { sourceKey, targetKey, slot, options };
  });
  const { slot, options } = session;
  const { mode, realm, league, minSum, enabledOverrides } = options;
  const targetKey = tradeTargetKey(build, slot);
  const detectedCategory = slotTradeCategory(slot, equippedTradeItem(build, slot), build.game);
  const isWeaponSlot = isMainHandWeaponSlot(slot) || isOffHandWeaponSlot(slot);
  const categoryOptions = isOffHandWeaponSlot(slot)
    ? OFFHAND_TRADE_CATEGORIES.filter((c) => !c.game || c.game === build.game).map((c) => c.value)
    : ['weapon'];
  if (!categoryOptions.includes(detectedCategory)) categoryOptions.push(detectedCategory);
  const effectiveCategory = isWeaponSlot && options.offhandCategory && categoryOptions.includes(options.offhandCategory)
    ? options.offhandCategory
    : detectedCategory;
  const [computedWeights, setWeights] = useState<StatWeight[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  function resetTarget(nextSlot: TradeSlot) {
    setSession({
      sourceKey,
      targetKey: tradeTargetKey(build, nextSlot),
      slot: nextSlot,
      options: defaultTradeOptions(defaultRealm),
    });
    setBusy(true);
    setWeights([]);
    setError(false);
    setCopied(false);
  }
  if (session.sourceKey !== sourceKey) resetTarget(initialSlot);
  else if (session.targetKey !== targetKey) resetTarget(slot);

  function updateOptions(changes: Partial<TradeOptions>) {
    setSession(current => ({ ...current, options: { ...current.options, ...changes } }));
  }

  useEffect(() => {
    lastTradeSession = session;
  }, [session]);

  const text = (zh: string, en: string) => uiText(locale, zh, en);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'Tab') {
        const nodes = dialog.current?.querySelectorAll<HTMLElement>(
          'button, input, select, a[href], summary',
        );
        if (!nodes?.length) return;
        const first = nodes[0],
          last = nodes[nodes.length - 1];
        if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === dialog.current)
        ) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', key);
      previous?.focus();
    };
  }, [onClose]);
  useEffect(() => {
    let cancelled = false;
    setBusy(true);
    setError(false);
    setCopied(false);
    void computeSlotStatWeights(build, slot, calc, mode, undefined, effectiveCategory)
      .then((result) => {
        if (!cancelled) setWeights(result);
      })
      .catch(() => {
        if (!cancelled) {
          setWeights([]);
          setError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [build, calc, sourceKey, targetKey, slot, mode, effectiveCategory]);
  const weights = computedWeights.map(stat => ({
    ...stat, enabled: enabledOverrides.get(stat.statId) ?? stat.enabled,
  }));
  const query = buildWeightedSumTradeQuery({
    game: build.game,
    realm,
    slot,
    league,
    weights,
    minSum,
    itemCategory: effectiveCategory,
  });
  useEffect(() => setCopied(false), [query.queryJson]);
  const inputClass = 'min-w-0 w-full rounded border border-zinc-600 bg-zinc-900 p-2';
  return (
    <div
      className="fixed inset-0 z-[100] bg-black/75 flex items-center justify-center p-2 sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="trade-weighted-title"
        data-testid="trade-weighted-sum-modal"
        className="w-full max-w-full sm:max-w-2xl max-h-[95dvh] overflow-y-auto rounded-xl border border-zinc-600 bg-[#10131c] p-4 text-zinc-200 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id="trade-weighted-title" className="font-semibold text-amber-300">
            {locale === 'zh-TW' ? '智慧淘裝 (加權)' : text('智能淘装 (加权)', 'Trade (Weighted)')}
          </h2>
          <button onClick={onClose} aria-label={text('关闭', 'Close')} className="p-2">
            ×
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <label className="min-w-0">
            {text('装备槽位', 'Equipment slot')}
            <select
              className={inputClass}
              value={slot}
              onChange={(e) => {
                const nextSlot = e.target.value as TradeSlot;
                if (nextSlot !== slot) resetTarget(nextSlot);
              }}
            >
              {slotOptions.map((s) => (
                <option key={s} value={s}>
                  {getSlotLabel(locale, s)}
                </option>
              ))}
            </select>
          </label>
          {isWeaponSlot && (
            <label className="min-w-0">
              {isOffHandWeaponSlot(slot) ? text('副手类型', 'Offhand category') : text('武器类型', 'Weapon category')}
              <select
                data-testid="trade-weighted-offhand-category"
                className={inputClass}
                value={effectiveCategory}
                onChange={(e) => updateOptions({ offhandCategory: e.target.value })}
              >
                {categoryOptions.map((category) => (
                  <option key={category} value={category}>
                    {formatTradeCategoryLabel(category, locale)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="min-w-0">
            {text('市集区域', 'Trade realm')}
            <select
              className={inputClass}
              value={realm}
              onChange={(e) => updateOptions({ realm: e.target.value as TradeRealm })}
            >
              <option value="intl">
                {build.game === 'poe2' ? text('国际服（市集 2）', 'Trade2 Global') : text('国际服', 'Global')}
              </option>
              <option value="tencent">
                {build.game === 'poe2' ? text('腾讯国服（市集 2）', 'Tencent CN (Trade2)') : text('腾讯国服', 'Tencent CN')}
              </option>
            </select>
          </label>
          <label className="min-w-0">
            {text('赛季（留空自动匹配当前赛季）', 'League (blank = current)')}
            <input
              className={inputClass}
              value={league}
              placeholder={
                realm === 'tencent'
                  ? text('留空=当前赛季 / 填 永久', 'Blank = active / Standard (永久)')
                  : text('留空=当前赛季 / Standard', 'Blank = active / Standard')
              }
              onChange={(e) => updateOptions({ league: e.target.value })}
            />
          </label>
          <label className="min-w-0">
            {text('最低加权总和', 'Min Weight Sum')}
            <input
              className={inputClass}
              type="number"
              value={minSum}
              onChange={(e) => {
                setCopied(false);
                updateOptions({ minSum: Number(e.target.value) });
              }}
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['dps', 'ehp', 'balanced'] as const).map((m) => (
            <button
              key={m}
              data-testid={`trade-weighted-mode-${m}`}
              aria-pressed={mode === m}
              className={`rounded px-3 py-2 text-sm border ${mode === m ? 'border-amber-400 text-amber-300' : 'border-zinc-600'}`}
              onClick={() => updateOptions({ mode: m })}
            >
              {m === 'dps'
                ? text('进攻 DPS 优先', 'DPS')
                : m === 'ehp'
                  ? text('防御 EHP 优先', 'EHP')
                  : text('均衡权重', 'Balanced')}
            </button>
          ))}
        </div>
        {busy ? (
          <p role="status" className="animate-pulse">
            {text('正在计算边际收益…', 'Calculating marginal impact…')}
          </p>
        ) : (
          <div data-testid="trade-weighted-results" className="space-y-2">
            {!weights.length && (
              <p>
                {error
                  ? text('计算失败，请重试。', 'Calculation failed. Please retry.')
                  : text(
                      '此模式下没有正收益属性，请尝试其他模式或槽位。',
                      'No positive stat impact in this mode. Try another mode or slot.',
                    )}
              </p>
            )}
            {weights.map((s, i) => (
              <div
                key={s.statId}
                className="grid grid-cols-[auto_minmax(0,1fr)_5rem] items-center gap-2 border-b border-zinc-800 pb-2 text-sm"
              >
                <input
                  type="checkbox"
                  aria-label={locale === 'en' ? s.en : text(s.zh, s.en)}
                  checked={s.enabled}
                  onChange={(e) => {
                    setCopied(false);
                    const { checked } = e.target;
                    setSession(current => ({
                      ...current,
                      options: {
                        ...current.options,
                        enabledOverrides: new Map(current.options.enabledOverrides).set(s.statId, checked),
                      },
                    }));
                  }}
                />
                <div className="min-w-0 break-words">
                  {text(s.zh, s.en)}
                  <div className="text-[11px] text-emerald-400">
                    DPS {s.dpsPct >= 0 ? '+' : ''}{s.dpsPct.toFixed(3)}% / EHP {s.ehpPct >= 0 ? '+' : ''}{s.ehpPct.toFixed(3)}%
                  </div>
                </div>
                <input
                  aria-label={`${text(s.zh, s.en)} ${text('权重', 'weight')}`}
                  className={inputClass}
                  type="number"
                  min="0"
                  step="0.01"
                  value={s.weight}
                  onChange={(e) => {
                    setCopied(false);
                    setWeights((rows) =>
                      rows.map((r, n) => (n === i ? { ...r, weight: Number(e.target.value) } : r)),
                    );
                  }}
                />
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2 text-sm">
          <a
            data-testid="trade-weighted-open-btn"
            aria-disabled={busy || !query.activeStatCount}
            href={!busy && query.activeStatCount ? query.tradeUrl : undefined}
            target="_blank"
            rel="noreferrer"
            className="rounded bg-amber-600 px-3 py-2"
          >
            {text('打开市集', 'Open Official Trade')}
          </a>
          <button
            data-testid="trade-weighted-copy-btn"
            disabled={busy || !query.activeStatCount}
            className="rounded border border-zinc-600 px-3 py-2 disabled:opacity-40"
            onClick={() => {
              void navigator.clipboard
                .writeText(query.queryJson)
                .then(() => setCopied(true))
                .catch(() => setCopied(false));
            }}
          >
            {copied ? text('已复制', 'Copied') : text('复制查询 JSON', 'Copy Query JSON')}
          </button>
        </div>
        <details>
          <summary className="cursor-pointer text-sm">{text('查询 JSON 预览', 'Query JSON preview')}</summary>
          <pre className="whitespace-pre-wrap break-all text-xs mt-2">
            {JSON.stringify(JSON.parse(query.queryJson), null, 2)}
          </pre>
        </details>
      </div>
    </div>
  );
}
