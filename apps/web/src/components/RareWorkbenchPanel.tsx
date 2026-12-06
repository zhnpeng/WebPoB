import { useEffect, useMemo, useRef, useState } from 'react';
import { Hammer, Plus, Wrench, X } from 'lucide-react';
import type { EquipmentSlotId, Item } from '@webpob/core';
import {
  hasOfficialCraftModsLoaded,
  loadOfficialCraftMods,
  queryCraftModFamilies,
  type BaseItemStatsEntry,
  type CraftModFamily,
  type CraftModKind,
  type CraftModPoolId,
  type CraftModTier,
} from '@webpob/data';
import { getSlotLabel, localizeStatLine, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { calculateBuildInWorker } from '../workers/calcWorkerClient';
import { resolveLocalizedBaseName } from '../utils/itemDisplayName';
import {
  buildCraftedRareItem,
  clampRollPct,
  createActiveAffixFromFamily,
  filterBasesForWorkbenchSlot,
  getCatalystLabel,
  getCatalystScaleForTags,
  getCraftCategoryForSlot,
  getCraftPoolLabel,
  getDefaultSlotsForBase,
  getExplicitPoolsForGame,
  getFallbackFamiliesForSlot,
  interpolateAffixTemplate,
  isCatalystSlot,
  loadEquippedItemIntoWorkbench,
  localizeWorkbenchPreview,
  matchesLoadEquippedRequest,
  setSlotAffix,
  switchAffixTier,
  templateHasRollRange,
  WORKBENCH_CATALYSTS,
  type ActiveCorruptedImplicit,
  type ActiveWorkbenchAffix,
  type AffixKind,
  type LoadedWorkbenchState,
  type LoadEquippedRequest,
  type WorkbenchSlotEntry,
} from '../utils/rareWorkbench';

export type { LoadEquippedRequest } from '../utils/rareWorkbench';

export interface RareWorkbenchPanelProps {
  selectedSlot: EquipmentSlotId;
  allBases: Array<{ name: string; entry: BaseItemStatsEntry }>;
  onEquipped: (item: Item, slot: EquipmentSlotId) => void;
  equippedItem?: Item;
  defaultOpen?: boolean;
  loadEquippedRequest?: LoadEquippedRequest | null;
  onLoadEquippedHandled?: (id: number) => void;
  compact?: boolean;
}

type Picker = { kind: CraftModKind; index: number };
type Pool = CraftModPoolId | 'all';
const poolColors: Record<CraftModPoolId, string> = {
  base: 'text-zinc-400 border-zinc-600/40',
  abyss: 'text-purple-300 border-purple-400/40',
  breach: 'text-fuchsia-300 border-fuchsia-400/40',
  essence: 'text-cyan-300 border-cyan-400/40',
  crafted: 'text-teal-300 border-teal-400/40',
  influence: 'text-rose-300 border-rose-400/40',
  corrupted: 'text-rose-300 border-rose-400/40',
};
const inputClass = 'pob-input rounded px-2 py-1 text-xs min-w-0 max-w-full';
const buttonClass =
  'rounded border border-[#343e57] bg-[#171d2c] px-2 py-1 text-[11px] hover:border-yellow-400/60 cursor-pointer';

function cleanState(
  game: 'poe1' | 'poe2',
  slot: EquipmentSlotId,
  baseEntry?: BaseItemStatsEntry,
): LoadedWorkbenchState {
  const { prefixes, suffixes } = getDefaultSlotsForBase(game, slot, baseEntry);
  return {
    baseName: '',
    quality: 20,
    catalyst: '',
    catalystQuality: 20,
    prefixes,
    suffixes,
    corruptedImplicit: null,
    preservedImplicits: [],
    preservedCustomExplicits: [],
  };
}

export function RareWorkbenchPanel({
  selectedSlot,
  allBases,
  onEquipped,
  equippedItem,
  defaultOpen = true,
  loadEquippedRequest,
  onLoadEquippedHandled,
  compact = false,
}: RareWorkbenchPanelProps) {
  const { locale, build, calc, addItem, equipItem } = useWebPobStore();
  const text = (zh: string, en: string, tw?: string) =>
    locale === 'zh-TW' && tw ? tw : uiText(locale, zh, en);
  const [craftOpen, setCraftOpen] = useState(defaultOpen);
  const [draft, setDraft] = useState(() => cleanState(build.game, selectedSlot));
  const [isPristineDefault, setIsPristineDefault] = useState(true);
  const [baseSearch, setBaseSearch] = useState('');
  const [revision, setRevision] = useState(0);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [search, setSearch] = useState('');
  const [pools, setPools] = useState<Record<string, Pool>>({});
  const [feedback, setFeedback] = useState('');
  const submenuRef = useRef<HTMLDivElement>(null);
  const pickerButtonRef = useRef<HTMLButtonElement | null>(null);
  const lastHandledRequest = useRef<number | null>(null);
  const context = useRef(`${build.game}:${selectedSlot}`);
  const hydratedDefaultKey = useRef('');
  const showCatalyst = isCatalystSlot(selectedSlot);
  const explicitPools = getExplicitPoolsForGame(build.game);
  const labelBase = (name: string) => resolveLocalizedBaseName(name, locale, build.game);
  const slotBases = useMemo(
    () =>
      filterBasesForWorkbenchSlot(allBases, selectedSlot, build.game, '', locale, (name) =>
        resolveLocalizedBaseName(name, locale, build.game),
      ),
    [allBases, selectedSlot, build.game, locale],
  );
  const filteredBases = useMemo(
    () =>
      filterBasesForWorkbenchSlot(allBases, selectedSlot, build.game, baseSearch, locale, (name) =>
        resolveLocalizedBaseName(name, locale, build.game),
      ),
    [allBases, selectedSlot, build.game, baseSearch, locale],
  );
  // Search changes the menu options, never the selected base or its simulated stats.
  const effectiveBase =
    slotBases.find((base) => base.name === draft.baseName) ??
    (draft.sourceItemName && draft.baseName
      ? (allBases.find((base) => base.name === draft.baseName) ?? {
          name: draft.baseName,
          entry: {},
        })
      : slotBases[0]);

  useEffect(() => {
    let cancelled = false;
    if (!hasOfficialCraftModsLoaded(build.game)) {
      void loadOfficialCraftMods(build.game, '/data')
        .then(() => {
          if (!cancelled) setRevision((value) => value + 1);
        })
        .catch(() => {
          /* Offline: retain synthetic fallback families. */
        });
    }
    return () => {
      cancelled = true;
    };
  }, [build.game]);

  useEffect(() => {
    const next = `${build.game}:${selectedSlot}`;
    if (context.current !== next) {
      context.current = next;
      setDraft(cleanState(build.game, selectedSlot, slotBases[0]?.entry));
      setIsPristineDefault(true);
      setBaseSearch('');
      setPicker(null);
      setPools({});
      setFeedback('');
    }
  }, [selectedSlot, build.game, slotBases]);

  // Once official craft mods or slot bases finish loading asynchronously, upgrade untouched
  // starter defaults so right-side T1/T2/T3 tier dropdowns are immediately active for the base.
  useEffect(() => {
    if (!isPristineDefault || !hasOfficialCraftModsLoaded(build.game)) return;
    const key = `${build.game}:${selectedSlot}:${effectiveBase?.name ?? ''}:${revision}`;
    if (hydratedDefaultKey.current === key) return;
    hydratedDefaultKey.current = key;
    const { prefixes, suffixes } = getDefaultSlotsForBase(
      build.game,
      selectedSlot,
      effectiveBase?.entry,
    );
    setDraft((previous) => ({ ...previous, prefixes, suffixes }));
  }, [build.game, selectedSlot, effectiveBase?.name, effectiveBase?.entry, revision, isPristineDefault]);

  const loadEquipped = () => {
    if (!equippedItem) return;
    const baseEntry = allBases.find((base) => base.name === equippedItem.baseName)?.entry;
    setDraft(loadEquippedItemIntoWorkbench(equippedItem, build.game, selectedSlot, baseEntry));
    setIsPristineDefault(false);
    setBaseSearch('');
    setPicker(null);
    setPools({});
    setCraftOpen(true);
    setFeedback(
      text(
        `已载入 ${equippedItem.explicits.length} 条词缀`,
        `Loaded ${equippedItem.explicits.length} mods`,
      ),
    );
  };
  useEffect(() => {
    if (matchesLoadEquippedRequest(loadEquippedRequest, selectedSlot, equippedItem?.id) &&
      lastHandledRequest.current !== loadEquippedRequest.id) {
      lastHandledRequest.current = loadEquippedRequest.id;
      loadEquipped();
      onLoadEquippedHandled?.(loadEquippedRequest.id);
    }
  }, [loadEquippedRequest, onLoadEquippedHandled, equippedItem, selectedSlot, build.game]);
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(''), 3500);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  useEffect(() => {
    if (!picker) return;
    const close = () => {
      setPicker(null);
      pickerButtonRef.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !submenuRef.current?.contains(event.target) &&
        !pickerButtonRef.current?.contains(event.target)
      )
        setPicker(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [picker]);

  const families = useMemo(() => {
    const query = (kind: CraftModKind) =>
      hasOfficialCraftModsLoaded(build.game)
        ? queryCraftModFamilies({
            game: build.game,
            slot: selectedSlot,
            baseEntry: effectiveBase?.entry,
            kind,
            pool: kind === 'corrupted' ? 'corrupted' : 'all',
          })
        : kind === 'corrupted'
          ? []
          : getFallbackFamiliesForSlot(selectedSlot, kind);
    return {
      prefix: query('prefix'),
      suffix: query('suffix'),
      corrupted: query('corrupted'),
    };
  }, [build.game, selectedSlot, effectiveBase?.entry, revision]);

  const craftedDraftItem = useMemo(() => {
    if (!craftOpen || !effectiveBase) return null;
    return buildCraftedRareItem({
      id: '__craft_preview__',
      baseName: effectiveBase.name,
      baseEntry: effectiveBase.entry,
      slot: selectedSlot,
      quality: draft.quality,
      affixes: [...draft.prefixes, ...draft.suffixes].filter(
        (a): a is ActiveWorkbenchAffix => a !== null,
      ),
      catalyst: showCatalyst ? draft.catalyst : '',
      catalystQuality: showCatalyst ? draft.catalystQuality : 0,
      corruptedImplicit: draft.corruptedImplicit,
      corrupted: draft.sourceCorrupted,
      preservedImplicits: draft.sourceItemName ? draft.preservedImplicits : undefined,
      preservedCustomExplicits: draft.preservedCustomExplicits,
      sockets: draft.preservedSockets,
      runes: draft.preservedRunes,
    });
  }, [craftOpen, effectiveBase, selectedSlot, draft, showCatalyst]);
  const [delta, setDelta] = useState<Record<'DPS' | 'Life' | 'ES' | 'Ward' | 'EHP', number> | null>(
    null,
  );
  useEffect(() => {
    setDelta(null);
    if (!craftedDraftItem) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const simulated = {
        ...build,
        items: { ...build.items, [craftedDraftItem.id]: craftedDraftItem },
        equipped: { ...build.equipped, [selectedSlot]: craftedDraftItem.id },
      };
      void calculateBuildInWorker(simulated, locale)
        .then((next) => {
          if (!cancelled)
            setDelta({
              DPS: next.offence.totalDps - calc.offence.totalDps,
              Life: next.defence.life - calc.defence.life,
              ES: next.defence.energyShield - calc.defence.energyShield,
              Ward: (next.defence.ward ?? 0) - (calc.defence.ward ?? 0),
              EHP: next.defence.effectiveHitPool - calc.defence.effectiveHitPool,
            });
        })
        .catch(() => {
          if (!cancelled) setDelta(null);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [craftedDraftItem, build, selectedSlot, calc, locale]);

  const updateSlot = (kind: AffixKind, index: number, affix: WorkbenchSlotEntry) => {
    const key = kind === 'prefix' ? 'prefixes' : 'suffixes';
    setIsPristineDefault(false);
    setDraft((previous) => ({
      ...previous,
      [key]: setSlotAffix(previous[key], index, affix),
    }));
  };
  const openPicker = (kind: CraftModKind, index: number, button: HTMLButtonElement) => {
    pickerButtonRef.current = button;
    setSearch('');
    setPicker((previous) =>
      previous?.kind === kind && previous.index === index ? null : { kind, index },
    );
  };
  const preview = (template: string, roll = 50, scale = 1) =>
    localizeWorkbenchPreview(interpolateAffixTemplate(template, roll, scale), locale);
  const rangePreview = (template: string) => localizeWorkbenchPreview(template, locale);
  const poolLabel = (pool: Pool) => getCraftPoolLabel(pool, locale, build.game);
  const poolBadge = (pool: CraftModPoolId) => (
    <span className={`rounded border px-1 py-0.5 text-[9px] ${poolColors[pool]}`}>
      {poolLabel(pool)}
    </span>
  );
  const slotPool = (kind: CraftModKind, index: number): Pool =>
    kind === 'corrupted' ? 'corrupted' : (pools[`${kind}-${index}`] ?? 'all');
  const setPool = (kind: CraftModKind, index: number, pool: Pool) =>
    setPools((previous) => ({ ...previous, [`${kind}-${index}`]: pool }));
  const blockedGroups = (kind: CraftModKind, index: number) =>
    new Set(
      [
        ...draft.prefixes.map((affix, i) => (kind === 'prefix' && i === index ? null : affix)),
        ...draft.suffixes.map((affix, i) => (kind === 'suffix' && i === index ? null : affix)),
      ]
        .filter(Boolean)
        .map((affix) => affix!.group ?? affix!.defId),
    );

  const choose = (family: CraftModFamily, index: number, tierIndex = 0) => {
    if (family.kind === 'corrupted') {
      const tier = family.tiers[tierIndex]!;
      const implicit: ActiveCorruptedImplicit = {
        familyId: family.id,
        tierId: tier.id,
        group: family.group,
        template: tier.template,
        tags: family.modTags,
        roll: 50,
        ilvl: tier.ilvl,
      };
      setIsPristineDefault(false);
      setDraft((previous) => ({ ...previous, corruptedImplicit: implicit }));
    } else updateSlot(family.kind, index, createActiveAffixFromFamily(family, tierIndex));
    setPicker(null);
    pickerButtonRef.current?.focus();
  };

  const renderSubmenu = (kind: CraftModKind, index: number) => {
    if (picker?.kind !== kind || picker.index !== index) return null;
    const blocked = kind === 'corrupted' ? new Set<string>() : blockedGroups(kind, index);
    const valid = families[kind].filter(
      (family) => family.tiers.length > 0 && !blocked.has(family.group),
    );
    const pool = slotPool(kind, index);
    const query = search.trim().toLocaleLowerCase();
    const visible = valid.filter(
      (family) =>
        (pool === 'all' || family.pool === pool) &&
        (!query ||
          `${rangePreview(family.tiers[0]!.template)} ${preview(family.tiers[0]!.template)} ${family.tiers.map((tier) => tier.template).join(' ')} ${family.group}`
            .toLocaleLowerCase()
            .includes(query)),
    );
    return (
      <div
        ref={submenuRef}
        data-testid="workbench-affix-submenu"
        className="rounded-md border border-yellow-500/35 bg-[#0b101d] p-2 space-y-2 min-w-0 w-full"
      >
        <div className="flex flex-wrap items-center gap-1">
          {(kind === 'corrupted'
            ? (['corrupted'] as const)
            : (['all', ...explicitPools] as Pool[])
          ).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={pool === id}
              onClick={() => setPool(kind, index, id)}
              className={`${buttonClass} ${pool === id ? 'text-yellow-200 border-yellow-400/70' : 'text-zinc-400'}`}
            >
              {poolLabel(id)} ({valid.filter((family) => id === 'all' || family.pool === id).length}
              )
            </button>
          ))}
          <button
            type="button"
            className={`${buttonClass} ml-auto`}
            aria-label={text('关闭词缀菜单', 'Close affix menu')}
            onClick={() => {
              setPicker(null);
              pickerButtonRef.current?.focus();
            }}
          >
            <X className="w-3 h-3" />
          </button>
        </div>
        <input
          autoFocus
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label={text('搜索词缀', 'Filter affixes')}
          placeholder={text('搜索词缀关键词，如 生命 / 抗性 / 移速 / 暴击...', 'Filter affixes...')}
          className={`${inputClass} w-full`}
        />
        <div className="max-h-56 overflow-y-auto space-y-1 min-w-0">
          {visible.map((family) => (
            <div
              key={family.id}
              className="flex flex-wrap items-center gap-1 rounded border border-[#273148] bg-[#131a29] p-1 min-w-0"
            >
              <button
                type="button"
                onClick={() => choose(family, index)}
                className="flex-1 min-w-0 basis-40 text-left p-1 hover:text-yellow-200 cursor-pointer"
              >
                <span className="block break-words text-[11px]">
                  {rangePreview(family.tiers[0]!.template)}
                </span>
                <span className="flex flex-wrap items-center gap-1 mt-1">
                  {pool === 'all' && poolBadge(family.pool)}
                  <span className="text-[9px] text-zinc-500">
                    T1
                    {family.tiers.length > 1 ? `–T${family.tiers.length}` : ''}
                  </span>
                </span>
              </button>
              <div className="flex gap-1 shrink-0">
                {family.tiers.slice(0, 3).map((tier, tierIndex) => (
                  <button
                    key={tier.id}
                    type="button"
                    className={`${buttonClass} px-1.5 font-mono`}
                    title={`${preview(tier.template)} · ${text('物等', 'ilvl')} ${tier.ilvl}`}
                    onClick={() => choose(family, index, tierIndex)}
                  >
                    T{tier.tier}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {visible.length === 0 && (
            <p className="text-zinc-500 py-3 text-center text-[11px]">
              {text('没有符合条件的词缀', 'No matching affixes')}
            </p>
          )}
        </div>
      </div>
    );
  };
  const renderRoll = (
    template: string,
    roll: number,
    onRoll: (roll: number) => void,
    label: string,
  ) =>
    templateHasRollRange(template) && (
      <label className="flex items-center gap-2 text-[10px] text-zinc-400">
        <span>{text('数值', 'Roll')}</span>
        <input
          aria-label={label}
          type="range"
          min={0}
          max={100}
          step={1}
          value={roll}
          onChange={(event) => onRoll(clampRollPct(Number(event.target.value)))}
          className="min-w-0 flex-1 accent-amber-400"
        />
        <span className="font-mono w-8 text-right text-amber-200">{roll}%</span>
      </label>
    );
  const tierLabel = (tier: CraftModTier) => {
    const numbers =
      tier.template
        .match(/\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)|[+-]?\d+(?:\.\d+)?/g)
        ?.slice(0, 2)
        .join('/') ?? '';
    return numbers ? `T${tier.tier} · ${numbers} (Lv.${tier.ilvl})` : `T${tier.tier} (Lv.${tier.ilvl})`;
  };
  const renderSlots = (kind: AffixKind) => {
    const slots = kind === 'prefix' ? draft.prefixes : draft.suffixes;
    return (
      <section
        data-testid={`workbench-${kind}-list`}
        className="rounded-md border border-[#293148] bg-[#0b0e17] p-2.5 space-y-2 min-w-0"
      >
        <div className="flex items-center justify-between text-[11px]">
          <strong className={kind === 'prefix' ? 'text-sky-300' : 'text-amber-300'}>
            {kind === 'prefix' ? text('前缀', 'Prefixes') : text('后缀', 'Suffixes')}
          </strong>
          <span className="text-zinc-500">{slots.filter(Boolean).length}/3</span>
        </div>
        {slots.map((affix, index) => {
          const family = families[kind].find(
            (entry) => entry.id === (affix?.familyId ?? affix?.defId),
          );
          const blocked = blockedGroups(kind, index);
          const available = families[kind].filter((entry) => !blocked.has(entry.group));
          const scale =
            affix && showCatalyst
              ? getCatalystScaleForTags(affix.tags, draft.catalyst, draft.catalystQuality)
              : 1;
          return (
            <div
              key={index}
              data-testid={`workbench-${kind}-slot-${index}`}
              className="rounded border border-[#2b344b] bg-[#111725] p-2 space-y-1.5 min-w-0"
            >
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span
                  className={`rounded border px-1 py-0.5 text-[10px] font-bold font-mono ${kind === 'prefix' ? 'border-sky-400/50 text-sky-200 bg-sky-500/15' : 'border-amber-400/50 text-amber-200 bg-amber-500/15'}`}
                >
                  {kind === 'prefix' ? 'P' : 'S'}
                  {index + 1}
                </span>
                {affix?.pool && affix.pool !== 'base' && poolBadge(affix.pool)}
                <select
                  data-testid={`workbench-slot-pool-${kind}-${index}`}
                  value={slotPool(kind, index)}
                  aria-label={`${kind === 'prefix' ? 'P' : 'S'}${index + 1} ${text('词缀池', 'pool')}`}
                  onChange={(event) => setPool(kind, index, event.target.value as Pool)}
                  className={`${inputClass} max-w-[150px] !px-1 !text-[10px]`}
                >
                  {(['all', ...explicitPools] as Pool[]).map((pool) => (
                    <option key={pool} value={pool}>
                      {poolLabel(pool)} (
                      {available.filter((entry) => pool === 'all' || entry.pool === pool).length})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid={`workbench-slot-picker-${kind}-${index}`}
                  aria-expanded={picker?.kind === kind && picker.index === index}
                  onClick={(event) => openPicker(kind, index, event.currentTarget)}
                  className="flex items-center gap-1 flex-1 min-w-0 basis-36 rounded border border-[#34405a] px-2 py-1.5 text-left hover:border-yellow-400/60 cursor-pointer"
                >
                  {!affix && <Plus className="w-3 h-3 shrink-0" />}
                  <span
                    className={`text-[11px] break-words min-w-0 ${affix ? 'text-indigo-200' : 'text-zinc-400'}`}
                  >
                    {affix
                      ? preview(affix.template, affix.roll, scale)
                      : kind === 'prefix'
                        ? text('选择前缀词缀...', 'Pick Prefix...')
                        : text('选择后缀词缀...', 'Pick Suffix...')}
                  </span>
                </button>
                {affix && (
                  <div className="flex items-center gap-1 ml-auto min-w-0">
                    {family && family.tiers.length > 1 && (
                      <select
                        data-testid={`workbench-slot-tier-${kind}-${index}`}
                        value={affix.tierId ?? family.tiers[0]!.id}
                        aria-label={text('词缀阶级', 'Affix tier')}
                        className={`${inputClass} !text-[10px] !px-1.5 w-40 max-w-[48vw]`}
                        onChange={(event) =>
                          updateSlot(
                            kind,
                            index,
                            switchAffixTier(affix, family, event.target.value),
                          )
                        }
                      >
                        {family.tiers.map((tier) => (
                          <option key={tier.id} value={tier.id}>
                            {tierLabel(tier)}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      aria-pressed={affix.crafted}
                      title={text('切换工艺词缀', 'Toggle crafted mod')}
                      onClick={() =>
                        updateSlot(kind, index, {
                          ...affix,
                          crafted: !affix.crafted,
                        })
                      }
                      className={`${buttonClass} !px-1 ${affix.crafted ? 'text-teal-200 border-teal-400/50' : 'text-zinc-500'}`}
                    >
                      <Wrench className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={text('移除词缀', 'Remove affix')}
                      className="p-1 text-zinc-500 hover:text-rose-300 cursor-pointer"
                      onClick={() => updateSlot(kind, index, null)}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
              {affix &&
                renderRoll(
                  affix.template,
                  affix.roll,
                  (roll) => updateSlot(kind, index, { ...affix, roll }),
                  `${kind}-${index}-roll`,
                )}
              {renderSubmenu(kind, index)}
            </div>
          );
        })}
      </section>
    );
  };

  return (
    <div
      data-testid="rare-workbench"
      className={`pob-panel rounded-lg space-y-3 min-w-0 max-w-full ${compact ? 'p-3' : 'p-4'}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <h3 className="flex items-center gap-1.5 text-xs font-bold text-yellow-300 min-w-0">
          <Hammer className="w-4 h-4 shrink-0" />
          <span className="break-words">
            {text('稀有装备制作台', 'Rare Crafting Bench', '稀有裝備製作台')} —{' '}
            {getSlotLabel(locale, selectedSlot)}{' '}
            <span className="text-zinc-500 font-normal">
              ({slotBases.length} {text('基底', 'bases')})
            </span>
          </span>
        </h3>
        <div className="flex flex-wrap items-center gap-1.5">
          {equippedItem && (
            <button
              type="button"
              data-testid="workbench-load-equipped-btn"
              className={buttonClass}
              onClick={loadEquipped}
            >
              {text('载入当前装备', 'Load Equipped', '載入目前裝備')}
            </button>
          )}
          <button
            type="button"
            className={buttonClass}
            onClick={() => {
              setDraft(cleanState(build.game, selectedSlot, effectiveBase?.entry));
              setIsPristineDefault(true);
              setBaseSearch('');
              setPicker(null);
              setPools({});
              setFeedback('');
            }}
          >
            {text('重置', 'Reset')}
          </button>
          <button
            type="button"
            className={`${buttonClass} text-yellow-200 border-yellow-500/40`}
            aria-expanded={craftOpen}
            onClick={() => {
              setCraftOpen((open) => !open);
              setPicker(null);
            }}
          >
            {craftOpen
              ? text('收起制作台', 'Hide Bench', '收起製作台')
              : text('打开制作台', 'Open Craft Bench', '打開製作台')}
          </button>
        </div>
      </div>
      {feedback && (
        <p
          role="status"
          className="inline-block rounded bg-emerald-500/15 px-2 py-1 text-[11px] text-emerald-300"
        >
          {feedback}
        </p>
      )}
      {craftOpen && (
        <div className="space-y-3 text-xs border-t border-[#293148] pt-3 min-w-0">
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] gap-2">
            <input
              value={baseSearch}
              onChange={(event) => setBaseSearch(event.target.value)}
              placeholder={text('搜索基底...', 'Filter base item...')}
              aria-label={text('搜索基底', 'Search bases')}
              className={inputClass}
            />
            <select
              data-testid="workbench-base-select"
              value={effectiveBase?.name ?? ''}
              className={inputClass}
              aria-label={text('装备基底', 'Item base')}
              onChange={(event) => {
                const nextBase = slotBases.find((base) => base.name === event.target.value);
                setDraft((previous) => ({
                  ...cleanState(build.game, selectedSlot, nextBase?.entry),
                  baseName: event.target.value,
                  quality: previous.quality,
                }));
                setIsPristineDefault(true);
                setPicker(null);
              }}
            >
              {effectiveBase && !filteredBases.some((base) => base.name === effectiveBase.name) && (
                <option value={effectiveBase.name}>{labelBase(effectiveBase.name)}</option>
              )}
              {filteredBases.map((base) => (
                <option key={base.name} value={base.name}>
                  {labelBase(base.name)}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-2 rounded border border-[#293148] px-2 py-1 text-zinc-400">
              {text('品质', 'Quality')}
              <input
                type="number"
                min={0}
                max={30}
                value={draft.quality}
                onChange={(event) =>
                  setDraft((previous) => ({
                    ...previous,
                    quality: Math.max(0, Math.min(30, Number(event.target.value) || 0)),
                  }))
                }
                className={`${inputClass} w-14 !px-1`}
              />
            </label>
          </div>
          {filteredBases.length === 0 && (
            <p className="text-zinc-500">{text('没有符合条件的基底', 'No matching bases')}</p>
          )}
          {showCatalyst && (
            <div className="flex flex-wrap items-center gap-2 rounded border border-fuchsia-500/25 bg-[#10101b] p-2">
              <span className="text-fuchsia-300 text-[11px]">
                {text('饰品催化剂品质', 'Jewellery Catalyst')}
              </span>
              <select
                value={draft.catalyst}
                aria-label={text('选择催化剂', 'Select Catalyst')}
                className={`${inputClass} flex-1`}
                onChange={(event) =>
                  setDraft((previous) => ({
                    ...previous,
                    catalyst: event.target.value,
                  }))
                }
              >
                {WORKBENCH_CATALYSTS.map((catalyst) => (
                  <option key={catalyst.id} value={catalyst.id}>
                    {getCatalystLabel(catalyst, locale)}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-zinc-400">
                {text('催化品质', 'Cat. Q%')}
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={draft.catalystQuality}
                  disabled={!draft.catalyst}
                  onChange={(event) =>
                    setDraft((previous) => ({
                      ...previous,
                      catalystQuality: Math.max(0, Math.min(20, Number(event.target.value) || 0)),
                    }))
                  }
                  className={`${inputClass} w-14 !px-1 disabled:opacity-40`}
                />
              </label>
            </div>
          )}
          <div className={`grid grid-cols-1 gap-2.5 ${compact ? '' : 'xl:grid-cols-2'}`}>
            {renderSlots('prefix')}
            <div className="space-y-2.5 min-w-0">
              {renderSlots('suffix')}
              <section
                data-testid="workbench-corrupted-slot"
                className="rounded-md border border-rose-500/35 bg-[#120b12]/70 p-2.5 space-y-2 min-w-0"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-rose-200">
                  <strong>{text('腐化基底词缀', 'Corrupted Implicit')}</strong>
                  <span className="text-zinc-500">{families.corrupted.length}</span>
                </div>
                <div className="flex items-center gap-1 min-w-0">
                  <button
                    type="button"
                    data-testid="workbench-corrupted-picker"
                    onClick={(event) => openPicker('corrupted', 0, event.currentTarget)}
                    aria-expanded={picker?.kind === 'corrupted'}
                    className="flex flex-1 min-w-0 items-center gap-1 rounded border border-rose-500/25 px-2 py-1.5 text-left text-[11px] text-rose-200 hover:border-rose-400/60 cursor-pointer"
                  >
                    {!draft.corruptedImplicit && <Plus className="w-3 h-3 shrink-0" />}
                    <span className="break-words min-w-0">
                      {draft.corruptedImplicit
                        ? preview(draft.corruptedImplicit.template, draft.corruptedImplicit.roll)
                        : text('选择腐化基底词缀...', 'Pick Corrupted Implicit...')}
                    </span>
                  </button>
                  {draft.corruptedImplicit && (
                    <button
                      type="button"
                      data-testid="workbench-corrupted-clear"
                      aria-label={text('移除腐化词缀', 'Clear corrupted implicit')}
                      className="p-1 text-rose-300 cursor-pointer"
                      onClick={() =>
                        setDraft((previous) => ({
                          ...previous,
                          corruptedImplicit: null,
                        }))
                      }
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
                {draft.corruptedImplicit &&
                  renderRoll(
                    draft.corruptedImplicit.template,
                    draft.corruptedImplicit.roll,
                    (roll) =>
                      setDraft((previous) => ({
                        ...previous,
                        corruptedImplicit: previous.corruptedImplicit
                          ? { ...previous.corruptedImplicit, roll }
                          : null,
                      })),
                    'corrupted-roll',
                  )}
                {renderSubmenu('corrupted', 0)}
              </section>
            </div>
          </div>
          {draft.preservedCustomExplicits.length > 0 && (
            <details open className="rounded border border-amber-500/25 p-2 text-[11px]">
              <summary className="text-amber-200 cursor-pointer">
                {text('保留的额外词缀', 'Preserved extra mods')} (
                {draft.preservedCustomExplicits.length})
              </summary>
              <div className="flex flex-wrap gap-1 mt-2">
                {draft.preservedCustomExplicits.map((line, index) => (
                  <span
                    key={`${index}-${line}`}
                    className="flex items-start gap-1 min-w-0 max-w-full rounded bg-[#1b1b24] px-2 py-1 text-zinc-300"
                  >
                    <span className="break-words min-w-0">{localizeStatLine(line, locale)}</span>
                    <button
                      type="button"
                      aria-label={text('移除额外词缀', 'Remove extra mod')}
                      className="shrink-0 text-zinc-500 hover:text-rose-300 cursor-pointer"
                      onClick={() =>
                        setDraft((previous) => ({
                          ...previous,
                          preservedCustomExplicits: previous.preservedCustomExplicits.filter(
                            (_, i) => i !== index,
                          ),
                        }))
                      }
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            </details>
          )}
          <div className="rounded border border-yellow-500/30 bg-[#0a0d14] p-2.5 flex flex-wrap items-center justify-between gap-2">
            <div
              aria-live="polite"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]"
            >
              {delta ? (
                Object.entries(delta).map(([key, value]) => (
                  <span key={key} className={value >= 0 ? 'text-emerald-300' : 'text-rose-400'}>
                    Δ{key}: {value >= 0 ? '+' : ''}
                    {Math.round(value).toLocaleString()}
                    {key === 'DPS' && calc.offence.totalDps > 0
                      ? ` (${((value / calc.offence.totalDps) * 100).toFixed(1)}%)`
                      : ''}
                  </span>
                ))
              ) : (
                <span className="font-sans text-zinc-500">
                  {text('正在模拟词缀收益...', 'Simulating crafted item delta...')}
                </span>
              )}
            </div>
            <button
              type="button"
              data-testid="workbench-equip-btn"
              disabled={!craftedDraftItem}
              className="rounded border border-yellow-400/60 bg-yellow-500/20 px-3 py-1.5 text-xs font-semibold text-yellow-200 hover:bg-yellow-500/30 disabled:opacity-40 cursor-pointer"
              onClick={() => {
                if (!craftedDraftItem) return;
                const item = {
                  ...craftedDraftItem,
                  id: `craft_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                };
                addItem(item, selectedSlot);
                equipItem(selectedSlot, item.id);
                onEquipped(item, selectedSlot);
              }}
            >
              {text('制作并装备', 'Craft & Equip')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
