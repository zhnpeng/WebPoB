import { useEffect, useMemo, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import type { Item, Locale } from '@webpob/core';
import { getBaseItemStats, loadOfficialCraftMods, loadOfficialUniques } from '@webpob/data';
import { localizeStatLine, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../../store/useWebPobStore';
import { localizedVariantCaption, resolveLocalizedItemDisplay } from '../../utils/itemDisplayName';
import {
  clampRollPct,
  extractPoe1Influences,
  formatPoe1Sockets,
  getCatalystLabel,
  getPoe1InfluenceLabel,
  getPoe1MaxSocketCount,
  isCatalystSlot,
  isPoe1InfluenceableSlot,
  isPoe1QualityEditableSlot,
  localizeWorkbenchPreview,
  parsePoe1Sockets,
  POE1_INFLUENCES,
  templateHasRollRange,
  WORKBENCH_CATALYSTS,
  type ActiveCorruptedImplicit,
  type Poe1InfluenceId,
  type Poe1SocketColor,
  type WorkbenchSlotId,
} from '../../utils/rareWorkbench';
import {
  applyPoe1UniqueVariant,
  extractPoe1UniqueRolls,
  getPoe1UniqueCorruptedChoices,
  savePoe1UniqueItem,
  type Poe1UniqueRollRow,
} from '../../utils/poe1/poe1UniqueWorkbench';

const btnClass =
  'rounded border border-orange-400/35 bg-orange-400/5 px-2 py-1 text-orange-100 hover:bg-orange-400/15 aria-pressed:border-orange-300 aria-pressed:bg-orange-400/25 disabled:opacity-40 cursor-pointer';
const fieldClass = 'pob-input w-full min-w-0 max-w-full rounded p-1.5 text-xs';
const sectionClass = 'space-y-2 border-t border-zinc-700/70 pt-3 min-w-0';
const groupClass = 'flex flex-wrap items-center gap-1.5 min-w-0';

const SOCKET_COLOR_CYCLE: readonly Poe1SocketColor[] = ['R', 'G', 'B', 'W', 'A'];
const SOCKET_COLOR_STYLES: Record<Poe1SocketColor, string> = {
  R: 'bg-rose-600/35 border-rose-400 text-rose-100',
  G: 'bg-emerald-600/35 border-emerald-400 text-emerald-100',
  B: 'bg-sky-600/35 border-sky-400 text-sky-100',
  W: 'bg-zinc-200/25 border-zinc-200 text-white',
  A: 'bg-zinc-900 border-emerald-300 text-emerald-200',
};

function RollSlider({
  label,
  value,
  min = 0,
  max = 100,
  unit = '%',
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block min-w-0 text-indigo-100">
      <div className="flex items-start justify-between gap-2 min-w-0">
        <span className="min-w-0 break-words">{label}</span>
        <span className="shrink-0 font-mono text-orange-200">
          {Math.round(value)}
          {unit}
        </span>
      </div>
      <input
        className="block w-full min-w-0 accent-orange-400"
        type="range"
        min={min}
        max={max}
        value={Math.round(value)}
        onChange={(event) => onChange(event.target.valueAsNumber)}
      />
    </label>
  );
}

export function Poe1UniqueWorkbenchPanel({
  item,
  slot,
  onAnoint,
}: {
  item: Item;
  slot: WorkbenchSlotId;
  onAnoint?: () => void;
}) {
  const { locale, updateItem } = useWebPobStore();
  const text = (zh: string, en: string, tw: string) => uiText(locale, zh, en, tw);
  const [corruptSearch, setCorruptSearch] = useState('');
  const [rev, setRev] = useState(0);

  useEffect(() => {
    let active = true;
    void Promise.allSettled([loadOfficialUniques('poe1'), loadOfficialCraftMods('poe1')]).then(() => {
      if (active) setRev((v) => v + 1);
    });
    return () => {
      active = false;
    };
  }, []);

  const baseEntry = getBaseItemStats(item.baseName, 0, 'poe1');
  const { rows, corruptedImplicits, variantState: variants } = useMemo(
    () => extractPoe1UniqueRolls(item, slot),
    [item, slot, rev],
  );
  const devotion = variants?.devotion;
  const showQuality = isPoe1QualityEditableSlot(slot, item.baseName, baseEntry);
  const showCatalyst = isCatalystSlot(slot, 'poe1');
  const showInfluences = isPoe1InfluenceableSlot(slot);
  const maxSockets = getPoe1MaxSocketCount(slot, item.baseName, baseEntry, item);
  const socketNodes = useMemo(() => parsePoe1Sockets(item.sockets), [item.sockets]);
  const influences = useMemo(() => extractPoe1Influences(item.rawText), [item.rawText]);
  const corruptChoices = useMemo(
    () => getPoe1UniqueCorruptedChoices(item, slot, corruptSearch, locale),
    [item, slot, corruptSearch, locale, rev],
  );
  const allCorruptChoices = useMemo(
    () => getPoe1UniqueCorruptedChoices(item, slot, '', locale),
    [item, slot, locale, rev],
  );
  const visibleCorruptIds = useMemo(
    () => new Set(corruptChoices.map((fam) => fam.id)),
    [corruptChoices],
  );
  const divineRows = rows.filter((r) => r.roll !== undefined && !r.corruptedImplicit);

  const commit = (patch: Parameters<typeof savePoe1UniqueItem>[1]) => {
    updateItem(savePoe1UniqueItem(item, { slot, rows, corruptedImplicits, ...patch }));
  };

  const updateRowRoll = (targetRow: Poe1UniqueRollRow, nextRoll: number) => {
    const clamped = clampRollPct(nextRoll);
    commit({
      rows: rows.map((row) => (row === targetRow ? { ...row, roll: clamped } : row)),
    });
  };

  const setAllDivineRolls = (roll: number) => {
    const clamped = clampRollPct(roll);
    commit({
      rows: rows.map((row) =>
        row.roll !== undefined && !row.corruptedImplicit ? { ...row, roll: clamped } : row,
      ),
    });
  };

  const toggleInfluence = (inf: Poe1InfluenceId) => {
    const next = influences.includes(inf)
      ? influences.filter((entry) => entry !== inf)
      : influences.length >= 2
        ? [...influences.slice(1), inf]
        : [...influences, inf];
    commit({ influences: next });
  };

  const setCorruptedSlot = (index: 0 | 1, familyId: string) => {
    const nextList: ActiveCorruptedImplicit[] = [...corruptedImplicits];
    if (!familyId) {
      nextList.splice(index, 1);
    } else {
      const fam = allCorruptChoices.find((f) => f.id === familyId);
      const tier = fam?.tiers[0];
      if (!fam || !tier) return;
      const entry: ActiveCorruptedImplicit = {
        familyId: fam.id,
        tierId: tier.id,
        group: fam.group,
        template: tier.template,
        tags: fam.modTags,
        roll: 50,
        ilvl: tier.ilvl,
      };
      if (index < nextList.length) nextList[index] = entry;
      else nextList.push(entry);
    }
    commit({
      corrupted: nextList.length > 0 ? true : item.corrupted,
      corruptedImplicits: nextList.slice(0, 2),
    });
  };

  const updateCorruptedTier = (index: number, tierId: string) => {
    const current = corruptedImplicits[index];
    if (!current) return;
    const fam = allCorruptChoices.find((f) => f.id === current.familyId);
    const tier = fam?.tiers.find((t) => t.id === tierId);
    if (!tier) return;
    commit({
      corruptedImplicits: corruptedImplicits.map((ci, i) =>
        i === index ? { ...ci, tierId: tier.id, template: tier.template, ilvl: tier.ilvl, roll: 50 } : ci,
      ),
    });
  };

  const updateCorruptedRoll = (index: number, roll: number) => {
    const clamped = clampRollPct(roll);
    commit({
      corruptedImplicits: corruptedImplicits.map((ci, i) =>
        i === index ? { ...ci, roll: clamped } : ci,
      ),
    });
  };

  const updateSockets = (nodes: ReturnType<typeof parsePoe1Sockets>) => {
    commit({ sockets: formatPoe1Sockets(nodes.slice(0, maxSockets)) });
  };

  return (
    <section
      data-testid="poe1-unique-workbench"
      className="pob-panel min-w-0 space-y-3 rounded-lg border-orange-400/40 p-3 text-xs [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-orange-300 min-w-0">
          <Sparkles className="w-4 h-4 shrink-0" />
          <span className="truncate">{resolveLocalizedItemDisplay(item, locale, 'poe1').listTitle}</span>
        </h3>
        <span className="rounded border border-orange-400/40 bg-orange-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-orange-200 shrink-0">
          {text('传奇定制台', 'Unique Workbench', '傳奇定製台')}
        </span>
      </div>

      {variants && (
        <label className="block min-w-0 space-y-1">
          <span className="text-orange-200 font-semibold">
            {devotion ? text('征服者', 'Conqueror', '征服者') : text('传奇变体', 'Unique Variant', '傳奇變體')}
          </span>
          <select
            data-testid="poe1-unique-variant-select"
            className={fieldClass}
            value={variants.currentVariantId ?? (devotion ? '' : variants.variants[0]!.id)}
            onChange={(event) =>
              updateItem(applyPoe1UniqueVariant(item, event.target.value, slot))
            }
          >
            {devotion && !variants.currentVariantId && (
              <option value="" disabled>{text('选择征服者', 'Select Conqueror', '選擇征服者')}</option>
            )}
            {variants.variants.filter(v => !devotion?.variants.includes(v)).map((variant) => (
              <option key={variant.id} value={variant.id}>
                {localizedVariantCaption(variant, locale)}
              </option>
            ))}
          </select>
        </label>
      )}
      {devotion && [0, 1].map(index => (
        <label key={index} className="block min-w-0 space-y-1">
          <span className="text-orange-200 font-semibold">
            {text('奉献词缀', 'Devotion modifier', '奉獻詞綴')} {index + 1}
          </span>
          <select
            data-testid={`poe1-unique-devotion-select-${index}`}
            className={fieldClass}
            value={devotion.selected[index]?.id ?? ''}
            disabled={index > devotion.selected.length}
            onChange={event => updateItem(applyPoe1UniqueVariant(item, event.target.value, slot, index))}
          >
            <option value="" disabled>{text('选择词缀', 'Select modifier', '選擇詞綴')}</option>
            {devotion.variants.map(v => (
              <option key={v.id} value={v.id} disabled={devotion.selected[1 - index]?.id === v.id}>
                {localizedVariantCaption(v, locale)}
              </option>
            ))}
          </select>
        </label>
      ))}

      {/* Anoint Action */}
      {onAnoint && (
        <div className={groupClass}>
          <button
            type="button"
            data-testid="poe1-unique-anoint-btn"
            className={btnClass}
            onClick={onAnoint}
          >
            {text('涂油规划', 'Anoint Planner', '塗油規劃')}
          </button>
        </div>
      )}

      {/* Quality (hidden on PoE 1 rings, amulets, belts, quivers, jewels) */}
      {showQuality && (
        <div className={sectionClass} data-testid="poe1-unique-quality-section">
          <RollSlider
            label={text('品质', 'Quality', '品質')}
            value={item.quality}
            min={0}
            max={30}
            onChange={(q) => commit({ quality: q })}
          />
          <div className={groupClass}>
            {[0, 20, 30].map((q) => (
              <button
                key={q}
                type="button"
                className={btnClass}
                aria-pressed={item.quality === q}
                onClick={() => commit({ quality: q })}
              >
                {q}%
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Catalyst (Rings / Amulets / Belts) */}
      {showCatalyst && (
        <div className={sectionClass} data-testid="poe1-unique-catalyst-section">
          <label className="block space-y-1">
            <span className="text-fuchsia-200 font-semibold">
              {text('饰品催化剂', 'Jewellery Catalyst', '飾品催化劑')}
            </span>
            <select
              data-testid="poe1-unique-catalyst-select"
              className={fieldClass}
              value={item.catalyst ?? ''}
              onChange={(event) => {
                const nextCat = event.target.value;
                commit({
                  catalyst: nextCat,
                  catalystQuality: nextCat ? (item.catalyst ? item.catalystQuality ?? 20 : 20) : 0,
                });
              }}
            >
              {WORKBENCH_CATALYSTS.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {getCatalystLabel(cat, locale)}
                </option>
              ))}
            </select>
          </label>
          {item.catalyst && (
            <RollSlider
              label={text('催化品质', 'Catalyst Quality', '催化品質')}
              value={item.catalystQuality ?? 0}
              min={0}
              max={20}
              onChange={(q) => commit({ catalystQuality: q })}
            />
          )}
        </div>
      )}

      {/* Corrupted / Double-Corrupted Implicits (0, 1, or 2) */}
      <div className={sectionClass} data-testid="poe1-unique-corruption-section">
        <div className={groupClass}>
          <strong className="text-rose-200">
            {text('腐化状态与双瓦基底', 'Corruption & Double-Corrupt Implicits', '汙染狀態與雙瓦固定詞綴')}
          </strong>
          <button
            type="button"
            data-testid="poe1-unique-corrupt-toggle"
            aria-pressed={Boolean(item.corrupted)}
            className={btnClass}
            onClick={() =>
              commit({
                corrupted: !item.corrupted,
                ...(!item.corrupted ? {} : { corruptedImplicits: [] }),
              })
            }
          >
            {item.corrupted
              ? text('已腐化（点击还原）', 'Corrupted (Click to Clean)', '已汙染（點擊還原）')
              : text('标记为已腐化', 'Mark Corrupted', '標記為已汙染')}
          </button>
        </div>
        {allCorruptChoices.length > 0 && (
          <div className="space-y-2 min-w-0">
            <input
              type="search"
              className={fieldClass}
              value={corruptSearch}
              onChange={(event) => setCorruptSearch(event.target.value)}
              aria-label={text('搜索腐化基底词缀', 'Search corrupted implicits', '搜尋汙染固定詞綴')}
              placeholder={text('搜索腐化基底词缀...', 'Search corrupted implicits...', '搜尋汙染固定詞綴...')}
            />
            {([0, 1] as const).map((idx) => {
              if (idx === 1 && corruptedImplicits.length === 0) return null;
              const current = corruptedImplicits[idx];
              const currentFam = current
                ? allCorruptChoices.find((f) => f.id === current.familyId)
                : undefined;
              const otherGroup = corruptedImplicits[idx === 0 ? 1 : 0]?.group;
              return (
                <div key={idx} className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1 min-w-0">
                    <select
                      data-testid={`poe1-unique-corrupt-implicit-${idx}`}
                      aria-label={text(`腐化基底 ${idx + 1}`, `Corrupted Implicit ${idx + 1}`, `汙染固定詞綴 ${idx + 1}`)}
                      className={`${fieldClass} flex-1 basis-40`}
                      value={current?.familyId ?? ''}
                      onChange={(event) => setCorruptedSlot(idx, event.target.value)}
                    >
                      <option value="">
                        {idx === 0
                          ? text('无腐化基底（使用默认基底）', 'None (Keep Base Implicit)', '無汙染詞綴（保留預設基底）')
                          : text('无第 2 条腐化基底', 'No 2nd Corrupted Implicit', '無第 2 條汙染詞綴')}
                      </option>
                      {allCorruptChoices
                        .filter(
                          (fam) =>
                            fam.id === current?.familyId ||
                            (visibleCorruptIds.has(fam.id) && fam.group !== otherGroup),
                        )
                        .map((fam) => (
                          <option key={fam.id} value={fam.id}>
                            {fam.id === current?.familyId
                              ? localizeWorkbenchPreview(current.template, locale, 'poe1', current.tierId)
                              : localizeWorkbenchPreview(fam.tiers[0]!.template, locale, 'poe1', fam.tiers[0]!.id)}
                          </option>
                        ))}
                    </select>
                    {current && currentFam && currentFam.tiers.length > 1 && (
                      <select
                        data-testid={`poe1-unique-corrupt-tier-${idx}`}
                        aria-label={text(`腐化基底 ${idx + 1} 阶级`, `Corrupted Implicit ${idx + 1} tier`, `汙染固定詞綴 ${idx + 1} 階級`)}
                        className="pob-input min-w-0 max-w-full rounded p-1 text-[10px] w-36 shrink-0"
                        value={current.tierId}
                        onChange={(event) => updateCorruptedTier(idx, event.target.value)}
                      >
                        {currentFam.tiers.map((tier) => (
                          <option key={tier.id} value={tier.id}>
                            {`T${tier.tier} (Lv.${tier.ilvl}) · ${localizeWorkbenchPreview(tier.template, locale, 'poe1', tier.id)}`}
                          </option>
                        ))}
                      </select>
                    )}
                    {current && (
                      <button
                        type="button"
                        aria-label={text('清除腐化词缀', 'Clear corrupted implicit', '清除汙染詞綴')}
                        className="p-1 text-rose-300 hover:text-rose-200 cursor-pointer shrink-0"
                        onClick={() => setCorruptedSlot(idx, '')}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {current && templateHasRollRange(current.template) && (
                    <RollSlider
                      label={localizeWorkbenchPreview(current.template, locale, 'poe1', current.tierId, current.roll)}
                      value={current.roll}
                      onChange={(roll) => updateCorruptedRoll(idx, roll)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Influence Flags (max 2) */}
      {showInfluences && (
        <div className={sectionClass} data-testid="poe1-unique-influences-section">
          <div className={groupClass}>
            <strong className="text-rose-200">
              {text('势力标记（最多 2 项）', 'Influences (max 2)', '勢力標記（最多 2 項）')}
            </strong>
            {POE1_INFLUENCES.map((inf) => (
              <button
                key={inf.id}
                type="button"
                data-testid={`poe1-unique-influence-${inf.id.toLowerCase()}`}
                aria-pressed={influences.includes(inf.id)}
                className={btnClass}
                onClick={() => toggleInfluence(inf.id)}
              >
                {getPoe1InfluenceLabel(inf.id, locale)}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Sockets / Links / Colours (R-G-B-W-A) */}
      {maxSockets > 0 && (
        <div className={sectionClass} data-testid="poe1-unique-sockets-section">
          <div className={groupClass}>
            <strong className="text-sky-200">
              {text('插槽与连线', 'Sockets & Links', '插槽與連線')} ({socketNodes.length}/{maxSockets})
            </strong>
            <div className="flex flex-wrap items-center gap-0.5 min-w-0">
              {socketNodes.map((node, idx) => (
                <span key={idx} className="inline-flex items-center">
                  <button
                    type="button"
                    data-testid={`poe1-unique-socket-${idx}`}
                    title={text('点击切换颜色 (R/G/B/W/A)', 'Click to cycle color (R/G/B/W/A)', '點擊切換顏色 (R/G/B/W/A)')}
                    onClick={() => {
                      const nextColor =
                        SOCKET_COLOR_CYCLE[(SOCKET_COLOR_CYCLE.indexOf(node.color) + 1) % SOCKET_COLOR_CYCLE.length]!;
                      updateSockets(socketNodes.map((n, i) => (i === idx ? { ...n, color: nextColor } : n)));
                    }}
                    className={`w-6 h-6 rounded-full border text-[10px] font-bold font-mono cursor-pointer ${SOCKET_COLOR_STYLES[node.color]}`}
                  >
                    {node.color}
                  </button>
                  {idx < socketNodes.length - 1 && (
                    <button
                      type="button"
                      data-testid={`poe1-unique-socket-link-${idx}`}
                      aria-pressed={node.linkedToNext}
                      title={text('切换连线', 'Toggle link', '切換連線')}
                      onClick={() =>
                        updateSockets(
                          socketNodes.map((n, i) => (i === idx ? { ...n, linkedToNext: !n.linkedToNext } : n)),
                        )
                      }
                      className={`px-0.5 text-[10px] font-mono cursor-pointer ${
                        node.linkedToNext ? 'text-amber-300 font-bold' : 'text-zinc-600'
                      }`}
                    >
                      {node.linkedToNext ? '—' : '·'}
                    </button>
                  )}
                </span>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1 ml-auto">
              {socketNodes.length < maxSockets && (
                <button
                  type="button"
                  data-testid="poe1-unique-socket-add"
                  className={btnClass}
                  onClick={() =>
                    updateSockets([
                      ...socketNodes.map((n, i) =>
                        i === socketNodes.length - 1 ? { ...n, linkedToNext: true } : n,
                      ),
                      { color: 'R', linkedToNext: false },
                    ])
                  }
                >
                  + {text('插槽', 'Socket', '插槽')}
                </button>
              )}
              {socketNodes.length > 0 && (
                <button
                  type="button"
                  data-testid="poe1-unique-socket-remove"
                  className={btnClass}
                  onClick={() => updateSockets(socketNodes.slice(0, -1))}
                >
                  −
                </button>
              )}
              <button
                type="button"
                data-testid="poe1-unique-socket-maxlink"
                className={btnClass}
                onClick={() =>
                  updateSockets(
                    Array.from({ length: maxSockets }, (_, idx) => ({
                      color: socketNodes[idx]?.color ?? 'R',
                      linkedToNext: idx < maxSockets - 1,
                    })),
                  )
                }
              >
                {maxSockets}L
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Divine Roll Sliders */}
      {divineRows.length > 0 && (
        <div className={sectionClass} data-testid="poe1-unique-divine-section">
          <div className={groupClass}>
            <strong className="text-orange-200">
              {text('神圣石数值（Roll）', 'Divine Rolls', '神聖石數值（Roll）')}
            </strong>
            <button
              type="button"
              data-testid="poe1-unique-divine-max"
              className={btnClass}
              onClick={() => setAllDivineRolls(100)}
            >
              {text('一键满值', 'Max rolls', '一鍵滿值')}
            </button>
            <button
              type="button"
              data-testid="poe1-unique-divine-mid"
              className={btnClass}
              onClick={() => setAllDivineRolls(50)}
            >
              {text('居中默认', 'Mid rolls', '置中預設')}
            </button>
          </div>
          {divineRows.map((row, idx) => (
            <RollSlider
              key={`${row.implicit ? 'i' : 'e'}-${idx}-${row.template}`}
              label={localizeStatLine(row.text, locale, 'poe1')}
              value={row.roll!}
              onChange={(val) => updateRowRoll(row, val)}
            />
          ))}
        </div>
      )}
    </section>
  );
}
