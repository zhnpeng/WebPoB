import { useEffect, useMemo, useState } from 'react';
import { Gem, Plus, RefreshCw, Search, X } from 'lucide-react';
import type { EquipmentSlotId, Item } from '@webpob/core';
import { getPoe2RunesData, loadOfficialPoe2Runes } from '@webpob/data';
import { localizeStatLine, t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../../store/useWebPobStore';
import {
  addPoe2RuneToItem,
  filterPoe2RunesForItem,
  getItemPoe2Runes,
  getLocalizedPoe2RuneName,
  getPoe2RuneKindLabel,
  getPoe2SocketLimits,
  applyPoe2RunesToItem,
  fillPoe2Sockets,
  setPoe2SocketCount,
  resolveCanonicalPoe2RuneName,
  isPoe2RuneSocketableSlot,
  removePoe2RuneFromItem,
  replacePoe2RuneOnItem,
  resolvePoe2RuneEffectForItem,
  type Poe2RuneKind,
} from '../../utils/poe2/poe2RuneEditor';

interface Poe2RuneEditorPanelProps {
  slot: EquipmentSlotId;
  item: Item;
  onStatus?: (msg: { ok: boolean; text: string }) => void;
}

const KIND_FILTERS: ReadonlyArray<'ALL' | Poe2RuneKind> = ['ALL', 'Rune', 'SoulCore', 'Idol', 'AbyssalEye', 'CongealedMist'];

export function Poe2RuneEditorPanel({ slot, item, onStatus }: Poe2RuneEditorPanelProps) {
  const { locale, updateItem, treeRevision } = useWebPobStore();
  const [datasetRev, setDatasetRev] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [replaceIdx, setReplaceIdx] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'ALL' | Poe2RuneKind>('ALL');

  // Ensure the full 305-entry poe2-runes.json dataset is loaded on the main thread
  useEffect(() => {
    if (getPoe2RunesData()) return;
    let cancelled = false;
    void loadOfficialPoe2Runes('/data').then((loaded) => {
      if (!cancelled && loaded) setDatasetRev((v) => v + 1);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Reset picker target when switching item or slot
  useEffect(() => {
    setPickerOpen(false);
    setReplaceIdx(null);
    setSearch('');
  }, [slot, item.id]);

  const dataset = useMemo(() => {
    void datasetRev;
    return getPoe2RunesData();
  }, [datasetRev]);

  const socketedRunes = useMemo(() => getItemPoe2Runes(item), [item]);
  const { currentSockets, baseArtificerMax } = useMemo(
    () => getPoe2SocketLimits(slot, item),
    [slot, item, treeRevision],
  );

  const candidates = useMemo(
    () =>
      pickerOpen
        ? filterPoe2RunesForItem(slot, item, search, locale, dataset, kindFilter)
        : [],
    [pickerOpen, slot, item, search, locale, dataset, kindFilter],
  );

  if (!isPoe2RuneSocketableSlot(slot, item)) {
    return null;
  }

  const handleSelectRune = (canonicalName: string) => {
    const target = !item.sockets && currentSockets > 1 ? setPoe2SocketCount(item, slot, currentSockets) : item;
    const updated =
      replaceIdx !== null
        ? replacePoe2RuneOnItem(target, slot, replaceIdx, canonicalName, dataset)
        : addPoe2RuneToItem(target, slot, canonicalName, dataset);
    if (updated === target) return;
    updateItem(updated);
    const localized = getLocalizedPoe2RuneName(canonicalName, locale);
    onStatus?.({
      ok: true,
      text:
        replaceIdx !== null
          ? uiText(locale, `已替换符文插槽 #${replaceIdx + 1} 为 ${localized}`, `Replaced rune socket #${replaceIdx + 1} with ${localized}`)
          : uiText(locale, `已镶嵌 ${localized}`, `Socketed ${localized}`),
    });
    const filled = getItemPoe2Runes(updated).length;
    setPickerOpen(filled < getPoe2SocketLimits(slot, updated).currentSockets);
    setReplaceIdx(null);
  };

  const handleRemoveRune = (idx: number) => {
    const removedName = socketedRunes[idx] ?? '';
    const updated = removePoe2RuneFromItem(item, slot, idx, dataset);
    updateItem(updated);
    onStatus?.({
      ok: true,
      text: uiText(
        locale,
        `已移除 ${getLocalizedPoe2RuneName(removedName, locale)}`,
        `Removed ${getLocalizedPoe2RuneName(removedName, locale)}`,
      ),
    });
  };

  const canAddMore = socketedRunes.length < currentSockets;
  const punched = item.sockets || item.socketCount !== undefined ? currentSockets : socketedRunes.length;
  const punch = (count: number) => updateItem(setPoe2SocketCount(item, slot, count));
  const button = 'rounded border border-cyan-500/40 bg-cyan-500/10 px-2 py-1 text-[11px] text-cyan-100 hover:bg-cyan-500/25 disabled:opacity-40';
  const clear = () => {
    updateItem(applyPoe2RunesToItem(item, slot, [], dataset));
    setReplaceIdx(null);
    setPickerOpen(false);
  };
  const fill = (name: string, all: boolean) => {
    updateItem(fillPoe2Sockets(item, slot, name, all, dataset));
    setReplaceIdx(null);
    setPickerOpen(false);
  };

  return (
    <div
      data-testid="poe2-rune-editor"
      className="mt-3 rounded-md border border-cyan-500/35 bg-[#0a0f1a] p-3 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-cyan-300">
          <Gem className="w-3.5 h-3.5 shrink-0" />
          <span>{t(locale, 'socket.title')}</span>
          <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-cyan-500/15 border border-cyan-400/30 text-cyan-200">
            {socketedRunes.length}/{Math.max(currentSockets, socketedRunes.length)}
          </span>
        </div>
        {socketedRunes.length > 0 && <button type="button" className={button} onClick={clear}
          data-testid="poe2-rune-clear-all">{t(locale, 'socket.clear')}</button>}
        <button
          type="button"
          data-testid="poe2-rune-add-btn"
          disabled={!canAddMore}
          onClick={() => {
            setReplaceIdx(null);
            setPickerOpen((v) => !v);
          }}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold border transition ${
            canAddMore
              ? 'bg-cyan-500/20 hover:bg-cyan-500/30 border-cyan-400/50 text-cyan-100 cursor-pointer'
              : 'bg-zinc-900/60 border-zinc-700 text-zinc-500 cursor-not-allowed'
          }`}
        >
          <Plus className="w-3 h-3 shrink-0" />
          {uiText(locale, '镶嵌符文 / 灵魂核心', 'Socket Rune / Soul Core')}
        </button>
      </div>

      {baseArtificerMax > 0 && <div className="flex flex-wrap items-center gap-1.5">
        {Array.from({ length: currentSockets }, (_, idx) => (
          <button type="button" key={idx} className={button + (idx >= baseArtificerMax ? ' !border-rose-400 text-rose-200' : '')}
            aria-pressed={pickerOpen && idx === (replaceIdx ?? socketedRunes.length)}
            onClick={() => { setReplaceIdx(idx < socketedRunes.length ? idx : null); setPickerOpen(true); }}>
            {socketedRunes[idx] ? '●' : '○'} {t(locale, 'socket.slot')} {idx + 1}
          </button>
        ))}
        {punched < baseArtificerMax && <button type="button" className={button} onClick={() => punch(punched + 1)}>
          + {t(locale, 'socket.punch')}
        </button>}
        <button type="button" className={button} data-testid="poe2-artificer-max" disabled={currentSockets > baseArtificerMax}
          onClick={() => punch(baseArtificerMax)}>{t(locale, 'socket.max')}</button>
        {currentSockets < Math.min(6, baseArtificerMax + 2) && !item.sanctified &&
          <button type="button" className={button + ' !border-rose-400/50 !text-rose-200'} data-testid="poe2-vaal-socket"
            onClick={() => punch(Math.max(baseArtificerMax, currentSockets) + 1)}>{t(locale, 'socket.vaal')}</button>}
        {currentSockets > baseArtificerMax && <button type="button" className={button} disabled={!canAddMore}
          aria-label={t(locale, 'socket.remove')} title={t(locale, 'socket.remove')} onClick={() => punch(currentSockets - 1)}>−</button>}
      </div>}

      {/* Socketed Runes List */}
      {socketedRunes.length > 0 ? (
        <div className="space-y-1.5">
          {socketedRunes.map((runeName, idx) => {
            const eff = resolvePoe2RuneEffectForItem(runeName, slot, item, dataset);
            const localizedName = getLocalizedPoe2RuneName(runeName, locale);
            return (
              <div
                key={`${runeName}_${idx}`}
                data-testid={`poe2-rune-slot-${idx}`}
                className="rounded bg-[#111827] border border-cyan-500/25 px-2.5 py-1.5 flex items-start justify-between gap-2"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[10px] px-1 rounded bg-cyan-500/20 text-cyan-200 border border-cyan-400/35">
                      S{idx + 1}
                    </span>
                    <span className="text-xs font-semibold text-cyan-100 truncate">
                      {localizedName}
                    </span>
                    {eff && (
                      <span className="text-[10px] px-1 py-0.2 rounded bg-slate-800 border border-slate-700 text-slate-300">
                        {getPoe2RuneKindLabel(eff.kind, locale)}
                      </span>
                    )}
                  </div>
                  {eff && (eff.lines.length > 0 || eff.bonded.length > 0) ? (
                    <>
                      {eff.lines.length > 0 && (
                        <div className="text-[11px] text-sky-200/90 space-y-0.5">
                          {eff.lines.map((l, li) => (
                            <div key={li} className="break-words">
                              {localizeStatLine(l, locale, 'poe2')}
                            </div>
                          ))}
                        </div>
                      )}
                      {eff.bonded.length > 0 && (
                        <div className="text-[11px] text-cyan-300/85 space-y-0.5">
                          {eff.bonded.map((b, bi) => (
                            <div key={bi} className="break-words">
                              {uiText(locale, '羁绊', 'Bonded', '羈絆')}: {localizeStatLine(b, locale, 'poe2')}
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="text-[10px] text-zinc-500 italic">
                      {uiText(locale, '该槽位无直接词缀效果', 'No direct stat effect for this slot')}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {baseArtificerMax > 0 && <button
                    type="button"
                    onClick={() => {
                      setReplaceIdx(idx);
                      setPickerOpen(true);
                    }}
                    title={uiText(locale, '替换此符文', 'Replace this rune')}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-200 cursor-pointer"
                  >
                    <RefreshCw className="w-2.5 h-2.5" />
                    {uiText(locale, '替换', 'Swap')}
                  </button>}
                  <button
                    type="button"
                    data-testid={`poe2-rune-remove-${idx}`}
                    onClick={() => handleRemoveRune(idx)}
                    title={uiText(locale, '移除符文', 'Remove rune')}
                    className="p-0.5 text-zinc-400 hover:text-rose-400 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="text-[11px] text-zinc-400">
          {uiText(
            locale,
            `当前未镶嵌符文（可用插槽 ${currentSockets}，点击上方按钮添加）`,
            `No runes socketed (${currentSockets} available — click above to socket)`,
          )}
        </div>
      )}

      {/* Searchable Trilingual Rune / Soul Core Picker */}
      {pickerOpen && (
        <div
          data-testid="poe2-rune-picker"
          className="rounded border border-cyan-400/40 bg-[#0d1322] p-2.5 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[160px]">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                data-testid="poe2-rune-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={uiText(
                  locale,
                  '搜索符文 / 灵魂核心名称或词缀（如 火焰 / 沙漠 / 生命）...',
                  'Search rune / soul core or stat (e.g. Desert, Fire, Life)...',
                )}
                className="pob-input w-full rounded pl-7 pr-2 py-1 text-xs"
              />
            </div>
            <div className="flex items-center gap-1 flex-wrap">
              {KIND_FILTERS.map((kf) => (
                <button
                  key={kf}
                  type="button"
                  onClick={() => setKindFilter(kf)}
                  className={`px-1.5 py-0.5 rounded text-[10px] border cursor-pointer transition ${
                    kindFilter === kf
                      ? 'bg-cyan-500/25 border-cyan-400/60 text-cyan-100 font-semibold'
                      : 'bg-[#141b2d] border-[#263047] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {kf === 'ALL'
                    ? uiText(locale, '全部', 'All')
                    : getPoe2RuneKindLabel(kf, locale)}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setPickerOpen(false);
                  setReplaceIdx(null);
                }}
                className="p-0.5 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                aria-label={uiText(locale, '关闭选择器', 'Close picker')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="max-h-52 overflow-y-auto space-y-1 pr-1">
            {candidates.map((cand) => (
              <div key={cand.name} className="min-w-0">
              <button
                disabled={(cand.limit === 1 && socketedRunes.some((r, i) => i !== replaceIdx && resolveCanonicalPoe2RuneName(r, dataset) === cand.name)) ||
                  (cand.name === "Cadigan's Epiphany" && socketedRunes.length > (replaceIdx === null ? 0 : 1))}
                type="button"
                data-testid={`poe2-rune-option-${cand.name}`}
                onClick={() => handleSelectRune(cand.name)}
                className="disabled:opacity-40 w-full text-left rounded bg-[#12192a] hover:bg-[#1a243b] border border-[#24304a] hover:border-cyan-400/50 px-2.5 py-1.5 transition cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-cyan-200 truncate">
                    {locale === 'zh-TW' ? cand.nameZhTw : locale === 'zh-CN' ? cand.nameZh : cand.name}
                  </span>
                  <span className="text-[10px] px-1 rounded bg-slate-800/90 text-slate-300 shrink-0">
                    {getPoe2RuneKindLabel(cand.kind, locale)}
                    {cand.limit === 1 && <span className="ml-1 text-amber-300">{t(locale, 'socket.limit')}</span>}
                  </span>
                </div>
                {cand.lines.length > 0 && (
                  <div className="text-[11px] text-indigo-200/90 mt-0.5 break-words">
                    {cand.lines.map((l) => localizeStatLine(l, locale, 'poe2')).join(' · ')}
                  </div>
                )}
                {cand.bonded.length > 0 && (
                  <div className="text-[10px] text-cyan-300/80 mt-0.5 break-words">
                    {uiText(locale, '羁绊', 'Bonded', '羈絆')}: {cand.bonded.map((b) => localizeStatLine(b, locale, 'poe2')).join(' · ')}
                  </div>
                )}
              </button>
              {cand.limit !== 1 && currentSockets > 1 && <div className="flex flex-wrap gap-1 my-1">
                <button type="button" className={button} disabled={!canAddMore} onClick={() => fill(cand.name, false)}>{t(locale, 'socket.empty')}</button>
                <button type="button" className={button} onClick={() => fill(cand.name, true)}>{t(locale, 'socket.all')}</button>
              </div>}
              </div>
            ))}
            {candidates.length === 0 && (
              <div className="text-center text-xs text-zinc-500 py-3">
                {uiText(locale, '未找到适用于此部位的符文或灵魂核心', 'No matching runes or soul cores for this slot')}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
