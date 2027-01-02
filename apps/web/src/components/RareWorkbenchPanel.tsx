import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Hammer, Plus, Search, Wrench, X } from 'lucide-react';
import { isPoe2Sceptre, resolveSceptreEquipSlot, validatePoe2OffHandSlot } from '../utils/itemSlotRules';
import type { EquipmentSlotId, Item, Locale } from '@webpob/core';
import {
  hasOfficialCraftModsLoaded,
  loadOfficialCraftMods,
  loadOfficialItemMods,
  queryCraftModFamilies,
  getGemsForGame,
  type BaseItemStatsEntry,
  type CraftModFamily,
  type CraftModKind,
  type CraftModTier,
} from '@webpob/data';
import { explicitResistanceMagnitude } from '@webpob/craft';
import { getSlotLabel, localizeStatLine, toTraditionalZh, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { calculateBuildInWorker } from '../workers/calcWorkerClient';
import { resolveLocalizedBaseName } from '../utils/itemDisplayName';
import {
  appendWorkbenchSlot,
  buildCraftedRareItem,
  clampRollPct,
  countSockets,
  createActiveAffixFromFamily,
  filterBasesForWorkbenchSlot,
  filterWorkbenchAffixTiers,
  filterInfluenceFamilyForFactions,
  formatBaseItemSummary,
  formatPoe1Sockets,
  getBaseAffixSlotLimits,
  getBaseSubtypeKey,
  getBaseSubtypeLabel,
  getCatalystLabel,
  getPoe1InfluenceLabel,
  getPoe1MaxSocketCount,
  getWorkbenchModExclusions,
  matchesWorkbenchPool,
  parsePoe1Sockets,
  POE1_INFLUENCES,
  workbenchAffixScale,
  workbenchCatalystCap,
  workbenchQualityCap,
  POE2_WORKBENCH_CATALYSTS,
  type Poe1InfluenceId,
  type Poe1SocketColor,
  type WorkbenchPool,
  type WorkbenchSlotId,
  getCraftPoolLabel,
  getDefaultSlotsForBase,
  getExplicitPoolsForGame,
  getFallbackFamiliesForSlot,
  isCatalystSlot,
  isMagicOnlyWorkbenchSlot,
  isPoe1EldritchSlot,
  isPoe1InfluenceableSlot,
  isPoe1QualityEditableSlot,
  listBaseSubtypeOptions,
  loadEquippedItemIntoWorkbench,
  localizeWorkbenchPreview,
  matchesLoadEquippedRequest,
  MAX_PREFIXES,
  MAX_SUFFIXES,
  MAX_WORKBENCH_AFFIX_SLOTS,
  removeWorkbenchSlot,
  resolveWorkbenchBaseEntry,
  selectWorkbenchCatalyst,
  setSlotAffix,
  shouldHydrateWorkbenchDefaults,
  switchAffixTier,
  templateHasRollRange,
  WORKBENCH_CATALYSTS,
  type ActiveCorruptedImplicit,
  type ActiveWorkbenchAffix,
  type AffixKind,
  type BaseItemSummary,
  type BaseSubtypeKey,
  type LoadedWorkbenchState,
  type LoadEquippedRequest,
  type WorkbenchSlotEntry,
  extractBaseImplicitVariants,
  type BaseImplicitVariantOption,
} from '../utils/rareWorkbench';

export type { LoadEquippedRequest } from '../utils/rareWorkbench';

export interface RareWorkbenchPanelProps {
  selectedSlot: EquipmentSlotId;
  jewelSocketNodeId?: number;
  jewelSocketLabel?: string;
  allBases: Array<{ name: string; entry: BaseItemStatsEntry }>;
  onEquipped: (item: Item, slot: EquipmentSlotId) => void;
  onSocketJewel?: (item: Item, nodeId: number) => void;
  equippedItem?: Item;
  onOpenUnique?: () => void;
  defaultOpen?: boolean;
  loadEquippedRequest?: LoadEquippedRequest | null;
  onLoadEquippedHandled?: (id: number) => void;
  compact?: boolean;
}

type PickerKind = 'prefix' | 'suffix' | 'corrupted' | 'eldritch_exarch' | 'eldritch_eater' | 'synthesised';
type Picker = { kind: PickerKind; index: number };
type Pool = WorkbenchPool | 'all';
const SOCKET_COLOR_CYCLE: readonly Poe1SocketColor[] = ['R', 'G', 'B', 'W', 'A'];
const SOCKET_COLOR_STYLES: Record<Poe1SocketColor, string> = {
  R: 'bg-rose-600/35 border-rose-400 text-rose-100',
  G: 'bg-emerald-600/35 border-emerald-400 text-emerald-100',
  B: 'bg-sky-600/35 border-sky-400 text-sky-100',
  W: 'bg-zinc-200/25 border-zinc-200 text-white',
  A: 'bg-zinc-900 border-emerald-300 text-emerald-200',
};
const poolColors: Record<WorkbenchPool, string> = {
  base: 'text-zinc-400 border-zinc-600/40',
  bloodmarked: 'text-red-300 border-red-400/40',
  abyss: 'text-purple-300 border-purple-400/40',
  breach: 'text-fuchsia-300 border-fuchsia-400/40',
  alloy: 'text-amber-300 border-amber-400/40',
  essence: 'text-cyan-300 border-cyan-400/40',
  crafted: 'text-teal-300 border-teal-400/40',
  veiled: 'text-emerald-300 border-emerald-400/40',
  delve: 'text-sky-300 border-sky-400/40',
  incursion: 'text-orange-300 border-orange-400/40',
  influence: 'text-rose-300 border-rose-400/40',
  eldritch_exarch: 'text-red-400 border-red-500/40',
  eldritch_eater: 'text-indigo-300 border-indigo-400/40',
  synthesised: 'text-blue-300 border-blue-400/40',
  corrupted: 'text-rose-300 border-rose-400/40',
};
const inputClass = 'pob-input rounded px-2 py-1 text-xs min-w-0 max-w-full';
const buttonClass =
  'rounded border border-[#343e57] bg-[#171d2c] px-2 py-1 text-[11px] hover:border-yellow-400/60 cursor-pointer';

function cleanState(
  game: 'poe1' | 'poe2',
  slot: WorkbenchSlotId,
  baseEntry?: BaseItemStatsEntry,
  baseName?: string,
): LoadedWorkbenchState {
  const magicOnly = isMagicOnlyWorkbenchSlot(slot, baseEntry);
  const rarity: 'MAGIC' | 'RARE' = magicOnly ? 'MAGIC' : 'RARE';
  const { prefixes, suffixes } = getDefaultSlotsForBase(game, slot, baseEntry, rarity);
  const defaultQuality =
    slot === 'Jewel' || (game === 'poe1' && !isPoe1QualityEditableSlot(slot, baseName, baseEntry))
      ? 0
      : 20;
  return {
    baseName: '',
    rarity,
    quality: defaultQuality,
    catalyst: '',
    catalystQuality: 0,
    prefixes,
    suffixes,
    corruptedImplicit: null,
    corruptedImplicit2: null,
    eldritchExarch: null,
    eldritchEater: null,
    synthesisedImplicits: [],
    influences: [],
    preservedImplicits: [],
    preservedCustomExplicits: [],
    selectedImplicitVariant: 1,
    implicitSkillLevel: 20,
  };
}

export function affixRollLabel(kind: AffixKind, index: number, locale: Locale): string {
  const slot = index + 1;
  return kind === 'prefix'
    ? uiText(locale, `前缀 ${slot} 数值`, `Prefix ${slot} roll`, `前綴 ${slot} 數值`)
    : uiText(locale, `后缀 ${slot} 数值`, `Suffix ${slot} roll`, `後綴 ${slot} 數值`);
}

export function RareWorkbenchPanel({
  selectedSlot,
  jewelSocketNodeId,
  jewelSocketLabel,
  allBases,
  onEquipped,
  onSocketJewel,
  equippedItem,
  onOpenUnique,
  defaultOpen = true,
  loadEquippedRequest,
  onLoadEquippedHandled,
  compact = false,
}: RareWorkbenchPanelProps) {
  const { locale, build, calc, addItem, equipItem, socketJewel, toggleFlaskActive, openCraftingBench } = useWebPobStore();
  const text = (zh: string, en: string, tw?: string) =>
    locale === 'zh-TW' && tw ? tw : uiText(locale, zh, en);
  const isJewelMode = jewelSocketNodeId !== undefined;
  const effectiveSlot: WorkbenchSlotId = isJewelMode ? 'Jewel' : selectedSlot;
  const querySlot = effectiveSlot as EquipmentSlotId;
  const [craftOpen, setCraftOpen] = useState(defaultOpen);
  const [draft, setDraft] = useState(() => {
    const initialBase = filterBasesForWorkbenchSlot(
      allBases,
      effectiveSlot,
      build.game,
      '',
      locale,
      (name) => resolveLocalizedBaseName(name, locale, build.game),
    )[0];
    return cleanState(build.game, effectiveSlot, initialBase?.entry, initialBase?.name);
  });
  const [isPristineDefault, setIsPristineDefault] = useState(true);
  const [basePickerOpen, setBasePickerOpen] = useState(false);
  const [baseSearch, setBaseSearch] = useState('');
  const [baseSubtype, setBaseSubtype] = useState<BaseSubtypeKey | 'all'>('all');
  const [baseActiveIndex, setBaseActiveIndex] = useState(0);
  const [revision, setRevision] = useState(0);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [search, setSearch] = useState('');
  const [pools, setPools] = useState<Record<string, Pool>>({});
  const [feedback, setFeedback] = useState('');
  const submenuRef = useRef<HTMLDivElement>(null);
  const pickerButtonRef = useRef<HTMLButtonElement | null>(null);
  const baseSubmenuRef = useRef<HTMLDivElement>(null);
  const basePickerButtonRef = useRef<HTMLButtonElement | null>(null);
  const baseListboxRef = useRef<HTMLDivElement>(null);
  const lastHandledRequest = useRef<number | null>(null);
  const context = useRef(`${build.game}:${effectiveSlot}:${jewelSocketNodeId ?? ''}`);
  const hydratedDefaultKey = useRef('');
  const catalysts = build.game === 'poe2' ? POE2_WORKBENCH_CATALYSTS : WORKBENCH_CATALYSTS;
  const explicitPools = getExplicitPoolsForGame(build.game);
  const labelBase = (name: string) => resolveLocalizedBaseName(name, locale, build.game);
  const slotBases = useMemo(
    () =>
      filterBasesForWorkbenchSlot(allBases, effectiveSlot, build.game, '', locale, (name) =>
        resolveLocalizedBaseName(name, locale, build.game),
      ),
    [allBases, effectiveSlot, build.game, locale],
  );
  const baseSubtypeOptions = useMemo(
    () => listBaseSubtypeOptions(slotBases, effectiveSlot, locale),
    [slotBases, effectiveSlot, locale],
  );
  const filteredBases = useMemo(
    () =>
      filterBasesForWorkbenchSlot(
        slotBases,
        effectiveSlot,
        build.game,
        baseSearch,
        locale,
        (name) => resolveLocalizedBaseName(name, locale, build.game),
        baseSubtype,
      ),
    [slotBases, effectiveSlot, build.game, baseSearch, locale, baseSubtype],
  );
  // Search and subtype filters narrow the base menu without altering the selected base.
  const effectiveBase = useMemo(() =>
    slotBases.find((base) => base.name === draft.baseName) ??
    (draft.sourceItemName && draft.baseName
      ? (allBases.find((base) => base.name === draft.baseName) ?? {
          name: draft.baseName,
          entry: resolveWorkbenchBaseEntry({
            baseName: draft.baseName,
            weaponStats: draft.importedWeaponStats,
            armourStats: draft.importedArmourStats,
          }, allBases, effectiveSlot, build.game),
        })
      : slotBases[0]),
    [slotBases, allBases, draft.baseName, draft.sourceItemName, draft.importedWeaponStats,
      draft.importedArmourStats, effectiveSlot, build.game]);
  const showCatalyst = isCatalystSlot(effectiveSlot, build.game, effectiveBase?.entry, draft.preservedImplicits);
  const showQuality =
    !isJewelMode &&
    (build.game === 'poe2' || isPoe1QualityEditableSlot(effectiveSlot, effectiveBase?.name, effectiveBase?.entry));
  const magicOnly = isMagicOnlyWorkbenchSlot(effectiveSlot, effectiveBase?.entry);
  const activeRarity: 'MAGIC' | 'RARE' = magicOnly ? 'MAGIC' : (draft.rarity ?? 'RARE');
  const maxPoe1Sockets =
    build.game === 'poe1' ? getPoe1MaxSocketCount(effectiveSlot, effectiveBase?.name, effectiveBase?.entry) : 0;
  const effectiveBaseSubtype = effectiveBase
    ? getBaseSubtypeKey(effectiveBase.entry, effectiveSlot, effectiveBase.name)
    : null;
  const effectiveBaseSummary = useMemo(
    () =>
      effectiveBase
        ? formatBaseItemSummary(effectiveBase.entry, locale, build.game)
        : { stats: '', implicit: '' },
    [effectiveBase, locale, build.game],
  );
  const implicitVariantOptions = useMemo(
    () => extractBaseImplicitVariants(effectiveBase?.entry?.implicit).variants,
    [effectiveBase?.entry?.implicit],
  );
  const implicitSkillRange = useMemo(() => {
    const { staticLines, variants } = extractBaseImplicitVariants(effectiveBase?.entry?.implicit);
    const selected = variants.find(option => option.variantIndex === draft.selectedImplicitVariant) ?? variants[0];
    const range = [...staticLines, selected?.rawLine ?? ''].join('\n')
      .match(/Grants Skill:\s*Level\s*\((\d+)\s*-\s*(\d+)\)/i);
    return range ? { min: Number(range[1]), max: Number(range[2]) } : undefined;
  }, [effectiveBase?.entry?.implicit, draft.selectedImplicitVariant]);
  const localizedImplicitSkill = (option: BaseImplicitVariantOption) => {
    const gem = option.skillName
      ? getGemsForGame('poe2').find((candidate) => candidate.name.en.toLowerCase() === option.skillName!.toLowerCase())
      : undefined;
    return locale === 'en'
      ? option.skillName
      : locale === 'zh-TW'
        ? (gem?.name.zhTw ?? (gem?.name.zh ? toTraditionalZh(gem.name.zh) : option.skillName))
        : (gem?.name.zh ?? option.skillName);
  };
  const baseAffixLimits = useMemo(
    () =>
      getBaseAffixSlotLimits(
        effectiveBase?.entry,
        draft.sourceItemName &&
          (draft.preservedImplicits.length > 0 ||
            Boolean(draft.corruptedImplicit) ||
            Boolean(draft.corruptedImplicit2) ||
            Boolean(draft.sourceCorrupted))
          ? draft.preservedImplicits
          : undefined,
        effectiveSlot,
        activeRarity,
      ),
    [
      effectiveBase?.entry,
      effectiveSlot,
      activeRarity,
      draft.sourceItemName,
      draft.preservedImplicits,
      draft.corruptedImplicit,
      draft.corruptedImplicit2,
      draft.sourceCorrupted,
    ],
  );
  const baseSummaries = useMemo(() => {
    const map = new Map<string, BaseItemSummary>();
    if (!basePickerOpen) return map;
    for (const base of slotBases) {
      map.set(base.name, formatBaseItemSummary(base.entry, locale, build.game));
    }
    return map;
  }, [basePickerOpen, slotBases, locale, build.game]);

  useEffect(() => {
    let cancelled = false;
    if (build.game === 'poe2') {
      void loadOfficialItemMods(build.game, '/data').then((count) => {
        if (!cancelled && count) setRevision((value) => value + 1);
      }).catch(() => { /* Use the stat translator when offline. */ });
    }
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
    const next = `${build.game}:${effectiveSlot}:${jewelSocketNodeId ?? ''}`;
    if (context.current !== next) {
      context.current = next;
      setDraft(cleanState(build.game, effectiveSlot, slotBases[0]?.entry, slotBases[0]?.name));
      setIsPristineDefault(true);
      setBasePickerOpen(false);
      setBaseSearch('');
      setBaseSubtype('all');
      setPicker(null);
      setPools({});
      setFeedback('');
    }
  }, [effectiveSlot, jewelSocketNodeId, build.game, slotBases]);

  // Once official craft mods or slot bases finish loading asynchronously, upgrade untouched
  // starter defaults so right-side T1/T2/T3 tier dropdowns are immediately active for the base.
  useEffect(() => {
    if (!shouldHydrateWorkbenchDefaults(draft, isPristineDefault) || !hasOfficialCraftModsLoaded(build.game)) return;
    const key = `${build.game}:${effectiveSlot}:${effectiveBase?.name ?? ''}:${activeRarity}:${revision}`;
    if (hydratedDefaultKey.current === key) return;
    hydratedDefaultKey.current = key;
    const { prefixes, suffixes } = getDefaultSlotsForBase(
      build.game,
      effectiveSlot,
      effectiveBase?.entry,
      activeRarity,
    );
    setDraft((previous) => ({ ...previous, prefixes, suffixes }));
  }, [build.game, effectiveSlot, effectiveBase?.name, effectiveBase?.entry, activeRarity, revision, isPristineDefault, draft]);

  const loadEquipped = () => {
    if (!equippedItem) return;
    if (equippedItem.rarity === 'UNIQUE') return onOpenUnique?.();
    const baseEntry = resolveWorkbenchBaseEntry(equippedItem, allBases, effectiveSlot, build.game);
    const loaded = loadEquippedItemIntoWorkbench(equippedItem, build.game, effectiveSlot, baseEntry);
    const variantOptions = extractBaseImplicitVariants(baseEntry?.implicit).variants;
    const currentSkill = equippedItem.implicits
      .map((line) => line.match(/^Grants Skill:\s*Level\s*(\d+)\s+(.+)$/i))
      .find(Boolean);
    const currentVariant = variantOptions.find((option) => option.skillName?.toLowerCase() === currentSkill?.[2]?.trim().toLowerCase());
    setDraft({
      ...loaded,
      selectedImplicitVariant: currentVariant?.variantIndex ?? 1,
      implicitSkillLevel: currentSkill ? Math.max(1, Math.min(20, Number(currentSkill[1]) || 20)) : 20,
    });
    setIsPristineDefault(false);
    setBasePickerOpen(false);
    setBaseSearch('');
    setBaseSubtype('all');
    setPicker(null);
    setPools({});
    setCraftOpen(true);
    setFeedback(
      text(
        `已载入 ${equippedItem.explicits.length} 条词缀`,
        `Loaded ${equippedItem.explicits.length} mods`,
        `已載入 ${equippedItem.explicits.length} 條詞綴`,
      ),
    );
  };
  useEffect(() => {
    if (matchesLoadEquippedRequest(loadEquippedRequest, effectiveSlot, equippedItem?.id) &&
      lastHandledRequest.current !== loadEquippedRequest.id) {
      lastHandledRequest.current = loadEquippedRequest.id;
      loadEquipped();
      onLoadEquippedHandled?.(loadEquippedRequest.id);
    }
  }, [loadEquippedRequest, onLoadEquippedHandled, equippedItem, effectiveSlot, build.game]);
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
  useEffect(() => {
    if (!basePickerOpen) return;
    const close = () => {
      setBasePickerOpen(false);
      basePickerButtonRef.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !baseSubmenuRef.current?.contains(event.target) &&
        !basePickerButtonRef.current?.contains(event.target)
      ) {
        setBasePickerOpen(false);
      }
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
  }, [basePickerOpen]);
  useEffect(() => {
    if (!basePickerOpen) return;
    if (baseSearch || baseSubtype !== 'all') {
      setBaseActiveIndex(0);
      return;
    }
    const selectedIdx = filteredBases.findIndex((base) => base.name === effectiveBase?.name);
    setBaseActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
  }, [basePickerOpen, baseSearch, baseSubtype, filteredBases, effectiveBase?.name]);

  const activeInfluences = useMemo<readonly Poe1InfluenceId[]>(
    () => (build.game === 'poe1' ? (draft.influences ?? []) : []),
    [build.game, draft.influences],
  );

  const families = useMemo(() => {
    const queryExplicit = (kind: 'prefix' | 'suffix') => {
      if (!hasOfficialCraftModsLoaded(build.game)) {
        return getFallbackFamiliesForSlot(effectiveSlot, kind, effectiveBase?.entry, effectiveBase?.name, build.game);
      }
      const list = queryCraftModFamilies({
        game: build.game,
        slot: querySlot,
        baseEntry: effectiveBase?.entry,
        kind,
        pool: 'all',
      });
      if (build.game === 'poe1' && activeInfluences.length > 0) {
        return list
          .map((family) => filterInfluenceFamilyForFactions(family, activeInfluences))
          .filter((family): family is CraftModFamily => family !== null);
      }
      return list;
    };
    const queryImplicitPool = (kind: 'corrupted' | 'implicit', pool: 'corrupted' | 'eldritch_exarch' | 'eldritch_eater' | 'synthesised') =>
      hasOfficialCraftModsLoaded(build.game)
        ? queryCraftModFamilies({
            game: build.game,
            slot: querySlot,
            baseEntry: effectiveBase?.entry,
            kind,
            pool,
          })
        : [];
    return {
      prefix: queryExplicit('prefix'),
      suffix: queryExplicit('suffix'),
      corrupted: queryImplicitPool('corrupted', 'corrupted'),
      eldritch_exarch: build.game === 'poe1' && isPoe1EldritchSlot(effectiveSlot) ? queryImplicitPool('implicit', 'eldritch_exarch') : [],
      eldritch_eater: build.game === 'poe1' && isPoe1EldritchSlot(effectiveSlot) ? queryImplicitPool('implicit', 'eldritch_eater') : [],
      synthesised: build.game === 'poe1' ? queryImplicitPool('implicit', 'synthesised') : [],
    };
  }, [build.game, effectiveSlot, querySlot, effectiveBase?.entry, effectiveBase?.name, activeInfluences, revision]);

  const craftedDraftItem = useMemo(() => {
    if (!craftOpen || !effectiveBase) return null;
    return buildCraftedRareItem({
      id: '__craft_preview__',
      game: build.game,
      baseName: effectiveBase.name,
      baseEntry: effectiveBase.entry,
      slot: effectiveSlot,
      rarity: activeRarity,
      quality: showQuality ? draft.quality : 0,
      affixes: [...draft.prefixes, ...draft.suffixes].filter(
        (a): a is ActiveWorkbenchAffix => a !== null,
      ),
      catalyst: showCatalyst ? draft.catalyst : '',
      catalystQuality: showCatalyst ? draft.catalystQuality : 0,
      corruptedImplicit: draft.corruptedImplicit,
      corruptedImplicit2: draft.corruptedImplicit2,
      eldritchExarch: draft.eldritchExarch,
      eldritchEater: draft.eldritchEater,
      synthesisedImplicits: draft.synthesisedImplicits,
      influences: build.game === 'poe1' ? draft.influences : undefined,
      corrupted: draft.sourceCorrupted,
      doubleCorrupted: draft.sourceDoubleCorrupted,
      sanctified: draft.sourceSanctified,
      preservedImplicits: draft.sourceItemName ? draft.preservedImplicits : undefined,
      preservedCustomExplicits: draft.preservedCustomExplicits,
      preservedModTagsByLine: draft.preservedModTagsByLine,
      sockets: draft.preservedSockets,
      socketCount: draft.preservedSocketCount,
      jewelSocketCount: draft.preservedJewelSocketCount,
      filledSocketCount: draft.preservedFilledSocketCount,
      runes: draft.preservedRunes,
      itemLevel: draft.preservedItemLevel,
      baseTypeId: draft.preservedBaseTypeId,
      selectedImplicitVariant: draft.selectedImplicitVariant,
      implicitSkillLevel: draft.implicitSkillLevel,
      importedWeaponStats: draft.importedWeaponStats,
      importedArmourStats: draft.importedArmourStats,
      importedLocalStatsPrecomputed: draft.importedLocalStatsPrecomputed,
      importedLocalState: draft.importedLocalState,
    });
  }, [craftOpen, effectiveBase, effectiveSlot, activeRarity, showQuality, draft, showCatalyst, build.game]);
  const catalystCap = workbenchCatalystCap(build.game, craftedDraftItem?.implicits ?? [], craftedDraftItem?.explicits ?? []);
  const qualityCap = workbenchQualityCap(build.game, craftedDraftItem?.implicits ?? [], craftedDraftItem?.explicits ?? []);
  const resistanceMagnitude = build.game === 'poe2' ? explicitResistanceMagnitude(craftedDraftItem?.explicits ?? []) : 0;
  const targetSlot = isJewelMode
    ? selectedSlot
    : craftedDraftItem
      ? resolveSceptreEquipSlot(build, craftedDraftItem, selectedSlot)
      : selectedSlot;
  const slotError = !isJewelMode && craftedDraftItem && isPoe2Sceptre(build.game, craftedDraftItem.baseName)
    ? validatePoe2OffHandSlot(build, craftedDraftItem, targetSlot, locale).reason : undefined;
  const [delta, setDelta] = useState<Record<'DPS' | 'Life' | 'ES' | 'Ward' | 'EHP', number> | null>(
    null,
  );
  useEffect(() => {
    setDelta(null);
    if (!craftedDraftItem || slotError) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const simulated = isJewelMode
        ? {
            ...build,
            items: { ...build.items, [craftedDraftItem.id]: craftedDraftItem },
            tree: {
              ...build.tree,
              socketedJewels: {
                ...(build.tree.socketedJewels ?? {}),
                [jewelSocketNodeId!]: craftedDraftItem.id,
              },
            },
          }
        : {
            ...build,
            items: { ...build.items, [craftedDraftItem.id]: craftedDraftItem },
            equipped: { ...build.equipped, [targetSlot]: craftedDraftItem.id },
            ...(targetSlot.startsWith('Flask ') || targetSlot.startsWith('Charm ')
              ? { activeFlaskSlots: { ...(build.activeFlaskSlots ?? {}), [targetSlot]: true } }
              : {}),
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
  }, [craftedDraftItem, build, targetSlot, isJewelMode, jewelSocketNodeId, slotError, calc, locale]);

  const updateSlot = (kind: AffixKind, index: number, affix: WorkbenchSlotEntry) => {
    const key = kind === 'prefix' ? 'prefixes' : 'suffixes';
    setIsPristineDefault(false);
    setDraft((previous) => ({
      ...previous,
      [key]: setSlotAffix(previous[key], index, affix),
    }));
  };
  const addExtraSlot = (kind: AffixKind) => {
    const key = kind === 'prefix' ? 'prefixes' : 'suffixes';
    setIsPristineDefault(false);
    setDraft((previous) => ({
      ...previous,
      [key]: appendWorkbenchSlot(previous[key], MAX_WORKBENCH_AFFIX_SLOTS),
    }));
  };
  const removeSlotAt = (kind: AffixKind, index: number, minSlots: number) => {
    const key = kind === 'prefix' ? 'prefixes' : 'suffixes';
    setIsPristineDefault(false);
    setDraft((previous) => ({
      ...previous,
      [key]: removeWorkbenchSlot(previous[key], index, minSlots),
    }));
    setPicker((previous) => {
      if (!previous || previous.kind !== kind) return previous;
      if (previous.index === index) return null;
      return previous.index > index ? { ...previous, index: previous.index - 1 } : previous;
    });
    setPools((previous) => {
      const next: Record<string, Pool> = {};
      const prefixKey = `${kind}-`;
      for (const [entryKey, value] of Object.entries(previous)) {
        if (!entryKey.startsWith(prefixKey)) {
          next[entryKey] = value;
          continue;
        }
        const slotIndex = Number(entryKey.slice(prefixKey.length));
        if (!Number.isInteger(slotIndex) || slotIndex === index) continue;
        next[`${kind}-${slotIndex > index ? slotIndex - 1 : slotIndex}`] = value;
      }
      return next;
    });
  };
  const openPicker = (kind: PickerKind, index: number, button: HTMLButtonElement) => {
    pickerButtonRef.current = button;
    setBasePickerOpen(false);
    setSearch('');
    setPicker((previous) =>
      previous?.kind === kind && previous.index === index ? null : { kind, index },
    );
  };
  const selectBase = (baseName: string) => {
    // Reselecting the already-active base closes the menu without discarding the current draft.
    if (baseName !== effectiveBase?.name) {
      const nextBase = slotBases.find((base) => base.name === baseName);
      const nextCanQuality =
        !isJewelMode &&
        (build.game === 'poe2' || isPoe1QualityEditableSlot(effectiveSlot, baseName, nextBase?.entry));
      setDraft((previous) => ({
        ...cleanState(build.game, effectiveSlot, nextBase?.entry, baseName),
        baseName,
        quality: nextCanQuality ? previous.quality : 0,
      }));
      setIsPristineDefault(true);
      setPicker(null);
      setPools({});
    }
    setBasePickerOpen(false);
    setBaseSearch('');
    setBaseSubtype('all');
    basePickerButtonRef.current?.focus();
  };
  const setWorkbenchRarity = (nextRarity: 'MAGIC' | 'RARE') => {
    if (magicOnly || nextRarity === activeRarity) return;
    setIsPristineDefault(false);
    const nextLimits = getBaseAffixSlotLimits(effectiveBase?.entry, undefined, effectiveSlot, nextRarity);
    setDraft((previous) => ({
      ...previous,
      rarity: nextRarity,
      prefixes: setSlotAffix(previous.prefixes.slice(0, nextLimits.prefixes), -1, null, nextLimits.prefixes),
      suffixes: setSlotAffix(previous.suffixes.slice(0, nextLimits.suffixes), -1, null, nextLimits.suffixes),
    }));
    setPicker(null);
  };
  const togglePoe1Influence = (inf: Poe1InfluenceId) => {
    setIsPristineDefault(false);
    setDraft((previous) => {
      const cur = previous.influences ?? [];
      const next = cur.includes(inf)
        ? cur.filter((entry) => entry !== inf)
        : cur.length >= 2
          ? [...cur.slice(1), inf]
          : [...cur, inf];
      return {
        ...previous,
        influences: next,
        ...(next.length > 0 ? { eldritchExarch: null, eldritchEater: null, synthesisedImplicits: [] } : {}),
      };
    });
  };
  const poe1SocketNodes = useMemo(
    () => (build.game === 'poe1' ? parsePoe1Sockets(draft.preservedSockets) : []),
    [build.game, draft.preservedSockets],
  );
  const setPoe1SocketNodes = (nodes: ReturnType<typeof parsePoe1Sockets>) => {
    const trimmed = nodes.slice(0, maxPoe1Sockets);
    const formatted = formatPoe1Sockets(trimmed);
    setIsPristineDefault(false);
    setDraft((previous) => ({
      ...previous,
      preservedSockets: formatted || undefined,
      preservedSocketCount: trimmed.length > 0 ? countSockets(formatted) : undefined,
    }));
  };
  const moveBaseActiveIndex = (nextIndex: number) => {
    if (filteredBases.length === 0) return;
    const clamped = Math.max(0, Math.min(filteredBases.length - 1, nextIndex));
    setBaseActiveIndex(clamped);
    const optionEl = baseListboxRef.current?.querySelector<HTMLElement>(
      `#workbench-base-option-${clamped}`,
    );
    optionEl?.scrollIntoView({ block: 'nearest' });
  };
  const preview = (tier: CraftModTier) =>
    localizeWorkbenchPreview(tier.template, locale, build.game, tier.id, 50);
  const rangePreview = (tier: CraftModTier) => localizeWorkbenchPreview(tier.template, locale, build.game, tier.id);
  const poolLabel = (pool: Pool) => getCraftPoolLabel(pool, locale, build.game);
  const poolBadge = (pool: WorkbenchPool) => (
    <span className={`rounded border px-1 py-0.5 text-[9px] ${poolColors[pool]}`}>
      {poolLabel(pool)}
    </span>
  );
  const slotPool = (kind: PickerKind, index: number): Pool =>
    kind === 'corrupted' || kind === 'eldritch_exarch' || kind === 'eldritch_eater' || kind === 'synthesised'
      ? kind
      : (pools[`${kind}-${index}`] ?? 'all');
  const setPool = (kind: PickerKind, index: number, pool: Pool) =>
    setPools((previous) => ({ ...previous, [`${kind}-${index}`]: pool }));
  const pickerSelection = (kind: PickerKind, index: number) => {
    switch (kind) {
      case 'corrupted': return index === 0 ? draft.corruptedImplicit : draft.corruptedImplicit2;
      case 'synthesised': return draft.synthesisedImplicits?.[index];
      case 'eldritch_exarch': return draft.eldritchExarch;
      case 'eldritch_eater': return draft.eldritchEater;
      case 'prefix': return draft.prefixes[index];
      case 'suffix': return draft.suffixes[index];
    }
  };
  const pickerExclusions = (kind: PickerKind, index: number) => {
    if (kind === 'corrupted') {
      return getWorkbenchModExclusions([pickerSelection(kind, 1 - index)], build.game);
    }
    if (kind === 'synthesised') {
      return getWorkbenchModExclusions(
        (draft.synthesisedImplicits ?? []).filter((_, i) => i !== index), build.game,
      );
    }
    if (kind === 'eldritch_exarch' || kind === 'eldritch_eater') return new Set<string>();
    return getWorkbenchModExclusions([
      ...draft.prefixes.filter((_, i) => kind !== 'prefix' || i !== index),
      ...draft.suffixes.filter((_, i) => kind !== 'suffix' || i !== index),
    ], build.game);
  };
  const pickerFamilies = (kind: PickerKind, index: number) => {
    const exclusions = pickerExclusions(kind, index);
    const selected = pickerSelection(kind, index);
    return families[kind].map(family => filterWorkbenchAffixTiers(family, exclusions, selected))
      .filter((family): family is CraftModFamily => family !== null);
  };

  const makeSpecialImplicit = (family: CraftModFamily, tierIndex = 0): ActiveCorruptedImplicit => {
    const tier = family.tiers[tierIndex] ?? family.tiers[0]!;
    return {
      familyId: family.id,
      tierId: tier.id,
      group: family.group,
      families: tier.families,
      template: tier.template,
      tags: family.modTags,
      roll: 50,
      ilvl: tier.ilvl,
    };
  };

  const choose = (kind: PickerKind, family: CraftModFamily, index: number, tierIndex = 0) => {
    const selected = pickerSelection(kind, index);
    if (selected?.familyId === family.id && selected.tierId === family.tiers[tierIndex]?.id) {
      setPicker(null);
      pickerButtonRef.current?.focus();
      return;
    }
    if (kind === 'corrupted') {
      const implicit = makeSpecialImplicit(family, tierIndex);
      setIsPristineDefault(false);
      setDraft((previous) => ({
        ...previous,
        ...(index === 1 ? { corruptedImplicit2: implicit } : { corruptedImplicit: implicit }),
        ...(build.game === 'poe1' ? { eldritchExarch: null, eldritchEater: null, synthesisedImplicits: [] } : {}),
      }));
    } else if (kind === 'eldritch_exarch') {
      const implicit = makeSpecialImplicit(family, tierIndex);
      setIsPristineDefault(false);
      setDraft((previous) => ({
        ...previous,
        eldritchExarch: implicit,
        corruptedImplicit: null,
        corruptedImplicit2: null,
        synthesisedImplicits: [],
        influences: [],
      }));
    } else if (kind === 'eldritch_eater') {
      const implicit = makeSpecialImplicit(family, tierIndex);
      setIsPristineDefault(false);
      setDraft((previous) => ({
        ...previous,
        eldritchEater: implicit,
        corruptedImplicit: null,
        corruptedImplicit2: null,
        synthesisedImplicits: [],
        influences: [],
      }));
    } else if (kind === 'synthesised') {
      const implicit = makeSpecialImplicit(family, tierIndex);
      setIsPristineDefault(false);
      setDraft((previous) => {
        const next = [...(previous.synthesisedImplicits ?? [])];
        if (index < next.length) next[index] = implicit;
        else if (next.length < 3) next.push(implicit);
        return {
          ...previous,
          synthesisedImplicits: next.slice(0, 3),
          corruptedImplicit: null,
          corruptedImplicit2: null,
          eldritchExarch: null,
          eldritchEater: null,
          influences: [],
        };
      });
    } else if (family.kind === 'prefix' || family.kind === 'suffix') {
      updateSlot(family.kind, index, createActiveAffixFromFamily(family, tierIndex));
    }
    setPicker(null);
    pickerButtonRef.current?.focus();
  };

  const renderSubmenu = (kind: PickerKind, index: number) => {
    if (picker?.kind !== kind || picker.index !== index) return null;
    const isImplicitPicker =
      kind === 'corrupted' || kind === 'eldritch_exarch' || kind === 'eldritch_eater' || kind === 'synthesised';
    const valid = pickerFamilies(kind, index);
    const pool = slotPool(kind, index);
    const query = search.trim().toLocaleLowerCase();
    const visible = valid.filter(
      (family) =>
        matchesWorkbenchPool(family.pool, pool) &&
        (!query ||
          `${rangePreview(family.tiers[0]!)} ${preview(family.tiers[0]!)} ${family.tiers.map((tier) => tier.template).join(' ')} ${family.group}`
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
          {(isImplicitPicker
            ? ([kind] as const)
            : (['all', ...explicitPools] as Pool[])
          ).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={pool === id}
              onClick={() => setPool(kind, index, id)}
              className={`${buttonClass} ${pool === id ? 'text-yellow-200 border-yellow-400/70' : 'text-zinc-400'}`}
            >
              {poolLabel(id)} ({valid.filter((family) => matchesWorkbenchPool(family.pool, id)).length}
              )
            </button>
          ))}
          <button
            type="button"
            className={`${buttonClass} ml-auto`}
            aria-label={text('关闭词缀菜单', 'Close affix menu', '關閉詞綴選單')}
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
          aria-label={text('搜索词缀', 'Filter affixes', '搜尋詞綴')}
          placeholder={text('搜索词缀关键词，如 生命 / 抗性 / 移速 / 暴击...', 'Filter affixes...', '搜尋詞綴關鍵詞，如 生命 / 抗性 / 移速 / 暴擊...')}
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
                onClick={() => choose(kind, family, index)}
                className="flex-1 min-w-0 basis-40 text-left p-1 hover:text-yellow-200 cursor-pointer"
              >
                <span className="block break-words text-[11px]">
                  {rangePreview(family.tiers[0]!)}
                </span>
                <span className="flex flex-wrap items-center gap-1 mt-1">
                  {(pool === 'all' || pool === 'essence') && poolBadge(family.pool)}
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
                    title={`${preview(tier)} · ${text('物等', 'ilvl', '物等')} ${tier.ilvl}`}
                    onClick={() => choose(kind, family, index, tierIndex)}
                  >
                    T{tier.tier}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {visible.length === 0 && (
            <p className="text-zinc-500 py-3 text-center text-[11px]">
              {text('没有符合条件的词缀', 'No matching affixes', '沒有符合條件的詞綴')}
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
        <span>{text('数值', 'Roll', '數值')}</span>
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
    const defaultCap = kind === 'prefix' ? baseAffixLimits.prefixes : baseAffixLimits.suffixes;
    const standardCap = kind === 'prefix' ? MAX_PREFIXES : MAX_SUFFIXES;
    return (
      <section
        data-testid={`workbench-${kind}-list`}
        className="rounded-md border border-[#293148] bg-[#0b0e17] p-2.5 space-y-2 min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
          <div className="flex items-center gap-1.5 min-w-0">
            <strong className={kind === 'prefix' ? 'text-sky-300' : 'text-amber-300'}>
              {kind === 'prefix' ? text('前缀', 'Prefixes', '前綴') : text('后缀', 'Suffixes', '後綴')}
            </strong>
            <span className="text-zinc-500 font-mono">
              {slots.filter(Boolean).length}/{slots.length}
            </span>
            {defaultCap !== standardCap && (
              <span
                data-testid={`workbench-${kind}-base-cap`}
                className="rounded border border-indigo-400/35 bg-indigo-500/10 px-1 py-0.5 text-[9px] text-indigo-200"
              >
                {text(`基底 ${defaultCap}`, `Base ${defaultCap}`, `基底 ${defaultCap}`)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {slots.length > defaultCap && (
              <button
                type="button"
                data-testid={`workbench-remove-${kind}-slot`}
                aria-label={
                  kind === 'prefix'
                    ? text('减少前缀槽位', 'Remove extra prefix slot', '減少前綴槽位')
                    : text('减少后缀槽位', 'Remove extra suffix slot', '減少後綴槽位')
                }
                title={
                  kind === 'prefix'
                    ? text('减少 1 个扩展前缀槽位', 'Remove last extra prefix slot', '減少 1 個擴展前綴槽位')
                    : text('减少 1 个扩展后缀槽位', 'Remove last extra suffix slot', '減少 1 個擴展後綴槽位')
                }
                onClick={() => removeSlotAt(kind, slots.length - 1, defaultCap)}
                className={`${buttonClass} !px-1.5 !py-0.5 !text-[10px] text-zinc-400 hover:text-rose-300`}
              >
                −
              </button>
            )}
            {slots.length < MAX_WORKBENCH_AFFIX_SLOTS && (
              <button
                type="button"
                data-testid={`workbench-add-${kind}-slot`}
                title={
                  kind === 'prefix'
                    ? text(
                        `新增前缀槽位（最多 ${MAX_WORKBENCH_AFFIX_SLOTS} 条，适配额外前缀工艺或特殊基底）`,
                        `Add prefix slot (up to ${MAX_WORKBENCH_AFFIX_SLOTS}, e.g. PoE 2 extra prefix or special bases)`,
                        `新增前綴槽位（最多 ${MAX_WORKBENCH_AFFIX_SLOTS} 條，適配額外前綴工藝或特殊基底）`,
                      )
                    : text(
                        `新增后缀槽位（最多 ${MAX_WORKBENCH_AFFIX_SLOTS} 条，适配额外后缀工艺或特殊基底）`,
                        `Add suffix slot (up to ${MAX_WORKBENCH_AFFIX_SLOTS}, e.g. PoE 2 extra suffix or special bases)`,
                        `新增後綴槽位（最多 ${MAX_WORKBENCH_AFFIX_SLOTS} 條，適配額外後綴工藝或特殊基底）`,
                      )
                }
                onClick={() => addExtraSlot(kind)}
                className={`${buttonClass} inline-flex items-center gap-0.5 !px-1.5 !py-0.5 !text-[10px] ${
                  kind === 'prefix'
                    ? 'text-sky-200 border-sky-500/40'
                    : 'text-amber-200 border-amber-500/40'
                }`}
              >
                <Plus className="w-2.5 h-2.5" />
                {text('槽位', 'Slot', '槽位')}
              </button>
            )}
          </div>
        </div>
        {slots.length === 0 && (
          <p className="rounded border border-dashed border-[#2b344b] px-2.5 py-2 text-[10px] text-zinc-500">
            {kind === 'prefix'
              ? text(
                  '该基底默认允许 0 条前缀，可点击上方「+ 槽位」手动扩展',
                  'This base allows 0 prefixes by default. Click "+ Slot" above to expand.',
                  '該基底預設允許 0 條前綴，可點擊上方「+ 槽位」手動擴展',
                )
              : text(
                  '该基底默认允许 0 条后缀，可点击上方「+ 槽位」手动扩展',
                  'This base allows 0 suffixes by default. Click "+ Slot" above to expand.',
                  '該基底預設允許 0 條後綴，可點擊上方「+ 槽位」手動擴展',
                )}
          </p>
        )}
        {slots.map((affix, index) => {
          const isExtraSlot = index >= defaultCap;
          const available = pickerFamilies(kind, index);
          const family = available.find(
            (entry) => entry.id === (affix?.familyId ?? affix?.defId),
          );
          const scale =
            affix
              ? workbenchAffixScale(affix, showCatalyst ? draft.catalyst : '', Math.min(catalystCap, draft.catalystQuality), resistanceMagnitude)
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
                  aria-label={`${kind === 'prefix' ? 'P' : 'S'}${index + 1} ${text('词缀池', 'pool', '詞綴池')}`}
                  onChange={(event) => setPool(kind, index, event.target.value as Pool)}
                  className={`${inputClass} max-w-[150px] !px-1 !text-[10px]`}
                >
                  {(['all', ...explicitPools] as Pool[]).map((pool) => (
                    <option key={pool} value={pool}>
                      {poolLabel(pool)} (
                      {available.filter((entry) => matchesWorkbenchPool(entry.pool, pool)).length})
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
                      ? localizeWorkbenchPreview(affix.template, locale, build.game, affix.tierId, affix.roll, scale)
                      : kind === 'prefix'
                        ? text('选择前缀词缀...', 'Pick Prefix...', '選擇前綴詞綴...')
                        : text('选择后缀词缀...', 'Pick Suffix...', '選擇後綴詞綴...')}
                  </span>
                </button>
                {!affix && isExtraSlot && (
                  <button
                    type="button"
                    data-testid={`workbench-remove-slot-${kind}-${index}`}
                    aria-label={text('移除扩展槽位', 'Remove extra slot', '移除擴展槽位')}
                    title={text('移除该扩展槽位', 'Remove this extra slot', '移除該擴展槽位')}
                    className="p-1 text-zinc-500 hover:text-rose-300 cursor-pointer shrink-0"
                    onClick={() => removeSlotAt(kind, index, defaultCap)}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
                {affix && (
                    <div className="flex flex-wrap items-center gap-1 ml-auto min-w-0">
                    {family && family.tiers.length > 1 && (
                      <select
                        data-testid={`workbench-slot-tier-${kind}-${index}`}
                        value={affix.tierId ?? family.tiers[0]!.id}
                        aria-label={text('词缀阶级', 'Affix tier', '詞綴階級')}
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
                      data-testid={`workbench-toggle-crafted-${kind}-${index}`}
                      aria-pressed={affix.crafted}
                      title={text('切换工艺词缀', 'Toggle crafted mod', '切換工藝詞綴')}
                      onClick={() =>
                        updateSlot(kind, index, {
                          ...affix,
                          crafted: !affix.crafted,
                        })
                      }
                      className={`${buttonClass} !px-1 ${affix.crafted ? 'text-teal-200 border-teal-400/50 bg-teal-500/15' : 'text-zinc-500'}`}
                    >
                      <Wrench className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      data-testid={`workbench-toggle-fractured-${kind}-${index}`}
                      aria-pressed={Boolean(affix.fractured)}
                      title={text('切换分裂词缀', 'Toggle fractured mod', '切換分裂詞綴')}
                      onClick={() =>
                        updateSlot(kind, index, {
                          ...affix,
                          fractured: !affix.fractured,
                        })
                      }
                      className={`${buttonClass} !px-1.5 !py-0.5 !text-[10px] ${affix.fractured ? 'text-amber-200 border-amber-400/60 bg-amber-500/15' : 'text-zinc-500'}`}
                    >
                      {text('分裂', 'Frac', '分裂')}
                    </button>
                    {build.game === 'poe2' && (
                      <button
                        type="button"
                        data-testid={`workbench-toggle-desecrated-${kind}-${index}`}
                        aria-pressed={Boolean(affix.desecrated)}
                        title={text('切换渎灵词缀', 'Toggle desecrated mod', '切換褻瀆詞綴')}
                        onClick={() =>
                          updateSlot(kind, index, {
                            ...affix,
                            desecrated: !affix.desecrated,
                          })
                        }
                        className={`${buttonClass} !px-1.5 !py-0.5 !text-[10px] ${affix.desecrated ? 'text-emerald-200 border-emerald-400/60 bg-emerald-500/15' : 'text-zinc-500'}`}
                      >
                        {text('渎灵', 'Desec', '褻瀆')}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={text('移除词缀', 'Remove affix', '移除詞綴')}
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
                  affixRollLabel(kind, index, locale),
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
            {isJewelMode
              ? (jewelSocketLabel ?? text('珠宝插槽', 'Jewel Socket', '珠寶插槽'))
              : getSlotLabel(locale, selectedSlot)}{' '}
            <span className="text-zinc-500 font-normal">
              ({slotBases.length} {text('基底', 'bases', '基底')})
            </span>
          </span>
        </h3>
        <div className="flex flex-wrap items-center gap-1.5">
          {build.game === 'poe2' && !isJewelMode && (
            <button
              type="button"
              data-testid="workbench-open-crafting-simulator-btn"
              onClick={() => {
                const eqId = build.equipped[selectedSlot];
                const eqItem = equippedItem ?? (eqId ? build.items[eqId] : null);
                openCraftingBench(selectedSlot, eqItem ?? null);
              }}
              className="rounded border border-emerald-500/45 bg-emerald-500/20 hover:bg-emerald-500/30 px-2 py-1 text-[11px] font-semibold text-emerald-200 cursor-pointer shrink-0"
            >
              {text('通货模拟做装台 →', 'Currency Simulator →', '通貨模擬做裝台 →')}
            </button>
          )}
          {equippedItem && (
            <button
              type="button"
              data-testid="workbench-load-equipped-btn"
              className={buttonClass}
              disabled={equippedItem.rarity === 'UNIQUE' && !onOpenUnique}
              onClick={loadEquipped}
            >
              {equippedItem.rarity === 'UNIQUE'
                ? text('传奇定制与腐化', 'Unique customization & corruption', '傳奇定製與汙染')
                : text('载入当前装备', 'Load Equipped', '載入目前裝備')}
            </button>
          )}
          <button
            type="button"
            className={buttonClass}
            onClick={() => {
              setDraft(cleanState(build.game, effectiveSlot, effectiveBase?.entry, effectiveBase?.name));
              setIsPristineDefault(true);
              setBasePickerOpen(false);
              setBaseSearch('');
              setBaseSubtype('all');
              setPicker(null);
              setPools({});
              setFeedback('');
            }}
          >
            {text('重置', 'Reset', '重置')}
          </button>
          <button
            type="button"
            className={`${buttonClass} text-yellow-200 border-yellow-500/40`}
            aria-expanded={craftOpen}
            onClick={() => {
              setCraftOpen((open) => !open);
              setBasePickerOpen(false);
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
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0">
              <button
                ref={basePickerButtonRef}
                type="button"
                data-testid="workbench-base-picker"
                data-base-name={effectiveBase?.name ?? ''}
                data-base-count={slotBases.length}
                aria-expanded={basePickerOpen}
                aria-haspopup="listbox"
                aria-label={text('选择装备基底', 'Select item base', '選擇裝備基底')}
                onClick={() => {
                  setPicker(null);
                  setBasePickerOpen((open) => !open);
                }}
                className="pob-input flex-1 min-w-0 rounded px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 text-left hover:border-yellow-400/60 cursor-pointer"
              >
                <span className="flex items-center gap-1.5 min-w-0 flex-1">
                  <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  {effectiveBaseSubtype && (
                    <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-200 shrink-0">
                      {getBaseSubtypeLabel(effectiveBaseSubtype, locale)}
                    </span>
                  )}
                  <span className="truncate font-medium text-zinc-100 min-w-0">
                    {effectiveBase
                      ? labelBase(effectiveBase.name)
                      : text('选择基底...', 'Select base...', '選擇基底...')}
                  </span>
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform ${basePickerOpen ? 'rotate-180 text-yellow-300' : ''}`}
                />
              </button>
              {!magicOnly && (
                <div
                  data-testid="workbench-rarity-toggle"
                  className="inline-flex items-center rounded border border-[#293148] bg-[#0e1320] p-0.5 shrink-0"
                >
                  {(['RARE', 'MAGIC'] as const).map((rarity) => (
                    <button
                      key={rarity}
                      type="button"
                      data-testid={`workbench-rarity-${rarity.toLowerCase()}`}
                      aria-pressed={activeRarity === rarity}
                      onClick={() => setWorkbenchRarity(rarity)}
                      className={`rounded px-2 py-0.5 text-[11px] font-semibold cursor-pointer ${
                        activeRarity === rarity
                          ? rarity === 'RARE'
                            ? 'bg-yellow-500/25 text-yellow-200'
                            : 'bg-sky-500/25 text-sky-200'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {rarity === 'RARE' ? text('稀有', 'Rare', '稀有') : text('魔法', 'Magic', '魔法')}
                    </button>
                  ))}
                </div>
              )}
              {showQuality && (
                <label className="flex items-center gap-1.5 rounded border border-[#293148] px-2 py-1 text-zinc-400 shrink-0">
                  {text('品质', 'Quality', '品質')}
                  <input
                    data-testid="workbench-quality-input"
                    type="number"
                    min={0}
                    max={qualityCap}
                    value={Math.min(qualityCap, draft.quality)}
                    onChange={(event) =>
                      setDraft((previous) => ({
                        ...previous,
                        quality: Math.max(0, Math.min(qualityCap, Number(event.target.value) || 0)),
                      }))
                    }
                    className={`${inputClass} w-14 !px-1`}
                  />
                </label>
              )}
            </div>
            {!basePickerOpen && (effectiveBaseSummary.stats || effectiveBaseSummary.implicit) && (
              <div
                data-testid="workbench-base-summary"
                className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1 text-[10px] min-w-0"
              >
                {effectiveBaseSummary.stats && (
                  <span className="font-mono text-zinc-400">{effectiveBaseSummary.stats}</span>
                )}
                {effectiveBaseSummary.implicit && (
                  <span className="text-sky-300/90 break-words">
                    {effectiveBaseSummary.implicit}
                  </span>
                )}
              </div>
            )}
            {basePickerOpen && (
              <div
                ref={baseSubmenuRef}
                data-testid="workbench-base-submenu"
                className="rounded-md border border-yellow-500/35 bg-[#0b101d] p-2 space-y-2 min-w-0 w-full"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      autoFocus
                      role="combobox"
                      aria-expanded={true}
                      aria-controls="workbench-base-listbox"
                      aria-autocomplete="list"
                      aria-activedescendant={
                        filteredBases[baseActiveIndex]
                          ? `workbench-base-option-${baseActiveIndex}`
                          : undefined
                      }
                      data-testid="workbench-base-search"
                      value={baseSearch}
                      onChange={(event) => setBaseSearch(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                        if (event.key === 'ArrowDown') {
                          event.preventDefault();
                          moveBaseActiveIndex(baseActiveIndex + 1);
                        } else if (event.key === 'ArrowUp') {
                          event.preventDefault();
                          moveBaseActiveIndex(baseActiveIndex - 1);
                        } else if (event.key === 'Home') {
                          event.preventDefault();
                          moveBaseActiveIndex(0);
                        } else if (event.key === 'End') {
                          event.preventDefault();
                          moveBaseActiveIndex(filteredBases.length - 1);
                        } else if (event.key === 'Enter' && filteredBases.length > 0) {
                          event.preventDefault();
                          const target =
                            filteredBases[baseActiveIndex] ?? filteredBases[0];
                          if (target) selectBase(target.name);
                        }
                      }}
                      aria-label={text('搜索基底或底材', 'Search base or item type', '搜尋基底或底材')}
                      placeholder={text(
                        '搜索基底 / 底材 / 词缀（如 法杖、护盾）...',
                        'Search base, type, or implicit...',
                        '搜尋基底 / 底材 / 詞綴（如 法杖、護盾）...',
                      )}
                      className={`${inputClass} w-full !pl-7 ${baseSearch ? '!pr-7' : ''}`}
                    />
                    {baseSearch && (
                      <button
                        type="button"
                        aria-label={text('清空基底搜索', 'Clear base search', '清空基底搜尋')}
                        onClick={() => setBaseSearch('')}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                    {filteredBases.length}/{slotBases.length}
                  </span>
                  <button
                    type="button"
                    className={`${buttonClass} shrink-0`}
                    aria-label={text('关闭基底菜单', 'Close base menu', '關閉基底選單')}
                    onClick={() => {
                      setBasePickerOpen(false);
                      basePickerButtonRef.current?.focus();
                    }}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                {baseSubtypeOptions.length >= 2 && (
                  <div
                    data-testid="workbench-base-subtypes"
                    className="flex flex-wrap items-center gap-1 min-w-0"
                  >
                    <button
                      type="button"
                      data-testid="workbench-base-subtype-all"
                      aria-pressed={baseSubtype === 'all'}
                      onClick={() => setBaseSubtype('all')}
                      className={`${buttonClass} !px-1.5 !py-0.5 !text-[10px] ${
                        baseSubtype === 'all'
                          ? 'text-yellow-200 border-yellow-400/70 bg-yellow-500/10'
                          : 'text-zinc-400'
                      }`}
                    >
                      {text('全部底材', 'All Types', '全部底材')} ({slotBases.length})
                    </button>
                    {baseSubtypeOptions.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        data-testid={`workbench-base-subtype-${opt.key}`}
                        aria-pressed={baseSubtype === opt.key}
                        onClick={() =>
                          setBaseSubtype((current) => (current === opt.key ? 'all' : opt.key))
                        }
                        className={`${buttonClass} !px-1.5 !py-0.5 !text-[10px] ${
                          baseSubtype === opt.key
                            ? 'text-yellow-200 border-yellow-400/70 bg-yellow-500/10'
                            : 'text-zinc-400'
                        }`}
                      >
                        {opt.label} ({opt.count})
                      </button>
                    ))}
                  </div>
                )}
                <div
                  ref={baseListboxRef}
                  id="workbench-base-listbox"
                  role="listbox"
                  aria-label={text('可选装备基底', 'Available item bases', '可選裝備基底')}
                  className="max-h-60 overflow-y-auto space-y-1 min-w-0"
                >
                  {filteredBases.map((base, optionIndex) => {
                    const isSelected = effectiveBase?.name === base.name;
                    const isActive = optionIndex === baseActiveIndex;
                    const localized = labelBase(base.name);
                    const subtype = getBaseSubtypeKey(base.entry, effectiveSlot, base.name);
                    const summary = baseSummaries.get(base.name) ?? { stats: '', implicit: '' };
                    return (
                      <button
                        key={base.name}
                        id={`workbench-base-option-${optionIndex}`}
                        type="button"
                        role="option"
                        tabIndex={-1}
                        aria-selected={isSelected}
                        data-testid="workbench-base-option"
                        data-base-name={base.name}
                        data-active={isActive ? 'true' : undefined}
                        onMouseEnter={() => setBaseActiveIndex(optionIndex)}
                        onClick={() => selectBase(base.name)}
                        className={`w-full text-left rounded border p-1.5 transition cursor-pointer min-w-0 ${
                          isSelected
                            ? 'border-yellow-400/70 bg-yellow-500/10'
                            : isActive
                              ? 'border-yellow-400/60 bg-[#192236]'
                              : 'border-[#273148] bg-[#131a29] hover:border-yellow-400/50 hover:bg-[#192236]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1 min-w-0">
                          <span className="flex items-center gap-1.5 min-w-0">
                            {isSelected && <Check className="w-3 h-3 text-yellow-300 shrink-0" />}
                            <span
                              className={`text-[11px] font-medium break-words ${
                                isSelected ? 'text-yellow-200' : 'text-zinc-100'
                              }`}
                            >
                              {localized}
                            </span>
                            {locale !== 'en' && localized !== base.name && (
                              <span className="text-[10px] text-zinc-500 truncate">
                                {base.name}
                              </span>
                            )}
                          </span>
                          {subtype && baseSubtype === 'all' && (
                            <span className="rounded border border-zinc-600/40 px-1 py-0.5 text-[9px] text-zinc-400 shrink-0">
                              {getBaseSubtypeLabel(subtype, locale)}
                            </span>
                          )}
                        </div>
                        {(summary.stats || summary.implicit) && (
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] min-w-0">
                            {summary.stats && (
                              <span className="font-mono text-zinc-400">{summary.stats}</span>
                            )}
                            {summary.implicit && (
                              <span className="text-sky-300/90 break-words">
                                {summary.implicit}
                              </span>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })}
                  {filteredBases.length === 0 && (
                    <div className="py-4 text-center space-y-1.5">
                      <p className="text-zinc-500 text-[11px]">
                        {text('没有符合条件的基底', 'No matching bases', '沒有符合條件的基底')}
                      </p>
                      {(baseSearch || baseSubtype !== 'all') && (
                        <button
                          type="button"
                          onClick={() => {
                            setBaseSearch('');
                            setBaseSubtype('all');
                          }}
                          className={`${buttonClass} text-amber-200`}
                        >
                          {text('清除筛选', 'Clear filters', '清除篩選')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
          {(implicitVariantOptions.length > 1 || implicitSkillRange) && (
            <div className="flex flex-wrap items-center gap-2 rounded border border-sky-500/25 bg-[#0d1523] p-2 min-w-0 max-w-full">
              {implicitVariantOptions.length > 1 && (<>
              <label className="text-sky-200 text-[11px] shrink-0" htmlFor="workbench-implicit-variant-select">
                {text('灵体技能 / 基底变体', 'Spirit Skill / Base Variant', '靈體技能 / 基底變體')}
              </label>
              <select
                id="workbench-implicit-variant-select"
                data-testid="workbench-implicit-variant-select"
                value={draft.selectedImplicitVariant ?? implicitVariantOptions[0]!.variantIndex}
                className={`${inputClass} flex-1 min-w-0 max-w-full`}
                onChange={(event) => setDraft((previous) => ({ ...previous, selectedImplicitVariant: Number(event.target.value) }))}
              >
                {implicitVariantOptions.map((option) => (
                  <option key={option.variantIndex} value={option.variantIndex}>
                    {localizedImplicitSkill(option)}
                  </option>
                ))}
              </select>
              </>)}
              {implicitSkillRange && (
              <label className="flex items-center gap-1.5 text-zinc-400 shrink-0" htmlFor="workbench-implicit-skill-level">
                {text('技能等级', 'Skill Level', '技能等級')}
                <input
                  id="workbench-implicit-skill-level"
                  data-testid="workbench-implicit-skill-level"
                  type="number"
                  min={implicitSkillRange.min}
                  max={implicitSkillRange.max}
                  value={draft.implicitSkillLevel ?? 20}
                  className={`${inputClass} w-14 !px-1`}
                  onChange={(event) => setDraft((previous) => ({ ...previous, implicitSkillLevel: Math.max(implicitSkillRange.min, Math.min(implicitSkillRange.max, Number(event.target.value) || implicitSkillRange.min)) }))}
                />
              </label>
              )}
            </div>
          )}
          {showCatalyst && (
            <div className="flex flex-wrap items-center gap-2 rounded border border-fuchsia-500/25 bg-[#10101b] p-2 min-w-0 max-w-full">
              <span className="text-fuchsia-300 text-[11px] shrink-0">
                {text('饰品催化剂品质', 'Jewellery Catalyst', '飾品催化劑品質')}
              </span>
              <select
                value={draft.catalyst}
                aria-label={text('选择催化剂', 'Select Catalyst', '選擇催化劑')}
                className={`${inputClass} flex-1 basis-40 min-w-0 max-w-full`}
                onChange={(event) => {
                  const catalyst = event.target.value;
                  setDraft(previous => ({ ...previous, ...selectWorkbenchCatalyst(previous, catalyst) }));
                }}
              >
                {catalysts.map((catalyst) => (
                  <option key={catalyst.id} value={catalyst.id}>
                    {getCatalystLabel(catalyst, locale)}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-zinc-400 shrink-0">
                {text('催化品质', 'Cat. Q%', '催化品質')} (0–{catalystCap}%)
                <input
                  type="number"
                  min={0}
                  max={catalystCap}
                  value={Math.min(catalystCap, draft.catalystQuality)}
                  disabled={!draft.catalyst}
                  onChange={(event) =>
                    setDraft((previous) => ({
                      ...previous,
                      catalystQuality: Math.max(0, Math.min(catalystCap, Number(event.target.value) || 0)),
                    }))
                  }
                  className={`${inputClass} w-14 !px-1 disabled:opacity-40`}
                />
              </label>
            </div>
          )}
          {build.game === 'poe1' && isPoe1InfluenceableSlot(effectiveSlot) && (
            <div
              data-testid="workbench-poe1-influences"
              className="flex flex-wrap items-center gap-1.5 rounded border border-rose-500/25 bg-[#120e18] p-2 min-w-0"
            >
              <span className="text-rose-200 text-[11px] font-semibold shrink-0">
                {text('势力基底（最多 2 项）', 'Influences (max 2)', '勢力基底（最多 2 項）')}
              </span>
              {POE1_INFLUENCES.map((inf) => {
                const active = activeInfluences.includes(inf.id);
                return (
                  <button
                    key={inf.id}
                    type="button"
                    data-testid={`workbench-influence-${inf.id.toLowerCase()}`}
                    aria-pressed={active}
                    onClick={() => togglePoe1Influence(inf.id)}
                    className={`${buttonClass} !px-2 !py-0.5 !text-[10px] ${
                      active ? 'text-rose-200 border-rose-400/70 bg-rose-500/20' : 'text-zinc-400'
                    }`}
                  >
                    {getPoe1InfluenceLabel(inf.id, locale)}
                  </button>
                );
              })}
              {activeInfluences.length > 0 && (
                <button
                  type="button"
                  onClick={() => setDraft((previous) => ({ ...previous, influences: [] }))}
                  className="ml-auto text-[10px] text-zinc-400 hover:text-rose-300 cursor-pointer"
                >
                  {text('清除势力', 'Clear', '清除勢力')}
                </button>
              )}
            </div>
          )}
          {build.game === 'poe1' && maxPoe1Sockets > 0 && (
            <div
              data-testid="workbench-poe1-sockets"
              className="flex flex-wrap items-center gap-1.5 rounded border border-sky-500/25 bg-[#0c121e] p-2 min-w-0"
            >
              <span className="text-sky-200 text-[11px] font-semibold shrink-0">
                {text('插槽与连线', 'Sockets & Links', '插槽與連線')} ({poe1SocketNodes.length}/{maxPoe1Sockets})
              </span>
              <div className="flex flex-wrap items-center gap-0.5 min-w-0">
                {poe1SocketNodes.map((node, idx) => (
                  <span key={idx} className="inline-flex items-center">
                    <button
                      type="button"
                      data-testid={`workbench-socket-${idx}`}
                      title={text('点击切换颜色 (R/G/B/W/A)', 'Click to cycle color (R/G/B/W/A)', '點擊切換顏色 (R/G/B/W/A)')}
                      onClick={() => {
                        const nextColor =
                          SOCKET_COLOR_CYCLE[(SOCKET_COLOR_CYCLE.indexOf(node.color) + 1) % SOCKET_COLOR_CYCLE.length]!;
                        setPoe1SocketNodes(
                          poe1SocketNodes.map((n, i) => (i === idx ? { ...n, color: nextColor } : n)),
                        );
                      }}
                      className={`w-6 h-6 rounded-full border text-[10px] font-bold font-mono cursor-pointer ${SOCKET_COLOR_STYLES[node.color]}`}
                    >
                      {node.color}
                    </button>
                    {idx < poe1SocketNodes.length - 1 && (
                      <button
                        type="button"
                        data-testid={`workbench-socket-link-${idx}`}
                        aria-pressed={node.linkedToNext}
                        title={text('切换连线', 'Toggle link', '切換連線')}
                        onClick={() =>
                          setPoe1SocketNodes(
                            poe1SocketNodes.map((n, i) =>
                              i === idx ? { ...n, linkedToNext: !n.linkedToNext } : n,
                            ),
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
                {poe1SocketNodes.length < maxPoe1Sockets && (
                  <button
                    type="button"
                    data-testid="workbench-socket-add"
                    onClick={() =>
                      setPoe1SocketNodes([
                        ...poe1SocketNodes.map((n, i) =>
                          i === poe1SocketNodes.length - 1 ? { ...n, linkedToNext: true } : n,
                        ),
                        { color: 'R', linkedToNext: false },
                      ])
                    }
                    className={`${buttonClass} !px-1.5 !py-0.5 !text-[10px] text-sky-200`}
                  >
                    + {text('插槽', 'Socket', '插槽')}
                  </button>
                )}
                {poe1SocketNodes.length > 0 && (
                  <button
                    type="button"
                    data-testid="workbench-socket-remove"
                    onClick={() => setPoe1SocketNodes(poe1SocketNodes.slice(0, -1))}
                    className={`${buttonClass} !px-1.5 !py-0.5 !text-[10px] text-zinc-400`}
                  >
                    −
                  </button>
                )}
                <button
                  type="button"
                  data-testid="workbench-socket-maxlink"
                  onClick={() =>
                    setPoe1SocketNodes(
                      Array.from({ length: maxPoe1Sockets }, (_, idx) => ({
                        color: poe1SocketNodes[idx]?.color ?? 'R',
                        linkedToNext: idx < maxPoe1Sockets - 1,
                      })),
                    )
                  }
                  className={`${buttonClass} !px-1.5 !py-0.5 !text-[10px] text-amber-200`}
                >
                  {maxPoe1Sockets}L
                </button>
                {poe1SocketNodes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPoe1SocketNodes([])}
                    className="text-[10px] text-zinc-400 hover:text-rose-300 cursor-pointer"
                  >
                    {text('清空', 'Clear', '清空')}
                  </button>
                )}
              </div>
            </div>
          )}
          <div className={`grid grid-cols-1 gap-2.5 ${compact ? '' : 'xl:grid-cols-2'}`}>
            {renderSlots('prefix')}
            <div className="space-y-2.5 min-w-0">
              {renderSlots('suffix')}
              {(families.corrupted.length > 0 || Boolean(draft.corruptedImplicit) || Boolean(draft.corruptedImplicit2)) && (
              <section
                data-testid="workbench-corrupted-slot"
                className="rounded-md border border-rose-500/35 bg-[#120b12]/70 p-2.5 space-y-2 min-w-0"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-rose-200">
                  <strong>
                    {text('腐化基底词缀（支持双瓦）', 'Corrupted Implicits (Double Corrupt)', '汙染固定詞綴（支援雙瓦）')}
                  </strong>
                  <span className="text-zinc-500">{families.corrupted.length}</span>
                </div>
                {([0, 1] as const).map((corruptIdx) => {
                  if (corruptIdx === 1 && !draft.corruptedImplicit && !draft.corruptedImplicit2) {
                    return null;
                  }
                  const activeImplicit = corruptIdx === 0 ? draft.corruptedImplicit : draft.corruptedImplicit2;
                  const activeFam = activeImplicit
                    ? pickerFamilies('corrupted', corruptIdx).find((f) => f.id === activeImplicit.familyId)
                    : undefined;
                  const clearImplicit = () =>
                    setDraft((previous) =>
                      corruptIdx === 0
                        ? { ...previous, corruptedImplicit: previous.corruptedImplicit2 ?? null, corruptedImplicit2: null }
                        : { ...previous, corruptedImplicit2: null },
                    );
                  const updateRoll = (roll: number) =>
                    setDraft((previous) =>
                      corruptIdx === 0
                        ? { ...previous, corruptedImplicit: previous.corruptedImplicit ? { ...previous.corruptedImplicit, roll } : null }
                        : { ...previous, corruptedImplicit2: previous.corruptedImplicit2 ? { ...previous.corruptedImplicit2, roll } : null },
                    );
                  const updateTier = (tierId: string) => {
                    const tier = activeFam?.tiers.find((t) => t.id === tierId);
                    if (!tier) return;
                    setDraft((previous) =>
                      corruptIdx === 0
                        ? {
                            ...previous,
                            corruptedImplicit: previous.corruptedImplicit
                              ? { ...previous.corruptedImplicit, tierId: tier.id, families: tier.families, template: tier.template, ilvl: tier.ilvl }
                              : null,
                          }
                        : {
                            ...previous,
                            corruptedImplicit2: previous.corruptedImplicit2
                              ? { ...previous.corruptedImplicit2, tierId: tier.id, families: tier.families, template: tier.template, ilvl: tier.ilvl }
                              : null,
                          },
                    );
                  };
                  return (
                    <div key={corruptIdx} className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-1 min-w-0">
                        <button
                          type="button"
                          data-testid={corruptIdx === 0 ? 'workbench-corrupted-picker' : 'workbench-corrupted-picker-2'}
                          onClick={(event) => openPicker('corrupted', corruptIdx, event.currentTarget)}
                          aria-expanded={picker?.kind === 'corrupted' && picker.index === corruptIdx}
                          className="flex flex-1 min-w-0 basis-36 items-center gap-1 rounded border border-rose-500/25 px-2 py-1.5 text-left text-[11px] text-rose-200 hover:border-rose-400/60 cursor-pointer"
                        >
                          {!activeImplicit && <Plus className="w-3 h-3 shrink-0" />}
                          <span className="break-words min-w-0">
                            {activeImplicit
                              ? localizeWorkbenchPreview(activeImplicit.template, locale, build.game, activeImplicit.tierId, activeImplicit.roll)
                              : corruptIdx === 0
                                ? text('选择腐化基底词缀...', 'Pick Corrupted Implicit...', '選擇汙染固定詞綴...')
                                : text('添加第 2 条腐化词缀（双瓦）...', 'Add 2nd Corrupted Implicit (Double Corrupt)...', '新增第 2 條汙染詞綴（雙瓦）...')}
                          </span>
                        </button>
                        {activeImplicit && activeFam && activeFam.tiers.length > 1 && (
                          <select
                            data-testid={`workbench-corrupted-tier-${corruptIdx}`}
                            value={activeImplicit.tierId}
                            aria-label={text('腐化词缀阶级', 'Corrupted implicit tier', '汙染詞綴階級')}
                            className={`${inputClass} !text-[10px] !px-1 w-32 max-w-full min-w-0`}
                            onChange={(event) => updateTier(event.target.value)}
                          >
                            {activeFam.tiers.map((tier) => (
                              <option key={tier.id} value={tier.id}>
                                {tierLabel(tier)}
                              </option>
                            ))}
                          </select>
                        )}
                        {activeImplicit && (
                          <button
                            type="button"
                            data-testid={corruptIdx === 0 ? 'workbench-corrupted-clear' : 'workbench-corrupted-clear-2'}
                            aria-label={text('移除腐化词缀', 'Clear corrupted implicit', '移除汙染固定詞綴')}
                            className="p-1 text-rose-300 cursor-pointer"
                            onClick={clearImplicit}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      {activeImplicit &&
                        renderRoll(
                          activeImplicit.template,
                          activeImplicit.roll,
                          updateRoll,
                          corruptIdx === 0
                            ? text('腐化基底词缀数值', 'Corrupted implicit roll', '汙染固定詞綴數值')
                            : text('第 2 条腐化词缀数值', '2nd corrupted implicit roll', '第 2 條汙染詞綴數值'),
                        )}
                      {renderSubmenu('corrupted', corruptIdx)}
                    </div>
                  );
                })}
              </section>
              )}
              {build.game === 'poe1' &&
                isPoe1EldritchSlot(effectiveSlot) &&
                (families.eldritch_exarch.length > 0 || families.eldritch_eater.length > 0) && (
                  <section
                    data-testid="workbench-eldritch-slot"
                    className="rounded-md border border-indigo-500/35 bg-[#0e1020]/80 p-2.5 space-y-2 min-w-0"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-indigo-200">
                      <strong>{text('古灵基底词缀（炽阳 / 吞噬）', 'Eldritch Implicits (Exarch / Eater)', '古靈基底詞綴（熾陽 / 吞噬）')}</strong>
                      <span className="text-[10px] text-zinc-500">
                        {text('与腐化/追忆互斥', 'Exclusive w/ Corrupted/Synth', '與汙染/追憶互斥')}
                      </span>
                    </div>
                    {(
                      [
                        ['eldritch_exarch', draft.eldritchExarch, 'red', text('炽阳基底', 'Searing Exarch', '熾陽基底'), 'workbench-exarch-picker'],
                        ['eldritch_eater', draft.eldritchEater, 'indigo', text('吞噬基底', 'Eater of Worlds', '吞噬基底'), 'workbench-eater-picker'],
                      ] as const
                    ).map(([kind, active, tone, label, testId]) => {
                      const fam = active ? families[kind].find((f) => f.id === active.familyId) : undefined;
                      const setField = (val: ActiveCorruptedImplicit | null) =>
                        setDraft((previous) => ({
                          ...previous,
                          ...(kind === 'eldritch_exarch' ? { eldritchExarch: val } : { eldritchEater: val }),
                        }));
                      return (
                        <div key={kind} className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-1 min-w-0">
                            <span
                              className={`rounded border px-1 py-0.5 text-[9px] font-semibold shrink-0 ${
                                tone === 'red'
                                  ? 'border-red-500/50 text-red-300 bg-red-500/10'
                                  : 'border-indigo-400/50 text-indigo-200 bg-indigo-500/10'
                              }`}
                            >
                              {label}
                            </span>
                            <button
                              type="button"
                              data-testid={testId}
                              onClick={(event) => openPicker(kind, 0, event.currentTarget)}
                              aria-expanded={picker?.kind === kind}
                              className="flex flex-1 min-w-0 basis-36 items-center gap-1 rounded border border-[#34405a] px-2 py-1 text-left text-[11px] text-zinc-200 hover:border-indigo-400/60 cursor-pointer"
                            >
                              {!active && <Plus className="w-3 h-3 shrink-0" />}
                              <span className="break-words min-w-0">
                                {active
                                  ? localizeWorkbenchPreview(active.template, locale, build.game, active.tierId, active.roll)
                                  : `${text('选择', 'Pick ', '選擇')}${label}...`}
                              </span>
                            </button>
                            {active && fam && fam.tiers.length > 1 && (
                              <select
                                value={active.tierId}
                                aria-label={`${label} ${text('阶级', 'tier', '階級')}`}
                                className={`${inputClass} !text-[10px] !px-1 w-32 max-w-full min-w-0`}
                                onChange={(event) => {
                                  const tier = fam.tiers.find((t) => t.id === event.target.value);
                                  if (tier) {
                                    setField({ ...active, tierId: tier.id, template: tier.template, ilvl: tier.ilvl });
                                  }
                                }}
                              >
                                {fam.tiers.map((tier) => (
                                  <option key={tier.id} value={tier.id}>
                                    {tierLabel(tier)}
                                  </option>
                                ))}
                              </select>
                            )}
                            {active && (
                              <button
                                type="button"
                                aria-label={`${text('清除', 'Clear ', '清除')}${label}`}
                                className="p-1 text-zinc-400 hover:text-rose-300 cursor-pointer"
                                onClick={() => setField(null)}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                          {active &&
                            renderRoll(
                              active.template,
                              active.roll,
                              (roll) => setField({ ...active, roll }),
                              `${label} ${text('数值', 'roll', '數值')}`,
                            )}
                          {renderSubmenu(kind, 0)}
                        </div>
                      );
                    })}
                  </section>
                )}
              {build.game === 'poe1' && families.synthesised.length > 0 && (
                <section
                  data-testid="workbench-synthesised-slot"
                  className="rounded-md border border-blue-500/35 bg-[#0b1220]/80 p-2.5 space-y-2 min-w-0"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-blue-200">
                    <strong>
                      {text('追忆基底词缀（1–3 条）', 'Synthesised Implicits (1–3)', '追憶基底詞綴（1–3 條）')}
                    </strong>
                    <span className="text-zinc-500">
                      {(draft.synthesisedImplicits ?? []).length}/3
                    </span>
                  </div>
                  {Array.from(
                    { length: Math.min(3, (draft.synthesisedImplicits ?? []).length + 1) },
                    (_, synthIdx) => {
                      const active = (draft.synthesisedImplicits ?? [])[synthIdx];
                      const activeSynthFam = active
                        ? families.synthesised.find((f) => f.id === active.familyId)
                        : undefined;
                      return (
                        <div key={synthIdx} className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-1 min-w-0">
                            <button
                              type="button"
                              data-testid={`workbench-synth-picker-${synthIdx}`}
                              onClick={(event) => openPicker('synthesised', synthIdx, event.currentTarget)}
                              aria-expanded={picker?.kind === 'synthesised' && picker.index === synthIdx}
                              className="flex flex-1 min-w-0 basis-36 items-center gap-1 rounded border border-blue-500/30 px-2 py-1 text-left text-[11px] text-blue-200 hover:border-blue-400/60 cursor-pointer"
                            >
                              {!active && <Plus className="w-3 h-3 shrink-0" />}
                              <span className="break-words min-w-0">
                                {active
                                  ? localizeWorkbenchPreview(active.template, locale, build.game, active.tierId, active.roll)
                                  : text(`选择追忆基底 ${synthIdx + 1}...`, `Pick Synthesised Implicit ${synthIdx + 1}...`, `選擇追憶基底 ${synthIdx + 1}...`)}
                              </span>
                            </button>
                            {active && activeSynthFam && activeSynthFam.tiers.length > 1 && (
                              <select
                                data-testid={`workbench-synth-tier-${synthIdx}`}
                                value={active.tierId}
                                aria-label={text('追忆词缀阶级', 'Synthesised implicit tier', '追憶詞綴階級')}
                                className={`${inputClass} !text-[10px] !px-1 w-32 max-w-full min-w-0`}
                                onChange={(event) => {
                                  const tier = activeSynthFam.tiers.find((t) => t.id === event.target.value);
                                  if (!tier) return;
                                  setDraft((previous) => ({
                                    ...previous,
                                    synthesisedImplicits: (previous.synthesisedImplicits ?? []).map((item, i) =>
                                      i === synthIdx
                                        ? { ...item, tierId: tier.id, template: tier.template, ilvl: tier.ilvl }
                                        : item,
                                    ),
                                  }));
                                }}
                              >
                                {activeSynthFam.tiers.map((tier) => (
                                  <option key={tier.id} value={tier.id}>
                                    {tierLabel(tier)}
                                  </option>
                                ))}
                              </select>
                            )}
                            {active && (
                              <button
                                type="button"
                                aria-label={text('移除追忆词缀', 'Remove synthesised implicit', '移除追憶詞綴')}
                                className="p-1 text-blue-300 hover:text-rose-300 cursor-pointer"
                                onClick={() =>
                                  setDraft((previous) => ({
                                    ...previous,
                                    synthesisedImplicits: (previous.synthesisedImplicits ?? []).filter((_, i) => i !== synthIdx),
                                  }))
                                }
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                          {active &&
                            renderRoll(
                              active.template,
                              active.roll,
                              (roll) =>
                                setDraft((previous) => ({
                                  ...previous,
                                  synthesisedImplicits: (previous.synthesisedImplicits ?? []).map((item, i) =>
                                    i === synthIdx ? { ...item, roll } : item,
                                  ),
                                })),
                              text(`追忆词缀 ${synthIdx + 1} 数值`, `Synthesised implicit ${synthIdx + 1} roll`, `追憶詞綴 ${synthIdx + 1} 數值`),
                            )}
                          {renderSubmenu('synthesised', synthIdx)}
                        </div>
                      );
                    },
                  )}
                </section>
              )}
            </div>
          </div>
          {draft.preservedCustomExplicits.length > 0 && (
            <details open className="rounded border border-amber-500/25 p-2 text-[11px]">
              <summary className="text-amber-200 cursor-pointer">
                {text('保留的额外词缀', 'Preserved extra mods', '保留的額外詞綴')} (
                {draft.preservedCustomExplicits.length})
              </summary>
              <div className="flex flex-wrap gap-1 mt-2">
                {draft.preservedCustomExplicits.map((line, index) => (
                  <span
                    key={`${index}-${line}`}
                    className="flex items-start gap-1 min-w-0 max-w-full rounded bg-[#1b1b24] px-2 py-1 text-zinc-300"
                  >
                    <span className="break-words min-w-0">{localizeStatLine(line, locale, build.game)}</span>
                    <button
                      type="button"
                      aria-label={text('移除额外词缀', 'Remove extra mod', '移除額外詞綴')}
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
          <div className="rounded border border-yellow-500/30 bg-[#0a0d14] p-2.5 flex items-center justify-between gap-2">
            <div
              aria-live="polite"
              className="min-w-0 flex-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]"
            >
              {slotError ? <span role="status" className="text-rose-400">{slotError}</span> : delta ? (
                (
                  [
                    ['DPS', delta.DPS, 'DPS', 'DPS', 'DPS'],
                    ['Life', delta.Life, '生命', 'Life', '生命'],
                    ['ES', delta.ES, '护盾', 'ES', '護盾'],
                    ['Ward', delta.Ward, '结界', 'Ward', '結界'],
                    ['EHP', delta.EHP, '有效血池', 'EHP', '有效血池'],
                  ] as const
                ).map(([key, value, zhCn, en, zhTw]) => (
                  <span key={key} className={value >= 0 ? 'text-emerald-300' : 'text-rose-400'}>
                    Δ{uiText(locale, zhCn, en, zhTw)}: {value >= 0 ? '+' : ''}
                    {Math.round(value).toLocaleString()}
                    {key === 'DPS' && calc.offence.totalDps > 0
                      ? ` (${((value / calc.offence.totalDps) * 100).toFixed(1)}%)`
                      : ''}
                  </span>
                ))
              ) : (
                <span className="font-sans text-zinc-500">
                  {text('正在模拟词缀收益...', 'Simulating crafted item delta...', '正在模擬詞綴收益...')}
                </span>
              )}
            </div>
            <button
              type="button"
              data-testid="workbench-equip-btn"
              disabled={!craftedDraftItem || !!slotError}
              className="shrink-0 rounded border border-yellow-400/60 bg-yellow-500/20 px-3 py-1.5 text-xs font-semibold text-yellow-200 hover:bg-yellow-500/30 disabled:opacity-40 cursor-pointer whitespace-nowrap"
              onClick={() => {
                if (!craftedDraftItem || slotError) return;
                const item = {
                  ...craftedDraftItem,
                  id: `craft_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                };
                if (isJewelMode) {
                  socketJewel(jewelSocketNodeId!, item);
                  onSocketJewel?.(item, jewelSocketNodeId!);
                  return;
                }
                addItem(item, targetSlot);
                equipItem(targetSlot, item.id);
                if ((targetSlot.startsWith('Flask ') || targetSlot.startsWith('Charm ')) && !build.activeFlaskSlots?.[targetSlot]) {
                  toggleFlaskActive(targetSlot);
                }
                onEquipped(item, targetSlot);
              }}
            >
              {isJewelMode
                ? text('制作并镶嵌', 'Craft & Socket', '製作並鑲嵌')
                : text('制作并装备', 'Craft & Equip', '製作並裝備')}
              {!isJewelMode && targetSlot !== selectedSlot && ` → ${getSlotLabel(locale, targetSlot)}`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
