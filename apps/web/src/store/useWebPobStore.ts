import { create } from 'zustand';
import type { Poe2TimelessTreeHandoff } from '../utils/poe2/poe2TimelessCanvasPreview';
import { reconcileCharacterImportEquipment, reconcileCharacterImportSkills } from '@webpob/codec';
import {
  POE2_PLANNER_MAX_META_LENGTH,
  POE2_PLANNER_MAX_SLOT_TEXT_LENGTH,
  POE2_PLANNER_MAX_TEXT_LENGTH,
  getWeaponSetForSlot,
  getWeaponSlotsForSet,
  hasSpecAllocationOrder,
  hasThirdWeaponSetState,
  isOffHandWeaponSlot,
  isValidPoe2PlannerSlot,
  normalizePoe2PlannerSlotNoteMode,
  reconcileBuildBossPresetConfig,
  reconcileSpecAllocationOrder,
  sliceUtf16Safe,
  syncChargeOverridesInConfigPatch,
} from '@webpob/core';
import {
  buildPoe2StarterCandidates,
  getPoe2ClassesForTree,
  isPoe2CharacterCompatible,
  isUntouchedStarterBuild,
  migratePersistedPoe2Build,
  POE2_CURRENT_TREE_EPOCH,
  POE2_TREE_EPOCH_KEY,
  poe2TreeCompatibilityError,
  withPoe2DefaultTree,
} from '../utils/poe2/poe2TreeCompatibility';
import { reconcilePoe2CharmSlots } from '../utils/poe2/poe2PassivePoints';
import { reconcilePoe2Unlocks } from '../utils/poe2/poe2UnlockTransition';
import type {
  Build,
  BuildConfig,
  CalcOutput,
  EquipmentSlotId,
  GameId,
  Item,
  Locale,
  PassiveTreeData,
  Poe2BuildPlannerMetadata,
  Poe2PlannerSlotNote,
  SkillSetSpec,
  TreePaintMode,
  WeaponSetId,
} from '@webpob/core';
import {
  areNodeUnlockConstraintsMet,
  configureDataCdnBase,
  createEmptyBuild,
  fetchVersionedDataJson,
  findMutuallyExclusiveMultipleChoiceOptionIds,
  findShortestPathToNode,
  getAscendancyStartNodeId,
  getClassesForGame,
  getGemsForGame,
  getItemModsForGame,
  getLatestTreeVersion,
  getSampleBuild,
  getTreeForGame,
  hasOfficialPoe2SpectresLoaded,
  hasOfficialTreeLoaded,
  hasLocaleOverlayLoaded,
  isBloodlineAscendancyId,
  isUnallocatablePlaceholderNode,
  isWeaponSetDisallowedNode,
  loadDataManifest,
  loadLocaleOverlay,
  loadOfficialBaseItems,
  loadOfficialClasses,
  loadOfficialClusterNotables,
  loadOfficialCraftMods,
  loadOfficialGems,
  loadOfficialGameConstants,
  loadOfficialItemMods,
  loadOfficialPassiveMods,
  loadOfficialPoe2Runes,
  loadOfficialPoe2Spectres,
  loadOfficialStatMatcher,
  loadOfficialTree,
  loadOfficialUniques,
  normalizeAscendancyTreeKey,
  normalizeTreeVersion,
  OFFICIAL_POE1_WITCH_SAMPLE_NODES,
  removePassiveNodeWithWeaponSets,
  resolveCanonicalPassiveNodeId,
  resolvePassiveUnlockSet,
  syncEnemyConfigForCharacterLevel,
} from '@webpob/data';
import { loadOfficialItemTemplates, uiText, type OfficialItemTemplateTuple } from '@webpob/i18n';
import {
  pinLegacyEquippedSkillGroupItemIds,
  reconcileGrantedSkillGroups,
  resolveActiveAlternateClassStartIds,
  resolveActiveTreeReachability,
  type BestDpsSkillSelection,
} from '@webpob/calc';
import { addItemToBuild, normalizeActiveBuildSets, socketJewelInBuild } from '../utils/itemBuildTransition';
import { reconcilePoe2MainHandOffHand } from '../utils/itemSlotRules';
import { createEmptyCalcOutput } from '../utils/emptyCalcOutput';
import { calculateBuildInWorker, pickBestSkillInWorker, warmCalcWorker } from '../workers/calcWorkerClient';
import { withPassiveNodeOverride, type PassiveNodeOverride } from '../utils/poe1/tattooEditor';
import { canAllocateDisconnectedNode, pruneInvalidJumpNodes } from '../utils/passiveJumpAlloc';
import {
  CLUSTER_NODE_SIGNAL_BIT,
  POE1_NESTED_PROXY_SOCKET_IDS,
  pruneDisconnectedClusterSubgraphNodes,
  synthesizePoE1ClusterSubgraphs,
  toggleClusterSubgraphNode,
} from '../utils/poe1/clusterSubgraphLayout';

import { defaultExperiments, loadPersistedExperiments, parseExperimentQuery, resolveInitialExperiments, savePersistedExperiments, type ExperimentId, type Experiments } from '../utils/experiments';
import {
  clearTabDraft,
  computeBuildFingerprint,
  computeUrlImportSignature,
  consumeExplicitBuildReset,
  consumePreserveDraftAcrossReload,
  getDraftClearAndDeleteRevision,
  getDraftSnapshotRevision,
  isValidBuild,
  listDraftSnapshots,
  markUrlImported,
  readLatestDurableRecoverySnapshot,
  readTabDraft,
  readTabDraftStaleAt,
  saveDraftSnapshot,
  shouldSkipAlreadyImportedUrl,
  subscribeDraftSnapshotsChanged,
  writeBeforeReplaceRescue,
  writeTabDraft,
  type AutosaveStatus,
  type DraftSnapshotReason,
  type DraftSnapshotRecord,
} from '../storage/draftAutosave';
import { registerDraftFlushHook } from '../utils/lazyWithRetry';
import { listSavedBuilds, requestPersistentStorage, saveBuildRecord, type SaveBuildRecordResult, type SavedBuildRecord } from '../storage/buildLibrary';

if (import.meta.env.VITE_DATA_CDN_BASE && import.meta.env.MODE !== 'test') {
  configureDataCdnBase(import.meta.env.VITE_DATA_CDN_BASE);
}

// Compare against the main skill's weapon set. Only the active item set
// participates, since an item can occupy a different hand in another loadout.
export function weaponComparisonSlot(build: Build, slot: EquipmentSlotId): EquipmentSlotId {
  if (build.game !== 'poe2' || !getWeaponSetForSlot(slot)) return slot;
  const group = build.skills.find(g => g.id === build.mainSkillGroupId) ?? build.skills.find(g => g.enabled);
  const allowed = group?.weaponSets;
  const set = getWeaponSetForSlot(group?.slot) ??
    (allowed?.length && !allowed.includes(build.activeWeaponSet) ? allowed[0]! : build.activeWeaponSet);
  const { main, off } = getWeaponSlotsForSet(set);
  const itemId = build.equipped[slot];
  if (itemId && itemId === build.equipped[off]) return off;
  if (itemId && itemId === build.equipped[main]) return main;
  return isOffHandWeaponSlot(slot) ? off : main;
}

export type ActiveTab = 'overview' | 'compare' | 'tree' | 'skills' | 'allies' | 'items' | 'craft' | 'calcs' | 'config' | 'import' | 'notes';
export type { TreePaintMode };

export interface CraftBenchHandoff {
  slot: EquipmentSlotId;
  item: Item | null;
  nonce: number;
}

export interface FlushDraftResult {
  ok: boolean;
  durable: boolean;
  idbDurable: boolean;
  storage: 'idb' | 'localStorage' | 'sessionStorage' | 'memory' | 'none';
}

export interface RestoreDraftGuard {
  expectedMutationSeq?: number;
  expectedSessionEpoch?: number;
  isCancelled?: () => boolean;
}

export interface RestoreDraftResult {
  ok: boolean;
  backedUpDurable: boolean;
  aborted?: boolean;
  reason?: 'stale' | 'backup-failed';
}

interface WebPobState {
  experiments: Experiments;
  setExperimentEnabled: (id: ExperimentId, enabled: boolean) => void;
  resetExperiments: () => void;
  locale: Locale;
  activeTab: ActiveTab;
  importFocusNonce: number;
  pendingFocusNodeId: number | null;
  focusPassiveNode: (nodeId: number) => void;
  pendingPoe2TimelessFinder: Poe2TimelessTreeHandoff | null;
  openPoe2TimelessFinderOnTree: (handoff: Poe2TimelessTreeHandoff) => void;
  clearPendingPoe2TimelessFinder: () => void;
  craftHandoff: CraftBenchHandoff | null;
  treePaintMode: TreePaintMode;
  treeFocusMode: boolean;
  corsProxyUrl: string;
  dataLoading: boolean;
  calcReady: boolean;
  calcError: string | null;
  treeRevision: number;
  treeVersionError: string | null;
  buildSessionEpoch: number;
  build: Build;
  calc: CalcOutput;
  past: Build[];
  future: Build[];
  canUndo: boolean;
  canRedo: boolean;
  autosaveStatus: AutosaveStatus;
  lastAutosavedAt: number | null;
  autosaveError: string | null;
  autosaveSnapshotCount: number;
  autosaveSnapshotRevision: number;
  autosaveIdbConfirmed: boolean;
  autosaveTabSessionOk: boolean;
  recoverableDraft: DraftSnapshotRecord | null;
  lastManualSavedAt: number | null;
  lastManualSavedName: string | null;
  lastManualSaveError: string | null;
  libraryRevision: number;
  savedBuildCount: number;
  lastManualSavedId: string | null;
  lastManualSavedBuild: Build | null;
  libraryModalRequest: { tab: 'saved' | 'drafts'; highlightBuildId?: string; nonce: number } | null;
  refreshSavedBuildCount: () => Promise<void>;
  openBuildLibraryModal: (tab?: 'saved' | 'drafts', highlightBuildId?: string) => void;
  clearBuildLibraryModalRequest: () => void;

  // Actions
  getBuildMutationSeq: () => number;
  flushDraftNow: (reason?: DraftSnapshotReason) => Promise<FlushDraftResult>;
  saveCurrentBuildToLibrary: (opts?: { asNewCopy?: boolean }) => Promise<SaveBuildRecordResult & { record: SavedBuildRecord }>;
  clearManualSaveError: () => void;
  restoreDraftFromSnapshot: (snapshotBuild: Build, guard?: RestoreDraftGuard) => Promise<RestoreDraftResult>;
  dismissRecoverableDraft: () => void;
  acceptRecoverableDraft: () => Promise<boolean>;
  refreshAutosaveSnapshotCount: () => Promise<void>;
  retryCalc: () => Promise<void>;
  transformBuild: (updater: (cur: Build) => Build) => void;
  updatePoe2PlannerMeta: (patch: Partial<Pick<Poe2BuildPlannerMetadata, 'name' | 'author' | 'description'>>) => void;
  setPoe2PlannerSlotNote: (slot: EquipmentSlotId, note: Poe2PlannerSlotNote | null) => void;
  undo: () => void;
  redo: () => void;
  ensureOfficialDataLoaded: (
    game?: GameId,
    treeVersion?: string,
    options?: { forUrlImport?: boolean },
  ) => Promise<void>;
  ensureBuildCodecDataLoaded: (game?: GameId) => Promise<void>;
  ensureSecondaryDataLoaded: (game?: GameId) => Promise<void>;
  ensureLocaleOverlayLoaded: (game?: GameId, locale?: Locale) => Promise<void>;
  setLocale: (locale: Locale) => void;
  setActiveTab: (tab: ActiveTab) => void;
  openImportTab: () => void;
  openCraftingBench: (slot: EquipmentSlotId, item?: Item | null) => void;
  clearCraftHandoff: () => void;
  setTreePaintMode: (mode: TreePaintMode) => void;
  setTreeFocusMode: (enabled: boolean) => void;
  toggleTreeFocusMode: () => void;
  setCorsProxyUrl: (url: string) => void;
  switchGame: (game: GameId) => void;
  loadSampleBuild: (game?: GameId) => Promise<boolean>;
  createNewBuild: (game?: GameId) => void;
  replaceBuild: (
    nextBuild: Build,
    options?: {
      autoPickBestSkill?: boolean;
      reconcileCharacterSkills?: boolean;
      skipBeforeReplaceBackup?: boolean;
      fromColdStartRecovery?: boolean;
      expectedMutationSeq?: number;
      expectedSessionEpoch?: number;
      isCancelled?: () => boolean;
    },
  ) => Promise<boolean>;
  autoPickBestDpsSkill: () => Promise<BestDpsSkillSelection | null>;

  // Character & Tree
  setBuildMeta: (patch: Partial<Pick<Build, 'name' | 'level' | 'classId' | 'ascendancyId' | 'secondaryAscendancyId' | 'activeWeaponSet' | 'bandit' | 'notes'>>) => void;
  setTreeVersion: (treeVersion: string) => Promise<void>;
  togglePassiveNode: (nodeId: number) => void;
  unallocatePassiveNode: (nodeId: number) => void;
  setAttributeOverride: (nodeId: number, attr: 'str' | 'dex' | 'int' | null) => void;
  setMasteryEffect: (nodeId: number, effectText: string | null) => void;
  setPassiveNodeOverride: (nodeId: number, override: PassiveNodeOverride | null) => void;
  socketJewel: (nodeId: number, item: Item | null) => void;
  resetPassiveTree: () => void;
  switchTreeSpec: (index: number) => void;
  addTreeSpec: (title: string, cloneCurrent?: boolean) => void;
  deleteTreeSpec: (index: number) => void;
  renameTreeSpec: (index: number, title: string) => void;
  reorderTreeSpecs: (fromIndex: number, toIndex: number) => void;

  // Skills
  setMainSkillGroup: (groupId: string) => void;
  addSkillGroup: () => void;
  addGrantedSkillGroup: (opts: {
    label: string;
    gemId: string;
    level: number;
    source: string;
    slot?: EquipmentSlotId;
    sourceItemId?: string;
    weaponSets?: WeaponSetId[];
  }) => void;
  removeSkillGroup: (groupId: string) => void;
  toggleSkillGroup: (groupId: string) => void;
  updateSkillGroup: (groupId: string, patch: { label?: string; slot?: EquipmentSlotId; weaponSets?: WeaponSetId[]; mainActiveSkillIndex?: number; includeInFullDps?: boolean }) => void;
  addGemToGroup: (groupId: string, gemId: string) => void;
  removeGemFromGroup: (groupId: string, instanceId: string) => void;
  updateGem: (groupId: string, instanceId: string, patch: { level?: number; quality?: number; enabled?: boolean; count?: number; stageCount?: number; skillPart?: number; statSetIndex?: number; skillMinion?: string; skillMinionSkill?: number; nameSpec?: string }) => void;
  switchSkillSet: (index: number) => void;
  addSkillSet: (title: string, cloneCurrent?: boolean) => void;
  deleteSkillSet: (index: number) => void;

  // Items
  addItem: (item: Item, autoEquipSlot?: EquipmentSlotId | string) => void;
  updateItem: (item: Item) => void;
  equipItem: (slot: EquipmentSlotId | string, itemId: string) => void;
  unequipSlot: (slot: EquipmentSlotId | string) => void;
  toggleFlaskActive: (slot: EquipmentSlotId) => void;
  switchItemSet: (index: number) => void;
  addItemSet: (title: string, cloneCurrent?: boolean) => void;
  deleteItemSet: (index: number) => void;

  // Config
  updateConfig: (patch: Partial<BuildConfig>) => void;
}

const STORAGE_KEY = 'webpob_state_v1';
const AUTOSAVE_DEBOUNCE_MS = 2_500;
export const PERIODIC_SNAPSHOT_INTERVAL_MS = 120_000;

const FALLBACK_POE1_WITCH_SAMPLE_NODES = [
  1100, 2001, 2002, 2003,
  3101, 3102, 3103, 3104, 3105, 3106,
  3201, 3202, 3203, 3204,
];

function isStarterSampleId(id: string | undefined): boolean {
  return id === 'sample-poe1-arc' || id === 'sample-poe2-spark';
}

function isCurrentBuildUntouchedStarter(build: Build): boolean {
  if (!isStarterSampleId(build.id)) return false;
  const sample = getSampleBuild(build.game);
  const candidates: Build[] =
    build.game === 'poe2'
      ? buildPoe2StarterCandidates(sample)
      : [
          sample,
          {
            ...sample,
            tree: {
              ...sample.tree,
              allocatedNodeIds: FALLBACK_POE1_WITCH_SAMPLE_NODES,
              weaponSet1NodeIds: [],
              weaponSet2NodeIds: [],
            },
          },
          {
            ...sample,
            tree: {
              ...sample.tree,
              allocatedNodeIds: OFFICIAL_POE1_WITCH_SAMPLE_NODES,
              weaponSet1NodeIds: [],
              weaponSet2NodeIds: [],
            },
          },
        ];
  return candidates.some((candidate) => isUntouchedStarterBuild(build, candidate));
}

let savedCountRequest = 0;
let persistenceRequested = false;

function requestLibraryPersistenceOnce() {
  if (persistenceRequested) return;
  persistenceRequested = true;
  const key = 'webpob.libraryPersistenceRequested';
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
  } catch { /* Session storage may be disabled. */ }
  void requestPersistentStorage().catch(() => undefined);
}

function localizeManualSaveError(rawError: string | undefined, locale: Locale): string {
  const msg = (rawError ?? '').trim();
  if (/superseded/i.test(msg)) {
    return uiText(
      locale,
      '保存已取消：本地构筑库中已存在更新版本的同构筑记录，请刷新后重试。',
      'Save skipped: a newer version of this build is already saved in the library. Refresh and try again.',
      '儲存已取消：本地構築庫中已存在更新版本的同構築紀錄，請重新整理後再試。',
    );
  }
  if (/timed?\s*out/i.test(msg)) {
    return uiText(
      locale,
      '保存失败：浏览器本地数据库响应超时，请稍后重试或导出 PoB 分享码备份。',
      'Save failed: browser database timed out. Please retry or export your PoB code as a backup.',
      '儲存失敗：瀏覽器本地資料庫回應逾時，請稍後重試或匯出 PoB 分享碼備份。',
    );
  }
  return uiText(
    locale,
    '保存失败：浏览器本地存储不可用或已满，请先导出 PoB 分享码备份。',
    'Save failed: browser storage is unavailable or full. Please export your PoB code as a backup.',
    '儲存失敗：瀏覽器本地儲存無法寫入或已滿，請先匯出 PoB 分享碼備份。',
  );
}

type LocalStorageReadResult =
  | { status: 'ok'; value: string }
  | { status: 'missing'; value: null }
  | { status: 'error'; value: null };

function readLocalStorageSafe(key: string): LocalStorageReadResult {
  try {
    const value = localStorage.getItem(key);
    return value === null ? { status: 'missing', value: null } : { status: 'ok', value };
  } catch {
    return { status: 'error', value: null };
  }
}

function writeLocalStorageState(
  build: Build,
  locale: Locale,
  preSerializedBuildJson?: string,
  savedAt?: number,
): { ok: boolean; error?: string } {
  const effectiveSavedAt =
    typeof savedAt === 'number' && Number.isFinite(savedAt) ? savedAt : Date.now();
  try {
    const buildJson = preSerializedBuildJson ?? JSON.stringify(build);
    localStorage.setItem(
      STORAGE_KEY,
      `{"build":${buildJson},"locale":${JSON.stringify(locale)},"savedAt":${effectiveSavedAt}}`,
    );
  } catch (err) {
    // Invalidate any stale V1 snapshot in localStorage so it can never silently
    // shadow a newer V2 persisted in sessionStorage or IndexedDB.
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore secondary removal error
    }
    try {
      localStorage.setItem(
        STORAGE_KEY,
        `{"__stale":true,"savedAt":${effectiveSavedAt}}`,
      );
    } catch {
      // ignore secondary sentinel write error
    }
    const error =
      err instanceof Error
        ? err.name === 'QuotaExceededError'
          ? 'QuotaExceededError'
          : err.message || err.name
        : String(err);
    return { ok: false, error: error || 'quota' };
  }
  if (build.game === 'poe2') {
    try {
      localStorage.setItem(POE2_TREE_EPOCH_KEY, POE2_CURRENT_TREE_EPOCH);
    } catch {
      // ignore epoch key quota failure once primary build state is written
    }
  }
  return { ok: true };
}

let lastPersistedStateRef: { build: Build; locale: Locale; lsOk: boolean; tabOk: boolean } | null = null;

function persistToBrowserStorage(
  build: Build,
  locale: Locale,
): { status: AutosaveStatus; savedAt: number; error: string | null; lsOk: boolean; tabOk: boolean } {
  const savedAt = Date.now();
  let buildJson: string | undefined;
  try {
    buildJson = JSON.stringify(build);
  } catch {
    buildJson = undefined;
  }
  const lsResult = writeLocalStorageState(build, locale, buildJson, savedAt);
  const tabOk = writeTabDraft(build, locale, {
    storageFallback: !lsResult.ok,
    preSerializedBuildJson: buildJson,
    savedAt,
  });
  if (lsResult.ok || tabOk) {
    lastPersistedStateRef = { build, locale, lsOk: lsResult.ok, tabOk };
  } else {
    lastPersistedStateRef = null;
  }
  return {
    status: lsResult.ok ? 'saved' : tabOk ? 'fallback-idb' : 'error',
    savedAt,
    error: lsResult.ok ? null : (lsResult.error ?? 'quota'),
    lsOk: lsResult.ok,
    tabOk,
  };
}

export function hasPendingUrlBuildImport(loc?: Pick<Location, 'search' | 'hash'>): boolean {
  const target = loc ?? (typeof window !== 'undefined' ? window.location : undefined);
  if (!target) return false;
  const hasParam =
    new URLSearchParams(target.search).has('import') || target.hash.toLowerCase().startsWith('#pob=');
  if (!hasParam) return false;
  if (!loc && shouldSkipAlreadyImportedUrl(target.search, target.hash)) return false;
  return true;
}

function syncDocumentLang(locale: Locale): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
}

function detectDefaultLocale(): Locale {
  if (typeof navigator !== 'undefined') {
    const langs = navigator.languages?.length ? navigator.languages : [navigator.language];
    const primary = langs.find(Boolean) ?? '';
    if (/^zh[-_](?:TW|HK|MO|Hant)\b/i.test(primary)) return 'zh-TW';
    if (/^zh(?:$|[-_])/i.test(primary)) return 'zh-CN';
  }
  return 'en';
}

function getUrlLocaleOverride(): Locale | null {
  if (typeof window === 'undefined') return null;
  try {
    const lang = new URLSearchParams(window.location.search).get('lang')?.trim();
    if (!lang) return null;
    if (/^en(?:$|[-_])/i.test(lang)) return 'en';
    if (/^(?:zh[-_](?:TW|HK|MO|Hant)|tw|hant)$/i.test(lang)) return 'zh-TW';
    if (/^zh(?:$|[-_])/i.test(lang)) return 'zh-CN';
  } catch {
    // ignore URL parse errors
  }
  return null;
}

export function reconcileTreePaintMode(mode: TreePaintMode, build: Build): TreePaintMode {
  return mode === 'set3' && !hasThirdWeaponSetState(build) ? 'shared' : mode;
}

/**
 * Promotes legacy persisted PoE 2 Set III item-set metadata (`weaponSet: 1, rawWeaponSet: 3`)
 * into native `weaponSet: 3` while preserving unknown future sets (`rawWeaponSet > 3`).
 */
export function migrateLegacyWeaponSet3Build(build: Build): { build: Build; changed: boolean } {
  if (build.game !== 'poe2' || !build.itemSets || build.itemSets.length === 0) {
    return { build, changed: false };
  }
  let changed = false;
  const activeIdx = Math.max(0, Math.min(build.itemSets.length - 1, build.activeItemSetIndex ?? 0));
  let activePromotedToSet3 = false;
  const nextItemSets = build.itemSets.map((setSpec, idx) => {
    if (setSpec.rawWeaponSet !== 3) return setSpec;
    changed = true;
    if (idx === activeIdx) activePromotedToSet3 = true;
    const { rawWeaponSet: _dropped, ...rest } = setSpec;
    return { ...rest, weaponSet: 3 as WeaponSetId };
  });
  if (!changed) return { build, changed: false };
  const nextActiveWeaponSet: WeaponSetId =
    activePromotedToSet3 && build.activeWeaponSet === 1 ? 3 : build.activeWeaponSet;
  return {
    build: {
      ...build,
      activeWeaponSet: nextActiveWeaponSet,
      itemSets: nextItemSets,
    },
    changed: true,
  };
}

interface InitialBuildLoadResult {
  build: Build;
  locale: Locale;
  autosaveStatus: AutosaveStatus;
  lastAutosavedAt: number | null;
  autosaveTabSessionOk: boolean;
  hydratedFromDefault: boolean;
  preserveReloadActive: boolean;
  explicitReset: boolean;
  persistedSavedAt: number | null;
  storageWasFallbackOrStale: boolean;
}

function loadInitialBuild(): InitialBuildLoadResult {
  const urlLocale = getUrlLocaleOverride();
  const preserveReload = consumePreserveDraftAcrossReload();
  const explicitReset = consumeExplicitBuildReset();
  if (explicitReset) {
    clearTabDraft();
  }
  const tabDraft = explicitReset ? null : readTabDraft();
  const tabStaleAt = explicitReset ? null : readTabDraftStaleAt();
  const lsRead = readLocalStorageSafe(STORAGE_KEY);
  const lsRaw = lsRead.status === 'ok' ? lsRead.value : null;

  let lsStaleAt: number | null = null;
  let lsCandidate: { build: Build; locale: Locale; savedAt: number | null } | null = null;
  if (lsRead.status === 'ok' && lsRaw) {
    try {
      const parsed = JSON.parse(lsRaw) as {
        build?: unknown;
        locale?: unknown;
        savedAt?: unknown;
        __stale?: unknown;
      } | null;
      if (parsed && typeof parsed === 'object') {
        if (parsed.__stale === true) {
          lsStaleAt =
            typeof parsed.savedAt === 'number' && Number.isFinite(parsed.savedAt)
              ? parsed.savedAt
              : 0;
        } else if (isValidBuild(parsed.build)) {
          const storedLocale: Locale =
            parsed.locale === 'en' ? 'en' : parsed.locale === 'zh-TW' ? 'zh-TW' : 'zh-CN';
          const parsedSavedAt =
            typeof parsed.savedAt === 'number' && Number.isFinite(parsed.savedAt)
              ? parsed.savedAt
              : null;
          lsCandidate = {
            build: parsed.build,
            locale: storedLocale,
            savedAt: parsedSavedAt,
          };
        }
      }
    } catch {
      // ignore malformed JSON in localStorage
    }
  }

  const hydrateCandidate = (
    candidateBuild: Build,
    storedLocale: Locale,
    opts: { fromTabDraft: boolean; storageFallback?: boolean; savedAt?: number | null },
  ): InitialBuildLoadResult => {
    const locale: Locale = urlLocale ?? storedLocale;
    syncDocumentLang(locale);
    const epochRead = readLocalStorageSafe(POE2_TREE_EPOCH_KEY);
    const migrated = migratePersistedPoe2Build(candidateBuild, {
      persistedEpoch: epochRead.status === 'ok' ? epochRead.value : null,
      hasUrlImport: preserveReload ? false : hasPendingUrlBuildImport(),
      createDefaultSample: () => getSampleBuild('poe2'),
      createStarterCandidates: () => buildPoe2StarterCandidates(getSampleBuild('poe2')),
    });
    const ws3Migrated = migrateLegacyWeaponSet3Build(migrated.build);
    const hydratedBuild = reconcileBuildBossPresetConfig(ws3Migrated.build);
    const presetReconciled = hydratedBuild !== ws3Migrated.build;
    if (preserveReload && typeof window !== 'undefined') {
      const currentSig = computeUrlImportSignature(window.location.search, window.location.hash);
      if (currentSig) markUrlImported(currentSig, hydratedBuild.id);
    }
    if (migrated.writeEpoch) {
      try {
        localStorage.setItem(POE2_TREE_EPOCH_KEY, POE2_CURRENT_TREE_EPOCH);
      } catch {
        // ignore storage errors
      }
    }
    if (migrated.upgraded || ws3Migrated.changed) {
      const persisted = persistToBrowserStorage(hydratedBuild, locale);
      const effectiveSavedAt = opts.savedAt ?? (persisted.lsOk || persisted.tabOk ? persisted.savedAt : null);
      return {
        build: hydratedBuild,
        locale,
        autosaveStatus: persisted.status,
        lastAutosavedAt: persisted.lsOk || persisted.tabOk ? persisted.savedAt : null,
        autosaveTabSessionOk: persisted.tabOk,
        hydratedFromDefault: false,
        preserveReloadActive: preserveReload,
        explicitReset,
        persistedSavedAt: effectiveSavedAt,
        storageWasFallbackOrStale: Boolean(
          lsStaleAt !== null ||
            tabStaleAt !== null ||
            opts.storageFallback ||
            persisted.status === 'fallback-idb' ||
            persisted.status === 'error' ||
            lsRead.status === 'error',
        ),
      };
    }
    if (!opts.fromTabDraft) {
      if (presetReconciled) {
        try {
          localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
              build: hydratedBuild,
              locale: storedLocale,
              ...(opts.savedAt !== null && opts.savedAt !== undefined ? { savedAt: opts.savedAt } : {}),
            }),
          );
        } catch {
          // Non-destructive normalization: keep existing localStorage record untouched on quota/access error
        }
      }
      const tabOk = writeTabDraft(hydratedBuild, locale, {
        ...(opts.savedAt !== null && opts.savedAt !== undefined ? { savedAt: opts.savedAt } : {}),
        ...(opts.storageFallback ? { storageFallback: true } : {}),
      });
      const status: AutosaveStatus = opts.storageFallback ? 'fallback-idb' : 'saved';
      return {
        build: hydratedBuild,
        locale,
        autosaveStatus: status,
        lastAutosavedAt: opts.savedAt ?? null,
        autosaveTabSessionOk: tabOk,
        hydratedFromDefault: false,
        preserveReloadActive: preserveReload,
        explicitReset,
        persistedSavedAt: opts.savedAt ?? null,
        storageWasFallbackOrStale: Boolean(
          lsStaleAt !== null ||
            tabStaleAt !== null ||
            status === 'fallback-idb' ||
            lsRead.status === 'error',
        ),
      };
    }
    if (presetReconciled) {
      writeTabDraft(hydratedBuild, storedLocale, {
        savedAt: tabDraft?.savedAt ?? opts.savedAt ?? 0,
        ...(tabDraft?.storageFallback ? { storageFallback: true } : {}),
        nonDestructiveOnError: true,
      });
    }
    const status: AutosaveStatus =
      opts.storageFallback || lsRead.status === 'error' ? 'fallback-idb' : 'saved';
    return {
      build: hydratedBuild,
      locale,
      autosaveStatus: status,
      lastAutosavedAt: opts.savedAt ?? null,
      autosaveTabSessionOk: true,
      hydratedFromDefault: false,
      preserveReloadActive: preserveReload,
      explicitReset,
      persistedSavedAt: opts.savedAt ?? null,
      storageWasFallbackOrStale: Boolean(
        lsStaleAt !== null ||
          tabStaleAt !== null ||
          status === 'fallback-idb' ||
          lsRead.status === 'error',
      ),
    };
  };

  // Candidate selection:
  // - When both tabDraft and lsCandidate are valid: preserve multi-tab isolation (prefer tabDraft
  //   when build IDs differ), EXCEPT when same build ID and localStorage has a strictly newer savedAt
  //   (recovering from same-tab sessionStorage quota leaving stale V1 while localStorage holds V2).
  // - Otherwise hydrate from whichever valid tier exists, propagating stale/fallback metadata.
  if (tabDraft && lsCandidate) {
    if (
      lsCandidate.build.id === tabDraft.build.id &&
      lsCandidate.savedAt !== null &&
      lsCandidate.savedAt > tabDraft.savedAt
    ) {
      return hydrateCandidate(lsCandidate.build, lsCandidate.locale, {
        fromTabDraft: false,
        storageFallback: Boolean(tabStaleAt !== null),
        savedAt: lsCandidate.savedAt,
      });
    }
    return hydrateCandidate(tabDraft.build, tabDraft.locale, {
      fromTabDraft: true,
      storageFallback: Boolean(tabDraft.storageFallback || lsRead.status === 'error' || lsStaleAt !== null),
      savedAt: tabDraft.savedAt > 0 ? tabDraft.savedAt : null,
    });
  }

  if (tabDraft) {
    return hydrateCandidate(tabDraft.build, tabDraft.locale, {
      fromTabDraft: true,
      storageFallback: Boolean(tabDraft.storageFallback || lsRead.status === 'error' || lsStaleAt !== null),
      savedAt: tabDraft.savedAt > 0 ? tabDraft.savedAt : null,
    });
  }

  if (lsCandidate) {
    return hydrateCandidate(lsCandidate.build, lsCandidate.locale, {
      fromTabDraft: false,
      storageFallback: Boolean(tabStaleAt !== null),
      savedAt: lsCandidate.savedAt,
    });
  }

  const locale: Locale = urlLocale ?? detectDefaultLocale();
  syncDocumentLang(locale);
  return {
    build: getSampleBuild('poe1'),
    locale,
    autosaveStatus: 'idle',
    lastAutosavedAt: null,
    autosaveTabSessionOk: false,
    hydratedFromDefault: true,
    preserveReloadActive: preserveReload,
    explicitReset,
    persistedSavedAt: null,
    storageWasFallbackOrStale: Boolean(
      lsStaleAt !== null || tabStaleAt !== null || lsRead.status === 'error',
    ),
  };
}

const initial = loadInitialBuild();
let lastDurableLatestFingerprint: string | null = null;
let lastDurableLatestBuildRef: Build | null = null;
let lastDurableHistoryFingerprint: string | null = null;
let lastPassiveIdbTriggeredBuildRef: Build | null = null;
let lastSeenClearDeleteRev = getDraftClearAndDeleteRevision();
let userHasInteractedWithBuild = false;

function syncClearDeleteRevision(): void {
  const rev = getDraftClearAndDeleteRevision();
  if (rev !== lastSeenClearDeleteRev) {
    lastSeenClearDeleteRev = rev;
    lastDurableLatestFingerprint = null;
    lastDurableLatestBuildRef = null;
    lastDurableHistoryFingerprint = null;
    lastPassiveIdbTriggeredBuildRef = null;
  }
}

function isHistorySnapshotRecord(rec: DraftSnapshotRecord): boolean {
  return rec.slotType === 'history' || (!rec.slotType && !rec.id.startsWith('latest_recovery_'));
}

function recordDurableSnapshotFingerprint(rec: DraftSnapshotRecord, sourceBuild?: Build): void {
  syncClearDeleteRevision();
  lastDurableLatestFingerprint = rec.fingerprint;
  if (sourceBuild) {
    lastDurableLatestBuildRef = sourceBuild;
  }
  if (isHistorySnapshotRecord(rec)) {
    lastDurableHistoryFingerprint = rec.fingerprint;
  }
}
lastPersistedStateRef =
  initial.hydratedFromDefault || initial.autosaveStatus !== 'error'
    ? {
        build: initial.build,
        locale: initial.locale,
        lsOk: initial.hydratedFromDefault || initial.autosaveStatus === 'saved',
        tabOk: initial.autosaveTabSessionOk,
      }
    : null;
let autosaveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let recoverableDraftDismissed = false;
let idbRecoveryCheckPromise: Promise<void> | null = null;

function clearAutosaveDebounce(): void {
  if (autosaveDebounceTimer !== null) {
    clearTimeout(autosaveDebounceTimer);
    autosaveDebounceTimer = null;
  }
}

export function clearPendingAutosaveForTest(): void {
  clearAutosaveDebounce();
}

function reconcileBuildAllocationOrder(
  build: Build,
  tree: PassiveTreeData,
  opts?: { appendedPath?: readonly number[] },
): Build {
  if (!hasSpecAllocationOrder(build.tree)) return build;
  const startId = tree.classStartNodeIds[build.classId];
  const primaryRootIds = [startId, ...resolveActiveAlternateClassStartIds(build, tree)]
    .filter((id): id is number => id !== undefined);
  const ascendancyRootIds = [
    getAscendancyStartNodeId(tree, build.ascendancyId),
    build.game === 'poe1' ? getAscendancyStartNodeId(tree, build.secondaryAscendancyId) : undefined,
  ].filter((id): id is number => id !== undefined);
  // Generated cluster passives are absent from the static tree. Supply their edges
  // so path appends and subsequent repairs obey the same prefix rules as the main tree.
  let orderTree = tree;
  if (build.game === 'poe1' && build.tree.clusterNodeIds?.length) {
    const subgraphs = synthesizePoE1ClusterSubgraphs(build, tree);
    if (subgraphs.length) {
      const nodes = { ...tree.nodes };
      for (const subgraph of subgraphs) {
        for (const node of subgraph.nodes) {
          nodes[node.id] = { ...nodes[node.id], id: node.id, kind: node.kind,
            name: { en: node.name, zh: node.nameZh ?? node.name },
            x: node.x, y: node.y, stats: [], adjacent: [...(nodes[node.id]?.adjacent ?? [])] };
        }
      }
      for (const subgraph of subgraphs) {
        for (const edge of subgraph.connectors) {
          for (const [from, to] of [[edge.fromId, edge.toId], [edge.toId, edge.fromId]] as const) {
            const node = nodes[from];
            if (node && !node.adjacent.includes(to)) nodes[from] = { ...node, adjacent: [...node.adjacent, to] };
          }
        }
      }
      orderTree = { ...tree, nodes };
    }
  }
  const result = reconcileSpecAllocationOrder({ tree: orderTree, spec: build.tree, primaryRootIds, ascendancyRootIds,
    appendedPath: opts?.appendedPath });
  return { ...build, tree: { ...build.tree,
    allocationOrder: result.allocationOrder.length > 0 ? result.allocationOrder : undefined,
    ascendancyAllocationOrder: result.ascendancyAllocationOrder.length > 0 ? result.ascendancyAllocationOrder : undefined,
  } };
}

function syncActiveItemSetWeaponSet(build: Build, nextWeaponSet: WeaponSetId): Build {
  if (build.game !== 'poe2' || !build.itemSets || build.itemSets.length === 0) {
    return { ...build, activeWeaponSet: nextWeaponSet };
  }
  const activeIdx = Math.max(0, Math.min(build.itemSets.length - 1, build.activeItemSetIndex ?? 0));
  return {
    ...build,
    activeWeaponSet: nextWeaponSet,
    itemSets: build.itemSets.map((setSpec, idx) => {
      if (idx !== activeIdx) return setSpec;
      const { rawWeaponSet: _clearedRaw, ...rest } = setSpec;
      return { ...rest, weaponSet: nextWeaponSet };
    }),
  };
}

const MAX_HISTORY = 40;

const DEFAULT_CORS_PROXY =
  typeof window !== 'undefined' && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(window.location.origin)
    ? `${window.location.origin}/api/proxy`
    : '';

const secondaryLoaded: Partial<Record<GameId, Promise<void>>> = {};
const codecDataLoaded: Partial<Record<GameId, Promise<void>>> = {};

export const useWebPobStore = create<WebPobState>((set, get) => {
  const experimentSearch = typeof window === 'undefined' ? '' : window.location.search;
  const initialExperiments = resolveInitialExperiments(experimentSearch, loadPersistedExperiments());
  if (parseExperimentQuery(experimentSearch).mode === 'clear') savePersistedExperiments(null);
  let calcSeq = 0;
  let buildMutationSeq = 0;
  let restoreOpSeq = 0;
  let destructiveReplaceOpSeq = 0;
  let treeVersionSeq = 0;
  let treeSpecSeq = 0;
  let officialLoadCount = 0;
  let calcInFlightCount = 0;
  let manualSaveQueue: Promise<unknown> = Promise.resolve();
  const buildNeedsAutoPickBestSkill = (b: Build): boolean => {
    if (b.skills.length === 0) return false;
    if (b.skills.length > 1) return true;
    return Boolean(
      b.equipped['Weapon 1 Swap'] ||
        b.equipped['Weapon 2 Swap'] ||
        b.equipped['Weapon 1 Set 3'] ||
        b.equipped['Weapon 2 Set 3'] ||
        (b.tree.weaponSet3NodeIds?.length ?? 0) > 0 ||
        (b.game === 'poe2' && (b.tree.weaponSet2NodeIds?.length ?? 0) > 0),
    );
  };
  interface PendingAutoPickTarget {
    mutationSeq: number;
    locale: Locale;
    build: Build;
    ticket: number;
    outputPublished: boolean;
    calcPromise: Promise<void>;
    promise: Promise<void>;
  }
  const localeOverlayInflight = new Map<string, Promise<void>>();
  let inFlightCalcTarget: { mutationSeq: number; locale: Locale; promise: Promise<void> } | null = null;
  let pendingAutoPickTarget: PendingAutoPickTarget | null = null;
  let queuedCoalescedCalc: {
    build: Build;
    mutationSeq: number;
    locale: Locale;
    ticket: number;
    resolve: () => void;
    promise: Promise<void>;
  } | null = null;

  const dispatchCalcNow = (
    targetBuild: Build,
    locale: Locale,
    ticket: number,
    mutationSeq: number,
  ): Promise<void> => {
    const version = targetBuild.tree.treeVersion;
    calcInFlightCount += 1;
    const calculation = targetBuild.game === 'poe2' && !hasOfficialTreeLoaded(targetBuild.game, version)
      ? loadOfficialTree(targetBuild.game, '/data', version).then(() => {
          if (ticket !== calcSeq || buildMutationSeq !== mutationSeq || get().locale !== locale ||
              !hasOfficialTreeLoaded(targetBuild.game, version)) return;
          return calculateBuildInWorker(targetBuild, locale);
        })
      : calculateBuildInWorker(targetBuild, locale);
    const runPromise = calculation
      .then((output) => {
        if (output && ticket === calcSeq && buildMutationSeq === mutationSeq && get().locale === locale) {
          const holdingForAutoPick =
            pendingAutoPickTarget !== null &&
            pendingAutoPickTarget.ticket === ticket &&
            pendingAutoPickTarget.build === targetBuild &&
            pendingAutoPickTarget.mutationSeq === mutationSeq &&
            pendingAutoPickTarget.locale === locale;
          if (holdingForAutoPick) {
            pendingAutoPickTarget!.outputPublished = true;
          }
          set({ calc: output, calcReady: !holdingForAutoPick, calcError: null });
        }
      })
      .catch((err) => {
        console.warn('[WebPoB] Background calculation error:', err);
        if (ticket === calcSeq && buildMutationSeq === mutationSeq && get().locale === locale) {
          set({ calcError: err instanceof Error ? err.message : String(err) });
        }
      })
      .finally(() => {
        calcInFlightCount = Math.max(0, calcInFlightCount - 1);
        if (inFlightCalcTarget?.promise === runPromise) {
          inFlightCalcTarget = null;
        }
        if (calcInFlightCount === 0 && queuedCoalescedCalc) {
          const next = queuedCoalescedCalc;
          queuedCoalescedCalc = null;
          if (next.ticket === calcSeq && buildMutationSeq === next.mutationSeq && get().locale === next.locale) {
            void dispatchCalcNow(next.build, next.locale, next.ticket, next.mutationSeq).finally(next.resolve);
          } else {
            next.resolve();
          }
        }
      });
    inFlightCalcTarget = { mutationSeq, locale, promise: runPromise };
    return runPromise;
  };

  const scheduleCalc = (
    targetBuild: Build,
    opts?: { coalesce?: boolean; autoPickTarget?: PendingAutoPickTarget },
  ): Promise<void> => {
    const ticket = ++calcSeq;
    const mutationSeq = buildMutationSeq;
    const locale = get().locale;
    if (opts?.autoPickTarget) {
      opts.autoPickTarget.ticket = ticket;
      opts.autoPickTarget.build = targetBuild;
      opts.autoPickTarget.outputPublished = false;
      pendingAutoPickTarget = opts.autoPickTarget;
    } else if (pendingAutoPickTarget) {
      // Any replacement calculation supersedes the pending auto-pick and takes independent ownership of calcReady.
      pendingAutoPickTarget = null;
    }
    set({ calcReady: false, calcError: null });
    if (opts?.coalesce && calcInFlightCount > 0) {
      if (queuedCoalescedCalc) {
        queuedCoalescedCalc.resolve();
      }
      let resolveQueued!: () => void;
      const promise = new Promise<void>((res) => { resolveQueued = res; });
      queuedCoalescedCalc = { build: targetBuild, mutationSeq, locale, ticket, resolve: resolveQueued, promise };
      if (opts?.autoPickTarget) {
        opts.autoPickTarget.calcPromise = promise;
      }
      return promise;
    }
    if (queuedCoalescedCalc) {
      queuedCoalescedCalc.resolve();
      queuedCoalescedCalc = null;
    }
    const runPromise = dispatchCalcNow(targetBuild, locale, ticket, mutationSeq);
    if (opts?.autoPickTarget) {
      opts.autoPickTarget.calcPromise = runPromise;
    }
    return runPromise;
  };

  const doesCurrentBuildMatch = (snapshotBuild: Build, expectedFp: string): boolean => {
    const cur = get().build;
    return cur === snapshotBuild || computeBuildFingerprint(cur) === expectedFp;
  };

  const applySyncPersistStatus = (
    res: { savedAt: number; error: string | null; lsOk: boolean; tabOk: boolean },
  ): void => {
    if (res.lsOk) {
      set({
        autosaveStatus: 'saved',
        lastAutosavedAt: res.savedAt,
        autosaveError: null,
        autosaveTabSessionOk: res.tabOk,
      });
    } else if (res.tabOk) {
      set({
        autosaveStatus: 'fallback-idb',
        lastAutosavedAt: res.savedAt,
        autosaveError: res.error,
        autosaveTabSessionOk: true,
        autosaveIdbConfirmed: false,
      });
    } else {
      set({
        autosaveStatus: 'error',
        autosaveError: res.error,
        autosaveTabSessionOk: false,
        autosaveIdbConfirmed: false,
      });
    }
  };

  const saveSnapshotAndSyncCount = async (
    targetBuild: Build,
    reason: DraftSnapshotReason,
    localeArg?: Locale,
    opts?: { skipLatestSlot?: boolean },
  ): Promise<{ rec: DraftSnapshotRecord | null; durableOk: boolean; expectedFp: string }> => {
    const expectedFp = computeBuildFingerprint(targetBuild);
    const rec = await saveDraftSnapshot(targetBuild, reason, {
      locale: localeArg ?? get().locale,
      ...(opts?.skipLatestSlot ? { skipLatestSlot: true } : {}),
    });
    const durableOk = Boolean(rec && rec.durable === true && rec.fingerprint === expectedFp);
    if (durableOk && rec && !opts?.skipLatestSlot) {
      recordDurableSnapshotFingerprint(rec, targetBuild);
    }
    const snapshots = await listDraftSnapshots();
    set({
      autosaveSnapshotCount: snapshots.length,
      autosaveSnapshotRevision: getDraftSnapshotRevision(),
    });
    return { rec, durableOk, expectedFp };
  };

  const commitAsyncSnapshot = (
    snapshotBuild: Build,
    reason: DraftSnapshotReason,
    snapshotLocale: Locale,
    lsOk: boolean,
    tabOk: boolean,
  ): void => {
    void saveSnapshotAndSyncCount(snapshotBuild, reason, snapshotLocale).then(
      ({ rec, durableOk, expectedFp }) => {
        if (!doesCurrentBuildMatch(snapshotBuild, expectedFp)) return;
        if (durableOk && rec) {
          if (!lsOk) {
            set({
              autosaveStatus: 'fallback-idb',
              autosaveIdbConfirmed: true,
              lastAutosavedAt: rec.savedAt,
            });
          } else {
            set({ autosaveIdbConfirmed: true });
          }
        } else if (!lsOk && !tabOk) {
          set({
            autosaveStatus: 'error',
            autosaveIdbConfirmed: false,
          });
        } else {
          set({ autosaveIdbConfirmed: false });
        }
      },
    );
  };

  const persistState = (
    targetBuild: Build,
    locale: Locale,
    opts?: { skipDebounce?: boolean; immediateSnapshotReason?: DraftSnapshotReason },
  ): void => {
    const prevStatus = get().autosaveStatus;
    const res = persistToBrowserStorage(targetBuild, locale);
    applySyncPersistStatus(res);

    clearAutosaveDebounce();
    if (!res.lsOk || opts?.immediateSnapshotReason) {
      const reason = opts?.immediateSnapshotReason ?? 'autosave';
      if (opts?.immediateSnapshotReason || !res.tabOk || prevStatus !== 'fallback-idb') {
        commitAsyncSnapshot(targetBuild, reason, locale, res.lsOk, res.tabOk);
      } else {
        autosaveDebounceTimer = setTimeout(() => {
          autosaveDebounceTimer = null;
          const latest = get();
          commitAsyncSnapshot(latest.build, reason, latest.locale, res.lsOk, res.tabOk);
        }, 500);
      }
    } else if (!opts?.skipDebounce) {
      autosaveDebounceTimer = setTimeout(() => {
        autosaveDebounceTimer = null;
        syncClearDeleteRevision();
        const latest = get();
        const fp = computeBuildFingerprint(latest.build);
        if (fp === lastDurableLatestFingerprint) return;
        commitAsyncSnapshot(latest.build, 'autosave', latest.locale, true, res.tabOk);
      }, AUTOSAVE_DEBOUNCE_MS);
    }
  };

  const backupFailedErrorMessage = (locale: Locale): string =>
    uiText(
      locale,
      '切换失败：无法备份当前构筑，已保留您的编辑，请先导出 PoB 分享码。',
      'Switch cancelled: unable to back up your current build. Your edits are preserved — please export your PoB code first.',
      '切換失敗：無法備份目前構築，已保留您的編輯，請先匯出 PoB 分享碼。',
    );

  const isEditedNonStarterBuild = (cur: Build, next?: Build): boolean => {
    if (get().past.length === 0 && isCurrentBuildUntouchedStarter(cur)) return false;
    if (next && computeBuildFingerprint(cur) === computeBuildFingerprint(next)) return false;
    return true;
  };

  const hasBrowserStorageEnvironment = (): boolean => {
    try {
      if (typeof localStorage !== 'undefined' || typeof indexedDB !== 'undefined') return true;
    } catch {
      return true;
    }
    if (typeof window !== 'undefined') {
      try {
        return 'localStorage' in window || 'indexedDB' in window;
      } catch {
        return true;
      }
    }
    return false;
  };

  const protectBeforeDestructiveReplace = (
    cur: Build,
    next?: Build,
  ): { needed: boolean; lsRescueOk: boolean; idbPromise: Promise<boolean> } => {
    if (!isEditedNonStarterBuild(cur, next)) {
      return { needed: false, lsRescueOk: true, idbPromise: Promise.resolve(true) };
    }
    const locale = get().locale;
    const lsRescueOk = writeBeforeReplaceRescue(cur, locale);
    const idbPromise = saveSnapshotAndSyncCount(cur, 'before-replace', locale).then((r) => r.durableOk);
    if (!hasBrowserStorageEnvironment()) {
      return { needed: false, lsRescueOk: true, idbPromise };
    }
    return { needed: true, lsRescueOk, idbPromise };
  };

  const applyProtectedDestructiveAction = (
    cur: Build,
    target: Build,
    commitAction: () => void,
  ): Promise<boolean> => {
    userHasInteractedWithBuild = true;
    const opTicket = ++destructiveReplaceOpSeq;
    const backup = protectBeforeDestructiveReplace(cur, target);
    if (!backup.needed || backup.lsRescueOk) {
      commitAction();
      return Promise.resolve(true);
    }
    const startMutationSeq = buildMutationSeq;
    const startSessionEpoch = get().buildSessionEpoch;
    return backup.idbPromise.then((idbOk) => {
      if (
        opTicket !== destructiveReplaceOpSeq ||
        buildMutationSeq !== startMutationSeq ||
        get().buildSessionEpoch !== startSessionEpoch
      ) {
        return false;
      }
      if (!idbOk) {
        set({
          autosaveStatus: 'error',
          lastManualSaveError: backupFailedErrorMessage(get().locale),
        });
        return false;
      }
      commitAction();
      return true;
    });
  };

  let pendingSkillSwitchBuildRef: Build | null = null;
  let pendingItemSwitchBuildRef: Build | null = null;

  const commitBuild = (
    rawNext: Build,
    opts?: {
      recordHistory?: boolean;
      clearHistory?: boolean;
      coalesceCalc?: boolean;
      preserveMutationSeq?: boolean;
      preserveRecoverableDraft?: boolean;
      backgroundHydration?: boolean;
      preserveUserInteraction?: boolean;
      createAutoPickTarget?: (reconciledBuild: Build) => PendingAutoPickTarget | undefined;
    },
  ): Promise<void> => {
    if (!opts?.backgroundHydration && !opts?.preserveUserInteraction) {
      userHasInteractedWithBuild = true;
    }
    if (!opts?.preserveMutationSeq && !opts?.backgroundHydration && opts?.recordHistory !== false) {
      ++buildMutationSeq;
    }
    const prevBuild = get().build;
    // Promote untouched starter samples into user drafts on the first real user edit so
    // startup sample-upgrade/migration checks can never wipe user progress.
    const promotedRaw =
      opts?.recordHistory !== false && !opts?.clearHistory && isStarterSampleId(rawNext.id)
        ? { ...rawNext, id: `draft-${rawNext.game}-${Date.now()}` }
        : rawNext;
    const reconciled = promotedRaw.game === 'poe2' && hasOfficialTreeLoaded(promotedRaw.game, promotedRaw.tree.treeVersion)
      ? reconcilePoe2Unlocks(prevBuild, promotedRaw, getTreeForGame(promotedRaw.game, promotedRaw.tree.treeVersion)) : promotedRaw;
    // Repair after unlock/jewel pruning too, then synchronize the active spec.
    // Imports keep their exact metadata until their versioned tree has loaded.
    const ordered = opts?.clearHistory ? reconciled : reconcileBuildAllocationOrder(
      reconciled, getTreeForGame(reconciled.game, reconciled.tree.treeVersion),
    );
    const withCharms = ordered.game === 'poe2' && !/^0[_.]/.test(ordered.tree.treeVersion)
      ? reconcilePoe2CharmSlots(prevBuild, ordered, getTreeForGame('poe2', ordered.tree.treeVersion)) : ordered;
    const nextBuild = reconcileGrantedSkillGroups(
      normalizeActiveBuildSets(
        reconcileBuildBossPresetConfig(migrateLegacyWeaponSet3Build(withCharms).build),
      ),
    );
    const isStarterBackgroundHydration =
      Boolean(opts?.backgroundHydration) &&
      get().past.length === 0 &&
      isCurrentBuildUntouchedStarter(nextBuild);
    const hasPendingRecoveryProtection =
      get().recoverableDraft !== null ||
      (!userHasInteractedWithBuild && initial.storageWasFallbackOrStale);
    const skipPersistForBackgroundHydration =
      Boolean(opts?.backgroundHydration) &&
      (isStarterBackgroundHydration ||
        hasPendingRecoveryProtection ||
        computeBuildFingerprint(nextBuild) === computeBuildFingerprint(prevBuild));
    if (!skipPersistForBackgroundHydration) {
      persistState(nextBuild, get().locale);
    } else {
      lastPersistedStateRef = {
        build: nextBuild,
        locale: get().locale,
        lsOk: lastPersistedStateRef?.lsOk ?? true,
        tabOk: lastPersistedStateRef?.tabOk ?? false,
      };
    }
    const nextPaintMode = reconcileTreePaintMode(get().treePaintMode, nextBuild);
    if (nextPaintMode !== get().treePaintMode) set({ treePaintMode: nextPaintMode });
    if (get().treeVersionError) set({ treeVersionError: null });
    const recoverablePatch =
      opts?.preserveRecoverableDraft || opts?.backgroundHydration ? {} : { recoverableDraft: null };
    if (opts?.clearHistory) {
      set((state) => ({
        buildSessionEpoch: opts?.backgroundHydration
          ? state.buildSessionEpoch
          : state.buildSessionEpoch + 1,
        ...(opts?.backgroundHydration
          ? {}
          : { pendingPoe2TimelessFinder: null, pendingFocusNodeId: null }),
        build: nextBuild,
        calcReady: false,
        calcError: null,
        past: [],
        future: [],
        canUndo: false,
        canRedo: false,
        ...recoverablePatch,
        ...(nextBuild.id !== prevBuild.id ? { calc: createEmptyCalcOutput(nextBuild), calcReady: false } : {}),
      }));
    } else if (opts?.recordHistory !== false) {
      const nextPast = [...get().past, prevBuild].slice(-MAX_HISTORY);
      set({
        build: nextBuild,
        calcReady: false,
        calcError: null,
        past: nextPast,
        future: [],
        canUndo: nextPast.length > 0,
        canRedo: false,
        ...recoverablePatch,
      });
    } else {
      set({ build: nextBuild, calcReady: false, calcError: null, ...recoverablePatch });
    }
    const autoPickTarget =
      opts?.createAutoPickTarget?.(nextBuild) ??
      (opts?.backgroundHydration &&
      pendingAutoPickTarget &&
      pendingAutoPickTarget.mutationSeq === buildMutationSeq &&
      pendingAutoPickTarget.locale === get().locale
        ? pendingAutoPickTarget
        : undefined);
    return scheduleCalc(nextBuild, { coalesce: opts?.coalesceCalc, autoPickTarget });
  };

  const commitPlanner = (cur: Build, planner: Poe2BuildPlannerMetadata) => {
    if (planner.slotNotes && !Object.keys(planner.slotNotes).length) delete planner.slotNotes;
    const poe2Planner = planner.name || planner.author || planner.description || planner.slotNotes
      ? planner : undefined;
    void commitBuild({ ...cur, poe2Planner }, { coalesceCalc: true });
  };

  const activateTreeSpec = (cur: Build, specs: NonNullable<Build['treeSpecs']>, index: number): void => {
    ++treeVersionSeq;
    const ticket = ++treeSpecSeq;
    const startSessionEpoch = get().buildSessionEpoch;
    const startMutationSeq = buildMutationSeq;
    const target = specs[index]!;
    const isStillValid = () =>
      ticket === treeSpecSeq &&
      get().buildSessionEpoch === startSessionEpoch &&
      buildMutationSeq === startMutationSeq;
    const activate = () => {
      if (!isStillValid()) return;
      const liveCur = get().build;
      const tree = getTreeForGame(liveCur.game, target.treeVersion);
      if (liveCur.game === 'poe2' && tree.isOfficialFull &&
          ((target.treeVersion && normalizeTreeVersion(tree.version) !== normalizeTreeVersion(target.treeVersion)) ||
            !isPoe2CharacterCompatible(tree, liveCur.classId, liveCur.ascendancyId))) {
        set({ treeVersionError: poe2TreeCompatibilityError(get().locale) });
        return;
      }
      void commitBuild({
        ...liveCur,
        tree: {
          ...target,
          allocatedNodeIds: [...target.allocatedNodeIds],
          weaponSet1NodeIds: [...target.weaponSet1NodeIds],
          weaponSet2NodeIds: [...target.weaponSet2NodeIds],
          weaponSet3NodeIds: [...(target.weaponSet3NodeIds ?? [])],
          masteryEffects: { ...target.masteryEffects },
          ...(target.socketedJewels ? { socketedJewels: { ...target.socketedJewels } } : {}),
          ...(target.attributeOverrides ? { attributeOverrides: { ...target.attributeOverrides } } : {}),
        },
        ...(liveCur.game === 'poe1' ? { secondaryAscendancyId: target.secondaryAscendancyId } : {}),
        treeSpecs: specs,
        activeTreeSpecIndex: index,
      });
      if (target.treeVersion && !hasOfficialTreeLoaded(liveCur.game, target.treeVersion)) {
        void get().ensureOfficialDataLoaded(liveCur.game, target.treeVersion);
      }
    };
    if (cur.game !== 'poe2' || hasOfficialTreeLoaded(cur.game, target.treeVersion)) {
      activate();
      return;
    }
    // Validate the exact historical dataset before publishing any spec or history change.
    void loadOfficialTree(cur.game, '/data', target.treeVersion).then(tree => {
      if (!isStillValid()) return;
      if (!hasOfficialTreeLoaded(cur.game, target.treeVersion) ||
          normalizeTreeVersion(tree.version) !== normalizeTreeVersion(target.treeVersion)) {
        set({ treeVersionError: poe2TreeCompatibilityError(get().locale) });
        return;
      }
      activate();
    }).catch(() => {
      if (isStillValid()) set({ treeVersionError: poe2TreeCompatibilityError(get().locale) });
    });
  };

  queueMicrotask(() => {
    if (calcSeq === 0 && hasOfficialTreeLoaded(initial.build.game, initial.build.tree.treeVersion) && !(hasPendingUrlBuildImport() &&
      (initial.build.id === 'sample-poe1-arc' || initial.build.id === 'sample-poe2-spark'))) {
      void scheduleCalc(initial.build);
    }
    void checkRecoverableIdbDraft();
  });

  return {
    locale: initial.locale,
    activeTab: 'tree',
    importFocusNonce: 0,
    pendingFocusNodeId: null,
    focusPassiveNode: (nodeId) => set({ activeTab: 'tree', pendingFocusNodeId: nodeId }),
    pendingPoe2TimelessFinder: null,
    openPoe2TimelessFinderOnTree: (handoff) =>
      set((state) => ({
        activeTab: 'tree',
        pendingPoe2TimelessFinder: { ...handoff, sessionEpoch: state.buildSessionEpoch },
      })),
    clearPendingPoe2TimelessFinder: () => set({ pendingPoe2TimelessFinder: null }),
    craftHandoff: null,
    treePaintMode: 'shared',
    treeFocusMode: false,
    corsProxyUrl: DEFAULT_CORS_PROXY,
    dataLoading: !hasOfficialTreeLoaded(initial.build.game, initial.build.tree.treeVersion),
    calcReady: false,
    calcError: null,
    treeRevision: 0,
    treeVersionError: null,
    buildSessionEpoch: 0,
    retryCalc: () => scheduleCalc(get().build),
    experiments: initialExperiments,
    setExperimentEnabled: (id, enabled) => {
      const experiments = { ...get().experiments, [id]: enabled };
      savePersistedExperiments(experiments);
      set({ experiments });
    },
    resetExperiments: () => {
      savePersistedExperiments(null);
      set({ experiments: defaultExperiments() });
    },
    build: initial.build,
    calc: createEmptyCalcOutput(initial.build),
    past: [],
    future: [],
    canUndo: false,
    canRedo: false,
    autosaveStatus: initial.autosaveStatus,
    lastAutosavedAt: initial.lastAutosavedAt,
    autosaveError: null,
    autosaveSnapshotCount: 0,
    autosaveSnapshotRevision: getDraftSnapshotRevision(),
    autosaveIdbConfirmed: false,
    autosaveTabSessionOk: initial.autosaveTabSessionOk,
    recoverableDraft: null,
    lastManualSavedAt: null,
    lastManualSavedName: null,
    lastManualSaveError: null,
    libraryRevision: 0,
    savedBuildCount: 0,
    lastManualSavedId: null,
    lastManualSavedBuild: null,
    libraryModalRequest: null,
    refreshSavedBuildCount: async () => {
      const request = ++savedCountRequest;
      try {
        const records = await listSavedBuilds();
        if (request === savedCountRequest) set({ savedBuildCount: records.length });
      } catch { /* Keep the last known count when storage is unavailable. */ }
    },
    openBuildLibraryModal: (tab, highlightBuildId) => set({
      libraryModalRequest: { tab: tab ?? 'saved', highlightBuildId, nonce: Date.now() + Math.random() },
    }),
    clearBuildLibraryModalRequest: () => set({ libraryModalRequest: null }),

    getBuildMutationSeq: () => buildMutationSeq,

    clearManualSaveError: () => set({ lastManualSaveError: null }),

    dismissRecoverableDraft: () => {
      recoverableDraftDismissed = true;
      set({ recoverableDraft: null });
    },

    acceptRecoverableDraft: async () => {
      const rec = get().recoverableDraft;
      if (!rec) return false;
      recoverableDraftDismissed = true;
      userHasInteractedWithBuild = true;
      set({ recoverableDraft: null });
      await get().replaceBuild(rec.build, { skipBeforeReplaceBackup: true });
      return true;
    },

    refreshAutosaveSnapshotCount: async () => {
      const snapshots = await listDraftSnapshots();
      set({
        autosaveSnapshotCount: snapshots.length,
        autosaveSnapshotRevision: getDraftSnapshotRevision(),
      });
    },

    flushDraftNow: async (reason = 'manual'): Promise<FlushDraftResult> => {
      clearAutosaveDebounce();
      const { build, locale } = get();
      const res = persistToBrowserStorage(build, locale);
      applySyncPersistStatus(res);
      const { rec, durableOk, expectedFp } = await saveSnapshotAndSyncCount(build, reason, locale);
      if (doesCurrentBuildMatch(build, expectedFp)) {
        if (durableOk && rec) {
          if (!res.lsOk) {
            set({
              autosaveStatus: 'fallback-idb',
              autosaveIdbConfirmed: true,
              lastAutosavedAt: rec.savedAt,
            });
          } else {
            set({ autosaveIdbConfirmed: true });
          }
        } else if (!res.lsOk && !res.tabOk) {
          set({
            autosaveStatus: 'error',
            autosaveIdbConfirmed: false,
          });
        } else {
          set({ autosaveIdbConfirmed: false });
        }
      }
      const durable = durableOk || res.lsOk || res.tabOk;
      const storage: FlushDraftResult['storage'] = durableOk
        ? 'idb'
        : res.lsOk
          ? 'localStorage'
          : res.tabOk
            ? 'sessionStorage'
            : rec
              ? 'memory'
              : 'none';
      return {
        ok: durable,
        durable,
        idbDurable: durableOk,
        storage,
      };
    },

    saveCurrentBuildToLibrary: (opts) => {
      const asNewCopy = Boolean(opts?.asNewCopy);
      const runSave = async (): Promise<SaveBuildRecordResult & { record: SavedBuildRecord }> => {
        const hadPendingAutosaveDebounce = autosaveDebounceTimer !== null;
        if (!asNewCopy) {
          clearAutosaveDebounce();
        }
        const startState = get();
        const startMutationSeq = buildMutationSeq;
        const { build, calc, locale, past, future, buildSessionEpoch: startSessionEpoch } = startState;
        const now = Date.now();
        const suffix = Math.random().toString(36).slice(2, 6);
        const needsStableId =
          !build.id ||
          build.id.startsWith('sample-') ||
          build.id.startsWith('new-') ||
          build.id.startsWith('draft-');
        const oldId = build.id;
        const id = asNewCopy || needsStableId ? `saved_${now}_${suffix}` : build.id;
        const savedName = asNewCopy
          ? `${build.name} (${uiText(locale, '副本', 'Copy', '副本')})`
          : build.name;
        const savedBuild: Build = {
          ...build,
          id,
          name: savedName,
        };
        const record: SavedBuildRecord = {
          id,
          name: savedBuild.name,
          game: savedBuild.game,
          classId: savedBuild.classId,
          ascendancyId: savedBuild.ascendancyId,
          level: savedBuild.level,
          dps: Math.round(calc.offence.totalDps),
          life: calc.defence.life,
          energyShield: calc.defence.energyShield,
          updatedAt: now,
          build: savedBuild,
        };

        // Synchronously promote ephemeral sample/new/draft IDs onto the active build AND its
        // undo/redo history BEFORE any async await (without bumping buildSessionEpoch or
        // buildMutationSeq, so tree camera and in-flight calculations remain completely intact).
        const promoted = !asNewCopy && oldId !== id;
        const promotedActiveBuild = promoted ? { ...build, id } : build;
        if (promoted) {
          const isEphemeralEntryId = (entryId: string) =>
            entryId === oldId ||
            entryId.startsWith('sample-') ||
            entryId.startsWith('new-') ||
            entryId.startsWith('draft-');
          const rewriteHistory = (list: Build[]): Build[] =>
            list.map((entry) => (isEphemeralEntryId(entry.id) ? { ...entry, id } : entry));
          set({
            build: promotedActiveBuild,
            past: rewriteHistory(past),
            future: rewriteHistory(future),
          });
        }

        // Persist the current editing session synchronously BEFORE awaiting IndexedDB so a
        // slow library write can NEVER later overwrite newer edits/locale in browser storage.
        const syncRes = persistToBrowserStorage(promotedActiveBuild, locale);
        applySyncPersistStatus(syncRes);

        const saveRes = await saveBuildRecord(record);
        if (!saveRes.ok) {
          // If ephemeral ID promotion happened and no further edits occurred mid-save,
          // roll back the uncommitted saved_* ID so the build does not hold a phantom library ID.
          if (
            promoted &&
            get().build === promotedActiveBuild &&
            buildMutationSeq === startMutationSeq &&
            get().buildSessionEpoch === startSessionEpoch
          ) {
            set({
              build,
              past,
              future,
            });
            if (syncRes.lsOk || syncRes.tabOk) {
              const rollbackRes = persistToBrowserStorage(build, get().locale);
              applySyncPersistStatus(rollbackRes);
            }
          }
          const errMsg = localizeManualSaveError(saveRes.error, get().locale);
          set({ lastManualSaveError: errMsg });

          // If we cleared a pending autosave debounce or the active build lacks a matching durable
          // snapshot, reschedule debounced autosave so background IDB persistence is not lost.
          const liveAfterFail = get();
          syncClearDeleteRevision();
          const liveFp = computeBuildFingerprint(liveAfterFail.build);
          if (
            autosaveDebounceTimer === null &&
            (!lastDurableLatestFingerprint || liveFp !== lastDurableLatestFingerprint) &&
            (hadPendingAutosaveDebounce ||
              !(liveAfterFail.past.length === 0 && isCurrentBuildUntouchedStarter(liveAfterFail.build)))
          ) {
            const currentLsOk = Boolean(lastPersistedStateRef?.lsOk);
            const currentTabOk = Boolean(lastPersistedStateRef?.tabOk);
            autosaveDebounceTimer = setTimeout(() => {
              autosaveDebounceTimer = null;
              syncClearDeleteRevision();
              const latest = get();
              const fp = computeBuildFingerprint(latest.build);
              if (fp === lastDurableLatestFingerprint) return;
              commitAsyncSnapshot(latest.build, 'autosave', latest.locale, currentLsOk, currentTabOk);
            }, currentLsOk ? AUTOSAVE_DEBOUNCE_MS : 500);
          }

          return { ...saveRes, record };
        }

        // Library persistence confirmed: bump libraryRevision (refreshes open BuildLibraryModal)
        // and append a manual draft snapshot of the saved build without touching live browser storage.
        set((state) => ({
          lastManualSavedAt: now,
          lastManualSavedName: record.name,
          lastManualSavedId: record.id,
          lastManualSavedBuild: savedBuild,
          lastManualSaveError: null,
          libraryRevision: state.libraryRevision + 1,
        }));
        void get().refreshSavedBuildCount();
        requestLibraryPersistenceOnce();
        const snapRes = await saveSnapshotAndSyncCount(savedBuild, 'manual', locale, {
          skipLatestSlot: asNewCopy,
        });
        const activeMatchesSaved =
          !asNewCopy &&
          doesCurrentBuildMatch(promotedActiveBuild, computeBuildFingerprint(promotedActiveBuild));
        if (activeMatchesSaved && !syncRes.lsOk && (snapRes.durableOk || saveRes.storage === 'idb')) {
          set({
            autosaveStatus: 'fallback-idb',
            autosaveIdbConfirmed: true,
            lastAutosavedAt: snapRes.rec?.savedAt ?? now,
          });
        } else if (activeMatchesSaved && snapRes.durableOk) {
          set({ autosaveIdbConfirmed: true });
        }
        return { ...saveRes, record };
      };

      const next = manualSaveQueue.then(runSave, runSave);
      manualSaveQueue = next.then(() => undefined, () => undefined);
      return next;
    },

    restoreDraftFromSnapshot: async (snapshotBuild, guard): Promise<RestoreDraftResult> => {
      const myRestoreOp = ++restoreOpSeq;
      const startMutationSeq = guard?.expectedMutationSeq ?? buildMutationSeq;
      const startSessionEpoch = guard?.expectedSessionEpoch ?? get().buildSessionEpoch;
      const isStaleOrCancelled = (): boolean =>
        myRestoreOp !== restoreOpSeq ||
        buildMutationSeq !== startMutationSeq ||
        get().buildSessionEpoch !== startSessionEpoch ||
        Boolean(guard?.isCancelled?.());

      if (isStaleOrCancelled()) {
        return { ok: false, backedUpDurable: false, aborted: true, reason: 'stale' };
      }

      const cur = get().build;
      const backup = protectBeforeDestructiveReplace(cur, snapshotBuild);
      let backedUpDurable = backup.lsRescueOk;
      if (backup.needed) {
        const idbOk = await backup.idbPromise;
        backedUpDurable = backup.lsRescueOk || idbOk;
      }

      if (isStaleOrCancelled()) {
        return { ok: false, backedUpDurable, aborted: true, reason: 'stale' };
      }

      if (backup.needed && !backedUpDurable) {
        set({
          autosaveStatus: 'error',
          lastManualSaveError: backupFailedErrorMessage(get().locale),
        });
        return { ok: false, backedUpDurable: false, aborted: true, reason: 'backup-failed' };
      }

      await get().replaceBuild(snapshotBuild, { skipBeforeReplaceBackup: true });
      return { ok: true, backedUpDurable };
    },

    transformBuild: (updater) => { void commitBuild(updater(get().build)); },

    updatePoe2PlannerMeta: (patch) => {
      const cur = get().build;
      if (cur.game !== 'poe2') return;
      const planner = { ...cur.poe2Planner };
      let changed = false;
      // Preserve spaces and line breaks until export so each keystroke round-trips.
      for (const key of ['name', 'author', 'description'] as const) {
        if (!Object.hasOwn(patch, key)) continue;
        const limit = key === 'description' ? POE2_PLANNER_MAX_TEXT_LENGTH : POE2_PLANNER_MAX_META_LENGTH;
        const raw = patch[key];
        const value = raw ? sliceUtf16Safe(raw, limit) || undefined : undefined;
        if (planner[key] === value) continue;
        if (value) planner[key] = value;
        else delete planner[key];
        changed = true;
      }
      if (changed) commitPlanner(cur, planner);
    },

    setPoe2PlannerSlotNote: (slot, note) => {
      const cur = get().build;
      if (cur.game !== 'poe2' || !isValidPoe2PlannerSlot(slot)) return;
      const slotNotes = { ...cur.poe2Planner?.slotNotes };
      const previous = slotNotes[slot];
      if (!note?.text) {
        if (!previous) return;
        delete slotNotes[slot];
      } else {
        const slotLimit = Math.min(
          POE2_PLANNER_MAX_SLOT_TEXT_LENGTH,
          Math.max(POE2_PLANNER_MAX_TEXT_LENGTH, previous?.text.length ?? 0),
        );
        const text = sliceUtf16Safe(note.text, slotLimit);
        const mode = normalizePoe2PlannerSlotNoteMode(note.mode);
        if (previous?.text === text && normalizePoe2PlannerSlotNoteMode(previous.mode) === mode) return;
        slotNotes[slot] = mode === 'prepend' ? { text } : { text, mode };
      }
      commitPlanner(cur, { ...cur.poe2Planner, slotNotes });
    },

    undo: () => {
      const { past, future, build } = get();
      if (past.length === 0) return;
      userHasInteractedWithBuild = true;
      ++buildMutationSeq;
      const rawPrevious = past[past.length - 1]!;
      const previous = migrateLegacyWeaponSet3Build(rawPrevious).build;
      const nextPast = past.slice(0, -1);
      const nextFuture = [build, ...future].slice(0, MAX_HISTORY);
      persistState(previous, get().locale);
      set({
        build: previous,
        treePaintMode: reconcileTreePaintMode(get().treePaintMode, previous),
        calcReady: false,
        past: nextPast,
        future: nextFuture,
        canUndo: nextPast.length > 0,
        canRedo: nextFuture.length > 0,
        recoverableDraft: null,
      });
      void scheduleCalc(previous);
    },

    redo: () => {
      const { past, future, build } = get();
      if (future.length === 0) return;
      userHasInteractedWithBuild = true;
      ++buildMutationSeq;
      const rawNext = future[0]!;
      const next = migrateLegacyWeaponSet3Build(rawNext).build;
      const nextFuture = future.slice(1);
      const nextPast = [...past, build].slice(-MAX_HISTORY);
      persistState(next, get().locale);
      set({
        build: next,
        treePaintMode: reconcileTreePaintMode(get().treePaintMode, next),
        calcReady: false,
        past: nextPast,
        future: nextFuture,
        canUndo: nextPast.length > 0,
        canRedo: nextFuture.length > 0,
        recoverableDraft: null,
      });
      void scheduleCalc(next);
    },

    ensureBuildCodecDataLoaded: async (gameArg) => {
      const game = gameArg ?? get().build.game;
      if (codecDataLoaded[game]) return codecDataLoaded[game];
      const task = loadDataManifest('/data')
        .then((manifest) =>
          Promise.all([
            loadOfficialGems(game, '/data'),
            loadOfficialItemTemplates(
              '/data',
              manifest?.hashes?.['i18n-item-templates.json'],
              () =>
                fetchVersionedDataJson<OfficialItemTemplateTuple[]>(
                  '/data',
                  'i18n-item-templates.json',
                  manifest,
                ),
            ),
            game === 'poe2'
              ? loadOfficialPoe2Spectres('/data').catch(() => 0)
              : Promise.resolve(0),
          ]),
        )
        .then(([, , spectreCount]) => {
          if (game === 'poe2' && !(spectreCount > 0 && hasOfficialPoe2SpectresLoaded())) {
            delete codecDataLoaded[game];
          }
          if (get().build.game === game) {
            set({ treeRevision: get().treeRevision + 1 });
          }
        })
        .catch((err) => {
          console.warn('[WebPoB] Failed to load gem/template dataset:', err);
          delete codecDataLoaded[game];
        });
      codecDataLoaded[game] = task;
      return task;
    },

    ensureSecondaryDataLoaded: async (gameArg) => {
      const game = gameArg ?? get().build.game;
      if (secondaryLoaded[game]) return secondaryLoaded[game];
      const task = Promise.all([
        get().ensureBuildCodecDataLoaded(game),
        loadOfficialBaseItems(game, '/data'),
        loadOfficialCraftMods(game, '/data'),
        loadOfficialUniques(game, '/data'),
        loadOfficialStatMatcher(game, '/data'),
        loadOfficialPassiveMods(game, '/data'),
        loadOfficialGameConstants(game, '/data'),
        game === 'poe1' ? loadOfficialClusterNotables('/data') : Promise.resolve(0),
        game === 'poe2' ? loadOfficialPoe2Runes('/data') : Promise.resolve(null),
        game === 'poe2' ? loadOfficialItemMods('poe2', '/data').catch(() => 0) : Promise.resolve(0),
      ])
        .then(async () => {
          if (game === 'poe2' && (!hasOfficialPoe2SpectresLoaded() || getItemModsForGame('poe2').length === 0)) {
            delete secondaryLoaded[game];
          }
          const cur = get().build;
          if (cur.game === game) {
            set({ treeRevision: get().treeRevision + 1 });
          }
        })
        .catch((err) => {
          console.warn('[WebPoB] Failed to load secondary dataset:', err);
          delete secondaryLoaded[game];
        });
      secondaryLoaded[game] = task;
      return task;
    },

    ensureLocaleOverlayLoaded: async (gameArg, localeArg) => {
      const game = gameArg ?? get().build.game;
      const locale = localeArg ?? get().locale;
      if (locale !== 'zh-TW') return;
      if (hasLocaleOverlayLoaded(game, locale)) return;
      const inflightKey = `${game}:${locale}`;
      const existing = localeOverlayInflight.get(inflightKey);
      if (existing) return existing;
      const task = (async () => {
        const manifest = await loadDataManifest('/data');
        const manifestFile = manifest?.games?.[game]?.i18n?.[locale];
        const loaded = await loadLocaleOverlay(game, locale, '/data', manifestFile);
        if (loaded && get().build.game === game && get().locale === locale) {
          const cur = get().build;
          set({ treeRevision: get().treeRevision + 1 });
          if (
            pendingAutoPickTarget &&
            pendingAutoPickTarget.build === cur &&
            pendingAutoPickTarget.mutationSeq === buildMutationSeq &&
            pendingAutoPickTarget.locale === locale
          ) {
            if (!pendingAutoPickTarget.outputPublished) {
              void scheduleCalc(cur, { autoPickTarget: pendingAutoPickTarget });
            }
            return;
          }
          void scheduleCalc(cur);
        }
      })().finally(() => {
        if (localeOverlayInflight.get(inflightKey) === task) {
          localeOverlayInflight.delete(inflightKey);
        }
      });
      localeOverlayInflight.set(inflightKey, task);
      return task;
    },

    ensureOfficialDataLoaded: async (gameArg, treeVersionArg, options) => {
      const game = gameArg ?? get().build.game;
      const wantsLatest = treeVersionArg === 'latest';
      const forUrlImport = Boolean(options?.forUrlImport);
      // For the active game, an omitted version means the selected tree, not latest.
      // Live importers (WeGame, Maxroll, Character) explicitly pass `'latest'` so a
      // previously saved historical build in localStorage (e.g. PoE 2 `0_5`) never
      // hijacks a `1_0` import onto an outdated passive tree.
      const effectiveVersion = wantsLatest
        ? 'latest'
        : (treeVersionArg ?? (get().build.game === game ? get().build.tree.treeVersion : undefined));
      const activeLocale = get().locale;
      const pendingUrlImport = forUrlImport || hasPendingUrlBuildImport();
      // Boot the calc Web Worker in parallel with main-thread Stage 1 data fetches.
      warmCalcWorker(game, wantsLatest ? undefined : effectiveVersion, activeLocale);
      // A specific historical tree version (or explicit `'latest'`) only short-circuits
      // when THAT exact version is loaded.
      if (effectiveVersion ? hasOfficialTreeLoaded(game, effectiveVersion) : hasOfficialTreeLoaded(game)) {
        await Promise.all([
          loadOfficialClasses(game, '/data'),
          pendingUrlImport ? get().ensureBuildCodecDataLoaded(game) : Promise.resolve(),
          activeLocale === 'zh-TW' ? get().ensureLocaleOverlayLoaded(game, activeLocale) : Promise.resolve(),
        ]);
        const expectedVersion = wantsLatest ? getLatestTreeVersion(game) : effectiveVersion;
        if (
          !forUrlImport &&
          get().build.game === game &&
          normalizeTreeVersion(get().build.tree.treeVersion) === normalizeTreeVersion(expectedVersion)
        ) {
          if (!officialLoadCount) set({ dataLoading: false });
          while (
            !get().calcReady &&
            get().calcError === null &&
            get().build.game === game &&
            normalizeTreeVersion(get().build.tree.treeVersion) === normalizeTreeVersion(expectedVersion)
          ) {
            const curBuild = get().build;
            const curLocale = get().locale;
            if (
              pendingAutoPickTarget &&
              pendingAutoPickTarget.build === curBuild &&
              pendingAutoPickTarget.locale === curLocale
            ) {
              await pendingAutoPickTarget.promise;
            } else if (
              inFlightCalcTarget &&
              inFlightCalcTarget.mutationSeq === buildMutationSeq &&
              inFlightCalcTarget.locale === curLocale
            ) {
              await inFlightCalcTarget.promise;
            } else if (
              queuedCoalescedCalc &&
              queuedCoalescedCalc.mutationSeq === buildMutationSeq &&
              queuedCoalescedCalc.locale === curLocale
            ) {
              await queuedCoalescedCalc.promise;
            } else {
              await scheduleCalc(curBuild);
              break;
            }
          }
        }
        return;
      }
      const activeBuild = get().build;
      const affectsActiveBuild =
        !forUrlImport &&
        activeBuild.game === game &&
        (!effectiveVersion || (!wantsLatest && activeBuild.tree.treeVersion === effectiveVersion));
      if (affectsActiveBuild) ++calcSeq;
      ++officialLoadCount;
      set({ dataLoading: true, ...(affectsActiveBuild ? { calcReady: false } : {}) });
      try {
        const curInitial = get().build;
        const hasSocketedJewels = Object.keys(curInitial.tree.socketedJewels ?? {}).length > 0;
        // Stage 1 (Critical Path for Passive Tree): manifest + classes + passive tree
        // (+ gems/itemTemplates ONLY when importing a URL build or rendering socketed jewels on initial tree)
        const manifest = await loadDataManifest('/data');
        const [, tree] = await Promise.all([
          loadOfficialClasses(game, '/data'),
          loadOfficialTree(game, '/data', effectiveVersion),
          pendingUrlImport ? get().ensureBuildCodecDataLoaded(game) : Promise.resolve(),
          hasSocketedJewels
            ? Promise.all([
                loadOfficialItemTemplates(
                  '/data',
                  manifest?.hashes?.['i18n-item-templates.json'],
                  () =>
                    fetchVersionedDataJson<OfficialItemTemplateTuple[]>(
                      '/data',
                      'i18n-item-templates.json',
                      manifest,
                    ),
                ),
                game === 'poe1' ? loadOfficialClusterNotables('/data') : Promise.resolve(0),
              ])
            : Promise.resolve(),
          activeLocale === 'zh-TW'
            ? loadLocaleOverlay(game, 'zh-TW', '/data', manifest?.games?.[game]?.i18n?.['zh-TW'])
            : Promise.resolve(null),
        ]);
        const cur = get().build;
        if (
          cur.game === game &&
          (!effectiveVersion ||
            (!wantsLatest && cur.tree.treeVersion === effectiveVersion) ||
            (wantsLatest && normalizeTreeVersion(cur.tree.treeVersion) === normalizeTreeVersion(tree.version)))
        ) {
          // If current build is an untouched starter sample created before official tree loaded, upgrade to official sample path
          const untouchedStarter = isCurrentBuildUntouchedStarter(cur);
          const isStarterSample =
            untouchedStarter &&
            (!hasOfficialTreeLoaded(game, cur.tree.treeVersion) ||
              cur.tree.allocatedNodeIds.some((id) => !tree.nodes[id]));
          const validSharedCount = cur.tree.allocatedNodeIds.filter((id) => Boolean(tree.nodes[id])).length;
          const validWeaponSetCount =
            (cur.tree.weaponSet1NodeIds ?? []).filter((id) => Boolean(tree.nodes[id])).length +
            (cur.tree.weaponSet2NodeIds ?? []).filter((id) => Boolean(tree.nodes[id])).length +
            (cur.tree.weaponSet3NodeIds ?? []).filter((id) => Boolean(tree.nodes[id])).length;
          const validCount = validSharedCount + validWeaponSetCount;
          if (forUrlImport || (untouchedStarter && hasPendingUrlBuildImport())) {
            // The URL importer replaces the current build after critical data is ready;
            // do not commit or bump buildMutationSeq on the outgoing build.
            set({ treeRevision: get().treeRevision + 1 });
          } else if (isStarterSample || validCount === 0) {
            if (untouchedStarter) {
              const upgraded = withPoe2DefaultTree(getSampleBuild(game));
              set({ treeRevision: get().treeRevision + 1 });
              await commitBuild(upgraded, { clearHistory: true, backgroundHydration: true });
            } else {
              const startId = tree.classStartNodeIds[cur.classId] ?? Object.values(tree.classStartNodeIds)[0]!;
              const nextBuild: Build = {
                ...cur,
                tree: {
                  ...cur.tree,
                  treeVersion: tree.version,
                  allocatedNodeIds: [startId],
                  weaponSet1NodeIds: [],
                  weaponSet2NodeIds: [],
                  weaponSet3NodeIds: [],
                },
              };
              const backup = protectBeforeDestructiveReplace(cur, nextBuild);
              if (backup.needed && !backup.lsRescueOk) {
                const startMutationSeq = buildMutationSeq;
                const startSessionEpoch = get().buildSessionEpoch;
                const idbOk = await backup.idbPromise;
                if (
                  get().build !== cur ||
                  buildMutationSeq !== startMutationSeq ||
                  get().buildSessionEpoch !== startSessionEpoch
                ) {
                  set({ treeRevision: get().treeRevision + 1 });
                  return;
                }
                if (!idbOk) {
                  set({
                    treeRevision: get().treeRevision + 1,
                    autosaveStatus: 'error',
                    lastManualSaveError: backupFailedErrorMessage(get().locale),
                  });
                  return;
                }
              }
              set({ treeRevision: get().treeRevision + 1 });
              await commitBuild(nextBuild, { clearHistory: true });
            }
          } else {
            set({ treeRevision: get().treeRevision + 1 });
            await commitBuild(cur, { recordHistory: false, backgroundHydration: true });
          }
        } else {
          set({ treeRevision: get().treeRevision + 1 });
        }

        // Stage 2 (Post-load Idle): hydrate main-thread gems & item templates from HTTP/SW cache
        // already populated by `calc.worker`, without fetching `uniques.json` until Items/Jewel UI opens.
        if (typeof window !== 'undefined' && !pendingUrlImport) {
          const warmMainThreadCache = () => {
            const scheduleIdle = (
              window as unknown as {
                requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void;
              }
            ).requestIdleCallback;
            const run = () => {
              void get().ensureBuildCodecDataLoaded(game);
              if (game === 'poe1') void loadOfficialClusterNotables('/data');
            };
            if (scheduleIdle) {
              scheduleIdle(run, { timeout: 3000 });
            } else {
              setTimeout(run, 1200);
            }
          };
          if (typeof document !== 'undefined' && document.readyState !== 'complete') {
            window.addEventListener('load', warmMainThreadCache, { once: true });
          } else {
            warmMainThreadCache();
          }
        }
      } catch (err) {
        console.warn('[WebPoB] Failed to load official dataset, using built-in fallback:', err);
      } finally {
        --officialLoadCount;
        set({ dataLoading: officialLoadCount > 0 });
      }
    },

    setLocale: (locale) => {
      ++buildMutationSeq;
      syncDocumentLang(locale);
      persistState(get().build, locale);
      set({ locale, calcReady: false, calcError: null });
      void scheduleCalc(get().build);
      if (locale === 'zh-TW') {
        void get().ensureLocaleOverlayLoaded(get().build.game, locale);
      }
    },

    setActiveTab: (activeTab) =>
      set((state) => ({
        activeTab,
        pendingFocusNodeId: null,
        ...(activeTab !== 'tree' ? { pendingPoe2TimelessFinder: null } : {}),
        ...(activeTab !== 'tree' && state.treeFocusMode ? { treeFocusMode: false } : {}),
      })),
    openImportTab: () =>
      set((state) => ({
        activeTab: 'import',
        pendingFocusNodeId: null,
        ...(state.treeFocusMode ? { treeFocusMode: false } : {}),
        importFocusNonce: state.importFocusNonce + 1,
      })),
    openCraftingBench: (slot, item = null) => {
      if (get().build.game !== 'poe2') return;
      set((state) => ({
        craftHandoff: { slot, item, nonce: Date.now() + Math.random() },
        activeTab: 'craft',
        ...(state.treeFocusMode ? { treeFocusMode: false } : {}),
      }));
    },
    clearCraftHandoff: () => set({ craftHandoff: null }),
    setTreePaintMode: (treePaintMode) =>
      set((state) => ({ treePaintMode: reconcileTreePaintMode(treePaintMode, state.build) })),
    setTreeFocusMode: (treeFocusMode) =>
      set((state) => ({ treeFocusMode: state.activeTab === 'tree' ? treeFocusMode : false })),
    toggleTreeFocusMode: () =>
      set((state) => ({ treeFocusMode: state.activeTab === 'tree' ? !state.treeFocusMode : false })),
    setCorsProxyUrl: (corsProxyUrl) => set({ corsProxyUrl }),

    switchGame: (game) => {
      if (get().build.game === game) return;
      const cur = get().build;
      const sample = withPoe2DefaultTree(getSampleBuild(game));
      applyProtectedDestructiveAction(cur, sample, () => {
        set((state) => ({
          treePaintMode: 'shared',
          craftHandoff: null,
          pendingPoe2TimelessFinder: null,
          recoverableDraft: null,
          ...(game === 'poe1' && state.activeTab === 'craft' ? { activeTab: 'items' as ActiveTab } : {}),
        }));
        void commitBuild(sample, { clearHistory: true });
        void get().ensureOfficialDataLoaded(game);
      });
    },

    loadSampleBuild: (game) => {
      const cur = get().build;
      const targetGame = game ?? cur.game;
      const sample = withPoe2DefaultTree(getSampleBuild(targetGame));
      return applyProtectedDestructiveAction(cur, sample, () => {
        set((state) => ({
          treePaintMode: 'shared',
          pendingPoe2TimelessFinder: null,
          recoverableDraft: null,
          ...(targetGame === 'poe1' && state.activeTab === 'craft' ? { activeTab: 'items' as ActiveTab, craftHandoff: null } : {}),
        }));
        void commitBuild(sample, { clearHistory: true });
      });
    },

    createNewBuild: (game) => {
      const cur = get().build;
      const targetGame = game ?? cur.game;
      const blank = withPoe2DefaultTree(createEmptyBuild(targetGame));
      applyProtectedDestructiveAction(cur, blank, () => {
        set((state) => ({
          treePaintMode: 'shared',
          pendingPoe2TimelessFinder: null,
          recoverableDraft: null,
          ...(targetGame === 'poe1' && state.activeTab === 'craft' ? { activeTab: 'items' as ActiveTab, craftHandoff: null } : {}),
        }));
        void commitBuild(blank, { clearHistory: true });
      });
    },

    replaceBuild: async (nextBuild, options) => {
      const isCallerGuardStale = () =>
        Boolean(options?.isCancelled?.()) ||
        (options?.expectedMutationSeq !== undefined && buildMutationSeq !== options.expectedMutationSeq) ||
        (options?.expectedSessionEpoch !== undefined && get().buildSessionEpoch !== options.expectedSessionEpoch);
      if (isCallerGuardStale()) return false;
      if (!options?.fromColdStartRecovery) {
        userHasInteractedWithBuild = true;
      }
      const opTicket = ++destructiveReplaceOpSeq;
      let existingBuild = get().build;
      if (!options?.skipBeforeReplaceBackup) {
        const startMutationSeq = buildMutationSeq;
        const startSessionEpoch = get().buildSessionEpoch;
        const guard = protectBeforeDestructiveReplace(existingBuild, nextBuild);
        if (guard.needed && !guard.lsRescueOk) {
          const idbOk = await guard.idbPromise;
          if (
            isCallerGuardStale() ||
            opTicket !== destructiveReplaceOpSeq ||
            buildMutationSeq !== startMutationSeq ||
            get().buildSessionEpoch !== startSessionEpoch
          ) {
            return false;
          }
          if (!idbOk) {
            set({
              autosaveStatus: 'error',
              lastManualSaveError: backupFailedErrorMessage(get().locale),
            });
            return false;
          }
          existingBuild = get().build;
        }
      }
      if (isCallerGuardStale()) return false;
      let effectiveBuild = nextBuild;
      let preservedMainSkill = false;
      if (
        options?.reconcileCharacterSkills &&
        existingBuild.game === nextBuild.game &&
        existingBuild.name.trim().length > 0 &&
        existingBuild.name.trim().toLowerCase() === nextBuild.name.trim().toLowerCase()
      ) {
        effectiveBuild = reconcileCharacterImportEquipment(nextBuild, existingBuild);
        if (existingBuild.skills.length > 0) {
          effectiveBuild = reconcileCharacterImportSkills(effectiveBuild, existingBuild);
          preservedMainSkill = Boolean(
            existingBuild.mainSkillGroupId &&
              effectiveBuild.skills.some((group) => group.id === existingBuild.mainSkillGroupId),
          );
        }
      }
      set((state) => ({
        treePaintMode: 'shared',
        recoverableDraft: null,
        craftHandoff: null,
        pendingPoe2TimelessFinder: null,
        ...(effectiveBuild.game === 'poe1' && state.activeTab === 'craft' ? { activeTab: 'items' as ActiveTab } : {}),
      }));
      const replaceMutationSeq = ++buildMutationSeq;
      const replaceLocale = get().locale;
      const autoPickBox: {
        finish: (() => void) | null;
        target: PendingAutoPickTarget | null;
      } = { finish: null, target: null };
      try {
        const calcPromise = commitBuild(effectiveBuild, {
          clearHistory: true,
          preserveMutationSeq: true,
          preserveUserInteraction: Boolean(options?.fromColdStartRecovery),
          createAutoPickTarget: (reconciledBuild) => {
            if (options?.autoPickBestSkill && !preservedMainSkill && buildNeedsAutoPickBestSkill(reconciledBuild)) {
              const gatePromise = new Promise<void>((resolve) => {
                autoPickBox.finish = resolve;
              });
              autoPickBox.target = {
                mutationSeq: replaceMutationSeq,
                locale: replaceLocale,
                build: reconciledBuild,
                ticket: 0,
                outputPublished: false,
                calcPromise: Promise.resolve(),
                promise: gatePromise,
              };
              return autoPickBox.target;
            }
            return undefined;
          },
        });
        // Imported builds may target a historical tree version (old share links). Load
        // that exact passive tree so allocated nodes keep rendering correctly.
        const targetVersion = effectiveBuild.tree?.treeVersion;
        if (targetVersion && !hasOfficialTreeLoaded(effectiveBuild.game, targetVersion)) {
          await get().ensureOfficialDataLoaded(effectiveBuild.game, targetVersion);
        }
        let lastAwaitedCalc: Promise<void> = calcPromise;
        await lastAwaitedCalc;
        while (
          autoPickBox.target &&
          pendingAutoPickTarget === autoPickBox.target &&
          autoPickBox.target.calcPromise !== lastAwaitedCalc
        ) {
          lastAwaitedCalc = autoPickBox.target.calcPromise;
          await lastAwaitedCalc;
        }
        const committedBuild = get().build;
        const activeAutoPickTarget = autoPickBox.target;
        if (activeAutoPickTarget) {
          const initialCalcSucceeded =
            pendingAutoPickTarget === activeAutoPickTarget &&
            activeAutoPickTarget.outputPublished &&
            activeAutoPickTarget.build === committedBuild &&
            activeAutoPickTarget.ticket === calcSeq &&
            get().calcError === null &&
            committedBuild.id === effectiveBuild.id &&
            buildMutationSeq === replaceMutationSeq &&
            get().locale === replaceLocale;
          if (initialCalcSucceeded && buildNeedsAutoPickBestSkill(committedBuild)) {
            try {
              const picked = await pickBestSkillInWorker(committedBuild, get().locale);
              const cur = get().build;
              if (
                pendingAutoPickTarget === activeAutoPickTarget &&
                cur === committedBuild &&
                activeAutoPickTarget.ticket === calcSeq &&
                buildMutationSeq === replaceMutationSeq &&
                get().locale === replaceLocale
              ) {
                if (picked?.changed && picked.totalDps > 0) {
                  let upgraded: Build = syncActiveItemSetWeaponSet(
                    { ...cur, mainSkillGroupId: picked.mainSkillGroupId },
                    picked.activeWeaponSet,
                  );
                  if (upgraded.skillSets && upgraded.skillSets.length > 0) {
                    const idx = Math.max(
                      0,
                      Math.min(upgraded.skillSets.length - 1, upgraded.activeSkillSetIndex ?? 0),
                    );
                    upgraded = {
                      ...upgraded,
                      skillSets: upgraded.skillSets.map((s, i) =>
                        i === idx ? { ...s, mainSkillGroupId: upgraded.mainSkillGroupId } : s,
                      ),
                    };
                  }
                  ++calcSeq;
                  persistState(upgraded, get().locale);
                  set({ build: upgraded, calc: picked.output, calcReady: true, calcError: null });
                } else if (get().calcError === null) {
                  set({ calcReady: true });
                }
              }
            } catch (err) {
              console.warn('[WebPoB] Auto-pick highest DPS skill failed:', err);
              if (
                pendingAutoPickTarget === activeAutoPickTarget &&
                get().build === committedBuild &&
                activeAutoPickTarget.ticket === calcSeq &&
                buildMutationSeq === replaceMutationSeq &&
                get().locale === replaceLocale &&
                get().calcError === null
              ) {
                set({ calcReady: true });
              }
            }
          } else if (initialCalcSucceeded && get().build === committedBuild) {
            set({ calcReady: true });
          }
        }
        return true;
      } finally {
        if (autoPickBox.target && pendingAutoPickTarget === autoPickBox.target) {
          pendingAutoPickTarget = null;
        }
        autoPickBox.finish?.();
      }
    },

    autoPickBestDpsSkill: async () => {
      const snapshotBuild = get().build;
      if (snapshotBuild.skills.length === 0) return null;
      const startSeq = calcSeq;
      const startMutationSeq = buildMutationSeq;
      let picked: BestDpsSkillSelection;
      try {
        picked = await pickBestSkillInWorker(snapshotBuild, get().locale);
      } catch (err) {
        console.warn('[WebPoB] Auto-pick highest DPS skill failed:', err);
        return null;
      }
      const latest = get().build;
      if (buildMutationSeq !== startMutationSeq || calcSeq !== startSeq) return null;
      if (picked.changed && picked.totalDps > 0) {
        let upgraded: Build = syncActiveItemSetWeaponSet(
          { ...latest, mainSkillGroupId: picked.mainSkillGroupId },
          picked.activeWeaponSet,
        );
        if (upgraded.skillSets && upgraded.skillSets.length > 0) {
          const idx = Math.max(
            0,
            Math.min(upgraded.skillSets.length - 1, upgraded.activeSkillSetIndex ?? 0),
          );
          upgraded = {
            ...upgraded,
            skillSets: upgraded.skillSets.map((s, i) =>
              i === idx ? { ...s, mainSkillGroupId: upgraded.mainSkillGroupId } : s,
            ),
          };
        }
        ++calcSeq;
        ++buildMutationSeq;
        persistState(upgraded, get().locale);
        const nextPast = [...get().past, latest].slice(-MAX_HISTORY);
        set({
          build: upgraded,
          calc: picked.output,
          calcReady: true,
          past: nextPast,
          future: [],
          canUndo: nextPast.length > 0,
          canRedo: false,
        });
      }
      return picked;
    },

    setTreeVersion: async (requestedVersion) => {
      const nextVersion = normalizeTreeVersion(requestedVersion);
      if (!nextVersion) return;
      ++treeSpecSeq;
      set({ treeVersionError: null });
      const ticket = ++treeVersionSeq;
      const startSessionEpoch = get().buildSessionEpoch;
      const startMutationSeq = buildMutationSeq;
      const initialBuild = get().build;
      if (normalizeTreeVersion(initialBuild.tree.treeVersion) === nextVersion && hasOfficialTreeLoaded(initialBuild.game, nextVersion)) return;
      const tree = await loadOfficialTree(initialBuild.game, '/data', nextVersion);
      const cur = get().build;
      if (
        ticket !== treeVersionSeq ||
        get().buildSessionEpoch !== startSessionEpoch ||
        buildMutationSeq !== startMutationSeq ||
        cur.game !== initialBuild.game ||
        cur.tree.treeVersion !== initialBuild.tree.treeVersion ||
        cur.activeTreeSpecIndex !== initialBuild.activeTreeSpecIndex
      ) {
        return;
      }
      if (normalizeTreeVersion(tree.version) !== nextVersion) throw new Error('Requested passive tree version is unavailable');
      if (cur.game === 'poe2' && !isPoe2CharacterCompatible(tree, cur.classId, cur.ascendancyId)) {
        const message = poe2TreeCompatibilityError(get().locale);
        set({ treeVersionError: message });
        throw new Error(message);
      }
      const exists = (id: number) => Boolean(tree.nodes[id]);
      const prune = <T,>(entries: Record<number, T> | undefined) => entries && Object.fromEntries(Object.entries(entries).filter(([id]) => exists(Number(id))));
      const startId = tree.classStartNodeIds[cur.classId];
      const activeIndex = Math.max(0, Math.min((cur.treeSpecs?.length ?? 1) - 1, cur.activeTreeSpecIndex ?? 0));
      const nextTree = {
        ...cur.tree,
        title: cur.treeSpecs?.[activeIndex]?.title ?? cur.tree.title,
        treeVersion: nextVersion,
        allocatedNodeIds: [...new Set([...cur.tree.allocatedNodeIds.filter(exists), ...(startId === undefined ? [] : [startId])])],
        weaponSet1NodeIds: cur.tree.weaponSet1NodeIds.filter(exists),
        weaponSet2NodeIds: cur.tree.weaponSet2NodeIds.filter(exists),
        weaponSet3NodeIds: (cur.tree.weaponSet3NodeIds ?? []).filter(exists),
        attributeOverrides: prune(cur.tree.attributeOverrides),
        masteryEffects: prune(cur.tree.masteryEffects) ?? {},
        socketedJewels: prune(cur.tree.socketedJewels),
        nodeOverrides: prune(cur.tree.nodeOverrides),
        clusterNodeIds: cur.tree.clusterNodeIds?.filter(exists),
      };
      set({ treeRevision: get().treeRevision + 1 });
      await commitBuild({ ...cur, tree: nextTree,
        treeSpecs: cur.treeSpecs?.map((spec, index) => index === activeIndex ? { ...nextTree, title: spec.title } : spec),
      });
    },

    setBuildMeta: (patch) => {
      const cur = get().build;
      const tree = getTreeForGame(cur.game, cur.tree.treeVersion);
      const classes = cur.game === 'poe2' ? getPoe2ClassesForTree(getClassesForGame(cur.game), tree) : getClassesForGame(cur.game);
      const selectedClass = classes.find(c => c.id === (patch.classId ?? cur.classId));
      if (cur.game === 'poe2' && tree.isOfficialFull && ((patch.classId !== undefined && !selectedClass) ||
        (patch.ascendancyId && getAscendancyStartNodeId(tree, patch.ascendancyId) === undefined))) return;
      let next: Build =
        patch.activeWeaponSet !== undefined
          ? syncActiveItemSetWeaponSet({ ...cur, ...patch }, patch.activeWeaponSet)
          : { ...cur, ...patch };
      if (patch.level !== undefined && patch.level !== cur.level) {
        const syncedConfig = syncEnemyConfigForCharacterLevel(cur.game, cur.level, patch.level, next.config);
        if (syncedConfig !== next.config) {
          next = { ...next, config: syncedConfig };
        }
      }
      if (patch.classId && patch.classId !== cur.classId) {
        const classDef = classes.find((c) => c.id === patch.classId) ?? classes[0]!;
        const startId = tree.classStartNodeIds[classDef.id] ?? Object.values(tree.classStartNodeIds)[0]!;
        const nextAsc = classDef.ascendancies[0]?.id ?? '';
        const ascStartId = getAscendancyStartNodeId(tree, nextAsc);
        const secStartId =
          cur.game === 'poe1'
            ? getAscendancyStartNodeId(tree, next.secondaryAscendancyId)
            : undefined;
        const seeded = [startId, ascStartId, secStartId].filter((id): id is number => id !== undefined);
        next = {
          ...next,
          ascendancyId: nextAsc,
          tree: {
            ...next.tree,
            allocatedNodeIds: [...new Set(seeded)],
            allocationOrder: undefined,
            ascendancyAllocationOrder: undefined,
            clusterNodeIds: [],
            weaponSet1NodeIds: [],
            weaponSet2NodeIds: [],
            weaponSet3NodeIds: [],
          },
        };
      } else if (patch.ascendancyId !== undefined && patch.ascendancyId !== cur.ascendancyId) {
        // Strip previous primary ascendancy nodes (preserving any Bloodline secondary ascendancy nodes)
        const keptNodes = cur.tree.allocatedNodeIds.filter((id) => {
          const asc = tree.nodes[id]?.ascendancyId;
          return !asc || isBloodlineAscendancyId(asc);
        });
        const ascStartId = getAscendancyStartNodeId(tree, patch.ascendancyId);
        next = {
          ...next,
          tree: {
            ...next.tree,
            allocatedNodeIds: ascStartId ? [...new Set([...keptNodes, ascStartId])] : keptNodes,
          },
        };
      } else if (
        patch.secondaryAscendancyId !== undefined &&
        patch.secondaryAscendancyId !== (cur.secondaryAscendancyId ?? '')
      ) {
        // Strip previous Bloodline / Secondary Ascendancy nodes and seed the newly chosen Bloodline start node
        const nextSecondary = patch.secondaryAscendancyId || undefined;
        const keptNodes = cur.tree.allocatedNodeIds.filter(
          (id) => !isBloodlineAscendancyId(tree.nodes[id]?.ascendancyId),
        );
        const secStartId = nextSecondary ? getAscendancyStartNodeId(tree, nextSecondary) : undefined;
        next = {
          ...next,
          secondaryAscendancyId: nextSecondary,
          tree: {
            ...next.tree,
            secondaryAscendancyId: nextSecondary,
            allocatedNodeIds: secStartId ? [...new Set([...keptNodes, secStartId])] : keptNodes,
          },
        };
      }
      if (cur.game === 'poe2' && (next.classId !== cur.classId || next.ascendancyId !== cur.ascendancyId)) {
        const sharedSet = new Set(next.tree.allocatedNodeIds);
        const shared = resolvePassiveUnlockSet(tree, sharedSet, next.tree.masteryEffects, next.ascendancyId);
        const modeUnlockSets = [
          shared,
          next.tree.weaponSet1NodeIds.length
            ? resolvePassiveUnlockSet(tree, new Set([...sharedSet, ...next.tree.weaponSet1NodeIds]), next.tree.masteryEffects, next.ascendancyId)
            : shared,
          next.tree.weaponSet2NodeIds.length
            ? resolvePassiveUnlockSet(tree, new Set([...sharedSet, ...next.tree.weaponSet2NodeIds]), next.tree.masteryEffects, next.ascendancyId)
            : shared,
          (next.tree.weaponSet3NodeIds ?? []).length
            ? resolvePassiveUnlockSet(tree, new Set([...sharedSet, ...(next.tree.weaponSet3NodeIds ?? [])]), next.tree.masteryEffects, next.ascendancyId)
            : shared,
        ] as const;
        const modes = [0, 1, 2, 3] as const;
        const before = modes.map(mode => resolveActiveTreeReachability(cur, tree, { mode }).reachable);
        const after = modes.map(mode => resolveActiveTreeReachability(next, tree, { mode }).reachable);
        const keep = (id: number, mode: 0 | 1 | 2 | 3) =>
          areNodeUnlockConstraintsMet(tree.nodes[id], modeUnlockSets[mode], next.ascendancyId) &&
          !(before[mode]!.has(id) && !after[mode]!.has(id));
        next = { ...next, tree: { ...next.tree,
          allocatedNodeIds: next.tree.allocatedNodeIds.filter(id => keep(id, 0)),
          weaponSet1NodeIds: next.tree.weaponSet1NodeIds.filter(id => keep(id, 1)),
          weaponSet2NodeIds: next.tree.weaponSet2NodeIds.filter(id => keep(id, 2)),
          weaponSet3NodeIds: (next.tree.weaponSet3NodeIds ?? []).filter(id => keep(id, 3)),
        } };
        const allocated = new Set([...next.tree.allocatedNodeIds, ...next.tree.weaponSet1NodeIds, ...next.tree.weaponSet2NodeIds, ...(next.tree.weaponSet3NodeIds ?? [])]);
        next.tree.attributeOverrides = Object.fromEntries(Object.entries(next.tree.attributeOverrides ?? {}).filter(([id]) => allocated.has(Number(id))));
      }
      userHasInteractedWithBuild = true;
      commitBuild(next);
    },

    setAttributeOverride: (nodeId, attr) => {
      const cur = get().build;
      const tree = getTreeForGame(cur.game, cur.tree.treeVersion);
      const cid = resolveCanonicalPassiveNodeId(tree, nodeId);
      if (attr !== null && ![cur.tree.allocatedNodeIds, cur.tree.weaponSet1NodeIds, cur.tree.weaponSet2NodeIds, cur.tree.weaponSet3NodeIds ?? []]
        .some(ids => ids.some(id => resolveCanonicalPassiveNodeId(tree, id) === cid))) return;
      if ((cur.tree.attributeOverrides?.[cid] ?? null) === attr) return;
      const next = { ...cur.tree.attributeOverrides };
      if (attr === null) delete next[cid];
      else next[cid] = attr;
      void commitBuild({ ...cur, tree: { ...cur.tree, attributeOverrides: next } });
    },

    unallocatePassiveNode: (rawNodeId) => {
      const cur = get().build;
      const tree = getTreeForGame(cur.game, cur.tree.treeVersion);
      if (cur.game === 'poe1' && (rawNodeId >= CLUSTER_NODE_SIGNAL_BIT || POE1_NESTED_PROXY_SOCKET_IDS.has(rawNodeId))) {
        if (!(cur.tree.clusterNodeIds ?? []).includes(rawNodeId) && !cur.tree.allocatedNodeIds.includes(rawNodeId)) return;
        const next = toggleClusterSubgraphNode(cur, tree, rawNodeId);
        if (next !== cur) void commitBuild(next, { coalesceCalc: true });
        return;
      }
      const canonicalize = (ids: number[]) => [...new Set(ids.map(id => resolveCanonicalPassiveNodeId(tree, id)))];
      const canonicalCur: Build = { ...cur, tree: { ...cur.tree,
        allocatedNodeIds: canonicalize(cur.tree.allocatedNodeIds),
        weaponSet1NodeIds: canonicalize(cur.tree.weaponSet1NodeIds),
        weaponSet2NodeIds: canonicalize(cur.tree.weaponSet2NodeIds),
        weaponSet3NodeIds: canonicalize(cur.tree.weaponSet3NodeIds ?? []),
      } };
      const cid = resolveCanonicalPassiveNodeId(tree, rawNodeId);
      const startId = tree.classStartNodeIds[cur.classId] ?? canonicalCur.tree.allocatedNodeIds[0] ?? 0;
      const ascStartId = getAscendancyStartNodeId(tree, cur.ascendancyId);
      const secondaryAscStartId = cur.game === 'poe1' ? getAscendancyStartNodeId(tree, cur.secondaryAscendancyId) : undefined;
      const rootIds = [startId, ascStartId, secondaryAscStartId].filter((id): id is number => id !== undefined);
      if (rootIds.includes(cid)) return;
      const mode = canonicalCur.tree.allocatedNodeIds.includes(cid) ? 'shared'
        : canonicalCur.tree.weaponSet1NodeIds.includes(cid) ? 'set1'
          : canonicalCur.tree.weaponSet2NodeIds.includes(cid) ? 'set2' : canonicalCur.tree.weaponSet3NodeIds?.includes(cid) ? 'set3' : null;
      if (!mode) return;
      const removalRoots = [...new Set([...rootIds, ...resolveActiveAlternateClassStartIds(canonicalCur, tree)])];
      const next = removePassiveNodeWithWeaponSets(tree, canonicalCur.tree, removalRoots, cid, mode);
      const candidate: Build = { ...canonicalCur, tree: { ...canonicalCur.tree, ...next } };
      const pruned = pruneInvalidJumpNodes(canonicalCur, candidate, tree, rootIds);
      const withJumpPruned: Build = { ...candidate, tree: { ...candidate.tree, ...pruned } };
      const finalTree = cur.game === 'poe1' ? pruneDisconnectedClusterSubgraphNodes(withJumpPruned, tree) : withJumpPruned.tree;
      const allocated = new Set([...finalTree.allocatedNodeIds, ...finalTree.weaponSet1NodeIds, ...finalTree.weaponSet2NodeIds, ...(finalTree.weaponSet3NodeIds ?? [])]);
      const attributeOverrides = { ...finalTree.attributeOverrides };
      for (const id of Object.keys(attributeOverrides)) {
        if (!allocated.has(Number(id))) delete attributeOverrides[Number(id)];
      }
      void commitBuild({ ...withJumpPruned, tree: { ...finalTree, attributeOverrides } }, { coalesceCalc: true });
    },

    togglePassiveNode: (rawNodeId) => {
      const cur = get().build;
      const mode = get().treePaintMode;
      const tree = getTreeForGame(cur.game, cur.tree.treeVersion);

      if (
        cur.game === 'poe1' &&
        (rawNodeId >= CLUSTER_NODE_SIGNAL_BIT || POE1_NESTED_PROXY_SOCKET_IDS.has(rawNodeId))
      ) {
        const nextBuild = toggleClusterSubgraphNode(cur, tree, rawNodeId);
        if (nextBuild !== cur) commitBuild(reconcileBuildAllocationOrder(nextBuild, tree, {
          appendedPath: [...nextBuild.tree.allocatedNodeIds, ...(nextBuild.tree.clusterNodeIds ?? [])]
            .filter(id => !cur.tree.allocatedNodeIds.includes(id) && !cur.tree.clusterNodeIds?.includes(id)),
        }), { coalesceCalc: true });
        return;
      }

      const canonicalizeIds = (ids: readonly number[]): number[] => {
        const out: number[] = [];
        const seen = new Set<number>();
        for (const rawId of ids) {
          const cid = resolveCanonicalPassiveNodeId(tree, rawId);
          if (!seen.has(cid)) {
            seen.add(cid);
            out.push(cid);
          }
        }
        return out;
      };

      const nodeId = resolveCanonicalPassiveNodeId(tree, rawNodeId);
      const canonicalShared = canonicalizeIds(cur.tree.allocatedNodeIds);
      const canonicalWs1 = canonicalizeIds(cur.tree.weaponSet1NodeIds);
      const canonicalWs2 = canonicalizeIds(cur.tree.weaponSet2NodeIds);
      const canonicalWs3 = canonicalizeIds(cur.tree.weaponSet3NodeIds ?? []);
      const canonicalCur: Build = {
        ...cur,
        tree: {
          ...cur.tree,
          allocatedNodeIds: canonicalShared,
          weaponSet1NodeIds: canonicalWs1,
          weaponSet2NodeIds: canonicalWs2,
          weaponSet3NodeIds: canonicalWs3,
        },
      };

      const startId = tree.classStartNodeIds[cur.classId] ?? canonicalShared[0] ?? 0;
      const ascStartId = getAscendancyStartNodeId(tree, cur.ascendancyId);
      const secondaryAscStartId =
        cur.game === 'poe1' ? getAscendancyStartNodeId(tree, cur.secondaryAscendancyId) : undefined;
      const rootIds = [startId, ascStartId, secondaryAscStartId].filter(
        (id): id is number => id !== undefined,
      );

      // Auto-seed primary or secondary (Bloodline) ascendancy start node when allocating in that panel
      const clickedNode = tree.nodes[nodeId];
      if (clickedNode?.kind === 'start') return;
      const isCurrentlyAllocated = canonicalShared.includes(nodeId);
      if (cur.game === 'poe2' && clickedNode?.isQuestReward) {
        // Detached rewards are shared even when a weapon set is being painted.
        if (isCurrentlyAllocated) {
          get().unallocatePassiveNode(nodeId);
          return;
        }
        const first = clickedNode.variantEffects?.[0];
        void commitBuild({ ...canonicalCur, tree: {
          ...canonicalCur.tree,
          allocatedNodeIds: [...canonicalShared, nodeId],
          masteryEffects: first ? { ...cur.tree.masteryEffects, [nodeId]: String(first.id) } : cur.tree.masteryEffects,
        } }, { coalesceCalc: true });
        return;
      }
      const effectiveMode = reconcileTreePaintMode(mode, canonicalCur);
      const isWeaponSetPaint =
        cur.game === 'poe2' && effectiveMode !== 'shared' &&
        (!clickedNode?.ascendancyId || clickedNode.isOnlyWeaponSet);
      // Legacy XML can contain shared Weapon Masteries. Leave them in place until refunded.
      if (clickedNode?.isOnlyWeaponSet && !isCurrentlyAllocated && !isWeaponSetPaint) return;
      const clickedIsBloodline = isBloodlineAscendancyId(clickedNode?.ascendancyId);
      const targetAscStartId = clickedIsBloodline ? secondaryAscStartId : ascStartId;
      const baseAlloc =
        !isCurrentlyAllocated &&
        !clickedNode?.isOnlyWeaponSet &&
        clickedNode?.ascendancyId &&
        targetAscStartId &&
        !canonicalShared.includes(targetAscStartId)
          ? [...canonicalShared, targetAscStartId]
          : canonicalShared;

      const sharedSet = new Set(baseAlloc);
      const sharedUnlockSet = resolvePassiveUnlockSet(tree, sharedSet, cur.tree.masteryEffects, cur.ascendancyId);
      const set1Set = new Set(canonicalWs1);
      const set2Set = new Set(canonicalWs2);
      const set3Set = new Set(canonicalWs3);
      const targetSet = effectiveMode === 'set1' ? set1Set : effectiveMode === 'set2' ? set2Set : set3Set;
      const modeUnlockSet = isWeaponSetPaint
        ? resolvePassiveUnlockSet(tree, new Set([...sharedSet, ...targetSet]), cur.tree.masteryEffects, cur.ascendancyId)
        : sharedUnlockSet;
      const isAllocatedInAnyLane =
        canonicalShared.includes(nodeId) ||
        canonicalWs1.includes(nodeId) ||
        canonicalWs2.includes(nodeId) ||
        canonicalWs3.includes(nodeId);
      if (!isAllocatedInAnyLane && isUnallocatablePlaceholderNode(clickedNode)) return;
      if (!areNodeUnlockConstraintsMet(clickedNode, modeUnlockSet, cur.ascendancyId) && !isAllocatedInAnyLane) return;

      if (isWeaponSetPaint) {
        const otherSets = [set1Set, set2Set, set3Set].filter(set => set !== targetSet);
        if (targetSet.has(nodeId)) {
          get().unallocatePassiveNode(nodeId);
          return;
        } else if (!sharedSet.has(nodeId)) {
          // PoE 2 Keystones and Jewel Sockets are always global/shared and cannot be allocated into Weapon Sets.
          if (isWeaponSetDisallowedNode(clickedNode)) return;
          if (clickedNode?.isOnlyWeaponSet && clickedNode.ascendancyId &&
              normalizeAscendancyTreeKey(clickedNode.ascendancyId) !== normalizeAscendancyTreeKey(cur.ascendancyId)) return;
          const combined = new Set([...sharedSet, ...targetSet]);
          const fullAlloc = new Set([...sharedSet, ...set1Set, ...set2Set, ...set3Set]);
          let path: number[];
          if (canAllocateDisconnectedNode(canonicalCur, tree, nodeId, fullAlloc)) {
            path = [nodeId];
          } else {
            const altStarts = resolveActiveAlternateClassStartIds(canonicalCur, tree, { mode: effectiveMode === 'set1' ? 1 : effectiveMode === 'set2' ? 2 : 3 });
            path = findShortestPathToNode(
              tree,
              new Set(resolvePassiveUnlockSet(tree, new Set([...combined, ...altStarts]), cur.tree.masteryEffects, cur.ascendancyId)),
              nodeId,
              { forbidUnallocatedGlobalNodes: true },
            );
            if (path.length === 0 && canAllocateDisconnectedNode(canonicalCur, tree, nodeId, fullAlloc, { graphUnreachable: true })) {
              path = [nodeId];
            }
          }
          if (
            path.length === 0 ||
            path.some(
              (id) =>
                isWeaponSetDisallowedNode(tree.nodes[id]) ||
                !areNodeUnlockConstraintsMet(tree.nodes[id], modeUnlockSet, cur.ascendancyId),
            )
          ) {
            return;
          }
          // Manifold Master grants one free choice per set. Switching replaces
          // only sibling masteries in this set, never the shared ascendancy path.
          if (clickedNode?.isOnlyWeaponSet) {
            for (const parentId of clickedNode.adjacent) {
              for (const siblingId of tree.nodes[parentId]?.adjacent ?? []) {
                if (tree.nodes[siblingId]?.isOnlyWeaponSet) targetSet.delete(siblingId);
              }
            }
          }
          for (const id of path) {
            for (const otherSet of otherSets) otherSet.delete(id);
            targetSet.add(id);
          }
          commitBuild(reconcileBuildAllocationOrder({
            ...canonicalCur,
            tree: {
              ...canonicalCur.tree,
              allocatedNodeIds: baseAlloc,
              weaponSet1NodeIds: [...set1Set],
              weaponSet2NodeIds: [...set2Set],
              weaponSet3NodeIds: [...set3Set],
            },
          }, tree, { appendedPath: path }), { coalesceCalc: true });
          return;
        }
        return;
      }

      // Standard shared allocation / deallocation with multi-root incremental disconnect pruning
      if (sharedSet.has(nodeId)) {
        get().unallocatePassiveNode(nodeId);
      } else {
        const effectiveAllocSet =
          cur.game === 'poe2'
            ? new Set([...sharedSet, ...set1Set, ...set2Set, ...set3Set])
            : sharedSet;
        let path: number[];
        if (canAllocateDisconnectedNode(canonicalCur, tree, nodeId, effectiveAllocSet)) {
          path = [nodeId];
        } else {
          const altStarts = resolveActiveAlternateClassStartIds(canonicalCur, tree, { mode: cur.game === 'poe2' ? 0 : 'all' });
          path = findShortestPathToNode(tree, new Set(resolvePassiveUnlockSet(tree, new Set([...sharedSet, ...altStarts]), cur.tree.masteryEffects, cur.ascendancyId)), nodeId);
          if (path.length === 0 && canAllocateDisconnectedNode(canonicalCur, tree, nodeId, effectiveAllocSet, { graphUnreachable: true })) {
            path = [nodeId];
          }
        }
        if (path.length === 0 || path.some(id => !areNodeUnlockConstraintsMet(tree.nodes[id], sharedUnlockSet, cur.ascendancyId))) return;
        const mergedAllocated = [...new Set([...baseAlloc, ...path])];
        const mergedSet = new Set(mergedAllocated);
        const excludedOptions = findMutuallyExclusiveMultipleChoiceOptionIds(tree, mergedAllocated, path);
        let nextTreeSpec: Build['tree'] = {
          ...canonicalCur.tree,
          allocatedNodeIds: mergedAllocated,
          weaponSet1NodeIds: canonicalWs1.filter((id) => !mergedSet.has(id)),
          weaponSet2NodeIds: canonicalWs2.filter((id) => !mergedSet.has(id)),
          weaponSet3NodeIds: canonicalWs3.filter((id) => !mergedSet.has(id)),
        };
        if (excludedOptions.length > 0) {
          const removalRoots = [...new Set([...rootIds, ...resolveActiveAlternateClassStartIds(canonicalCur, tree)])];
          for (const excludedId of excludedOptions) {
            nextTreeSpec = {
              ...nextTreeSpec,
              ...removePassiveNodeWithWeaponSets(tree, nextTreeSpec, removalRoots, excludedId, 'shared'),
            };
          }
          const candidateBuild: Build = { ...canonicalCur, tree: nextTreeSpec };
          const pruned = pruneInvalidJumpNodes(canonicalCur, candidateBuild, tree, rootIds);
          const remaining = new Set([
            ...pruned.allocatedNodeIds,
            ...pruned.weaponSet1NodeIds,
            ...pruned.weaponSet2NodeIds,
            ...(pruned.weaponSet3NodeIds ?? []),
          ]);
          const attributeOverrides = { ...nextTreeSpec.attributeOverrides };
          for (const id of Object.keys(attributeOverrides)) {
            if (!remaining.has(Number(id))) delete attributeOverrides[Number(id)];
          }
          nextTreeSpec = { ...nextTreeSpec, ...pruned, attributeOverrides };
        }
        commitBuild(reconcileBuildAllocationOrder({
          ...canonicalCur,
          tree: nextTreeSpec,
        }, tree, { appendedPath: path }), { coalesceCalc: true });
      }
    },

    setPassiveNodeOverride: (nodeId, override) => {
      const cur = get().build;
      if (cur.game === 'poe2') {
        if (!Number.isSafeInteger(nodeId) || nodeId <= 0) return;
        if (override && hasOfficialTreeLoaded('poe2', cur.tree.treeVersion)) {
          const tree = getTreeForGame('poe2', cur.tree.treeVersion);
          const node = tree.nodes[nodeId];
          if (!node || node.ascendancyId || node.kind === 'jewel' || node.kind === 'start' || node.kind === 'mastery') {
            return;
          }
        }
        const prevOverride = cur.tree.nodeOverrides?.[nodeId];
        if (!override) {
          if (!prevOverride) return;
          const nextOverrides = { ...cur.tree.nodeOverrides };
          delete nextOverrides[nodeId];
          void commitBuild({
            ...cur,
            tree: {
              ...cur.tree,
              nodeOverrides: Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined,
            },
          });
          return;
        }
        const nextStats = override.stats.map((s) => s.trim()).filter((s) => s.length > 0);
        if (nextStats.length === 0) return;
        const nextName = override.name?.trim() || undefined;
        const nextConqueredBy = override.conqueredBy?.trim() || undefined;
        if (
          prevOverride &&
          prevOverride.name === nextName &&
          prevOverride.conqueredBy === nextConqueredBy &&
          prevOverride.stats.length === nextStats.length &&
          prevOverride.stats.every((s, idx) => s === nextStats[idx])
        ) {
          return;
        }
        const nextOverrides = {
          ...cur.tree.nodeOverrides,
          [nodeId]: {
            ...(nextName ? { name: nextName } : {}),
            ...(nextConqueredBy ? { conqueredBy: nextConqueredBy } : {}),
            stats: nextStats,
          },
        };
        void commitBuild({
          ...cur,
          tree: {
            ...cur.tree,
            nodeOverrides: nextOverrides,
          },
        });
        return;
      }
      const next = withPassiveNodeOverride(cur, nodeId, override);
      if (next !== cur) void commitBuild(next);
    },

    setMasteryEffect: (nodeId, effectText) => {
      const cur = get().build;
      const nextMasteries = { ...cur.tree.masteryEffects };
      if (!effectText) {
        delete nextMasteries[nodeId];
      } else {
        nextMasteries[nodeId] = effectText;
      }
      commitBuild({
        ...cur,
        tree: {
          ...cur.tree,
          masteryEffects: nextMasteries,
        },
      });
    },

    socketJewel: (nodeId, item) => {
      const cur = get().build;
      const tree = getTreeForGame(cur.game, cur.tree.treeVersion);
      commitBuild(socketJewelInBuild(cur, nodeId, item, tree));
    },

    resetPassiveTree: () => {
      const cur = get().build;
      const tree = getTreeForGame(cur.game, cur.tree.treeVersion);
      const startId = tree.classStartNodeIds[cur.classId] ?? Object.values(tree.classStartNodeIds)[0]!;
      commitBuild({
        ...cur,
        tree: {
          ...cur.tree,
          allocatedNodeIds: [startId],
          allocationOrder: undefined,
          ascendancyAllocationOrder: undefined,
          clusterNodeIds: [],
          weaponSet1NodeIds: [],
          weaponSet2NodeIds: [],
          weaponSet3NodeIds: [],
          attributeOverrides: {},
          masteryEffects: {},
          nodeOverrides: undefined,
        },
      });
    },

    setMainSkillGroup: (groupId) => {
      commitBuild({ ...get().build, mainSkillGroupId: groupId });
    },

    addSkillGroup: () => {
      const cur = get().build;
      const defaultGem = getGemsForGame(cur.game)[0]!;
      const newId = `sg_${Date.now()}`;
      commitBuild({
        ...cur,
        skills: [
          ...cur.skills,
          {
            id: newId,
            label: `Skill Group ${cur.skills.length + 1}`,
            enabled: true,
            slot: cur.game === 'poe1' ? 'Gloves' : undefined,
            weaponSets: cur.game === 'poe2' ? [1, 2, 3] : undefined,
            gems: [
              {
                instanceId: `g_${Date.now()}`,
                gemId: defaultGem.id,
                level: 20,
                quality: 0,
                enabled: true,
              },
            ],
          },
        ],
      });
    },

    addGrantedSkillGroup: ({ label, gemId, level, source, slot, sourceItemId, weaponSets }) => {
      const cur = get().build;
      const gem = getGemsForGame(cur.game).find((entry) => entry.id === gemId);
      if (!gem || gem.category === 'support') return;
      const clampedLevel = Math.min(40, Math.max(1, Number.isFinite(level) ? level : 20));
      const fromItemSource = /^Item:/i.test(source);
      const resolvedSourceItemId =
        sourceItemId ?? (slot && fromItemSource ? cur.equipped[slot] : undefined);
      const clampedQuality = fromItemSource && resolvedSourceItemId
        ? Math.max(0, Math.round(cur.items[resolvedSourceItemId]?.quality || 0)) : 0;
      const existing = cur.skills.find(
        (group) =>
          group.source === source &&
          (resolvedSourceItemId
            ? (group.sourceItemId ?? (group.slot ? cur.equipped[group.slot] : undefined)) === resolvedSourceItemId
            : !group.sourceItemId) &&
          group.gems.some((entry) => entry.gemId === gemId),
      );
      if (existing) {
        const primary = existing.gems.find((entry) => entry.gemId === gemId);
        const qualityChanged = primary?.fromItem && primary.quality !== clampedQuality;
        if (qualityChanged || (primary && primary.level !== clampedLevel) || (!existing.sourceItemId && resolvedSourceItemId)) {
          commitBuild({
            ...cur,
            skills: cur.skills.map((group) =>
              group.id === existing.id
                ? {
                    ...group,
                    ...(resolvedSourceItemId ? { sourceItemId: resolvedSourceItemId } : {}),
                    gems: primary
                      ? group.gems.map((entry) =>
                          entry.instanceId === primary.instanceId
                            ? { ...entry, level: clampedLevel, ...(qualityChanged ? { quality: clampedQuality } : {}) }
                            : entry,
                        )
                      : group.gems,
                  }
                : group,
            ),
          });
        }
        return;
      }
      const now = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const newId = `sg_grant_${now}`;
      commitBuild({
        ...cur,
        mainSkillGroupId: cur.mainSkillGroupId || newId,
        skills: [
          ...cur.skills,
          {
            id: newId,
            label,
            enabled: true,
            source,
            ...(slot ? { slot } : {}),
            ...(resolvedSourceItemId ? { sourceItemId: resolvedSourceItemId } : {}),
            weaponSets: cur.game === 'poe2'
              ? weaponSets ?? (getWeaponSetForSlot(slot) ? [getWeaponSetForSlot(slot)!] : [1, 2, 3])
              : undefined,
            gems: [
              {
                instanceId: `g_grant_${now}`,
                gemId,
                level: clampedLevel,
                quality: clampedQuality,
                enabled: true,
                fromItem: true,
              },
            ],
          },
        ],
      });
    },

    removeSkillGroup: (groupId) => {
      const cur = get().build;
      const remaining = cur.skills.filter((g) => g.id !== groupId);
      const nextMain = cur.mainSkillGroupId === groupId ? (remaining[0]?.id ?? '') : cur.mainSkillGroupId;
      commitBuild({ ...cur, skills: remaining, mainSkillGroupId: nextMain });
    },

    toggleSkillGroup: (groupId) => {
      const cur = get().build;
      commitBuild({
        ...cur,
        skills: cur.skills.map((g) => (g.id === groupId ? { ...g, enabled: !g.enabled } : g)),
      });
    },

    updateSkillGroup: (groupId, patch) => {
      const cur = get().build;
      commitBuild({
        ...cur,
        skills: cur.skills.map((g) => (g.id === groupId ? { ...g, ...patch } : g)),
      });
    },

    addGemToGroup: (groupId, gemId) => {
      const cur = get().build;
      const def = getGemsForGame(cur.game).find((x) => x.id === gemId);
      const isSupport = def?.category === 'support';
      const isAwakened = Boolean(
        isSupport &&
          cur.game === 'poe1' &&
          (def?.tags.some((t) => t.toLowerCase() === 'awakened') || /^Awakened\s+/i.test(def?.name.en ?? '')),
      );
      const defaultLevel = isSupport ? (cur.game === 'poe2' ? 1 : isAwakened ? 5 : 20) : 20;
      commitBuild({
        ...cur,
        skills: cur.skills.map((g) =>
          g.id === groupId
            ? {
                ...g,
                gems: [
                  ...g.gems,
                  {
                    instanceId: `g_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                    gemId,
                    level: defaultLevel,
                    quality: 0,
                    enabled: true,
                  },
                ],
              }
            : g,
        ),
      });
    },

    removeGemFromGroup: (groupId, instanceId) => {
      const cur = get().build;
      commitBuild({
        ...cur,
        skills: cur.skills.map((g) =>
          g.id === groupId ? { ...g, gems: g.gems.filter((gem) => gem.instanceId !== instanceId) } : g,
        ),
      });
    },

    updateGem: (groupId, instanceId, patch) => {
      const cur = get().build;
      commitBuild({
        ...cur,
        skills: cur.skills.map((g) =>
          g.id === groupId
            ? {
                ...g,
                gems: g.gems.map((gem) => (gem.instanceId === instanceId ? { ...gem, ...patch } : gem)),
              }
            : g,
        ),
      });
    },

    switchSkillSet: (index) => {
      const rawCur = get().build;
      const wasAfterItemSwitch = rawCur === pendingItemSwitchBuildRef;
      const isTransient = wasAfterItemSwitch || rawCur === pendingSkillSwitchBuildRef;
      const cur = pinLegacyEquippedSkillGroupItemIds(rawCur, {
        allowTiedActivePin: !isTransient,
      });
      const sets: SkillSetSpec[] =
        cur.skillSets && cur.skillSets.length > 0
          ? [...cur.skillSets]
          : [{ id: '1', title: 'Default', skills: cur.skills, mainSkillGroupId: cur.mainSkillGroupId }];
      if (index < 0 || index >= sets.length) return;
      const curIdx = Math.max(0, Math.min(sets.length - 1, cur.activeSkillSetIndex ?? 0));
      if (curIdx !== index) {
        sets[curIdx] = {
          ...sets[curIdx]!,
          skills: cur.skills,
          mainSkillGroupId: cur.mainSkillGroupId,
        };
      }
      const target = sets[index]!;
      const clonedSkills = target.skills.map((g) => ({
        ...g,
        gems: g.gems.map((gem) => ({ ...gem })),
      }));
      commitBuild({
        ...cur,
        skills: clonedSkills,
        mainSkillGroupId: target.mainSkillGroupId || clonedSkills[0]?.id || '',
        skillSets: sets,
        activeSkillSetIndex: index,
      });
      if (curIdx !== index) {
        pendingItemSwitchBuildRef = null;
        pendingSkillSwitchBuildRef = wasAfterItemSwitch ? null : get().build;
      }
    },

    addSkillSet: (title, cloneCurrent = true) => {
      const cur = get().build;
      const sets: SkillSetSpec[] =
        cur.skillSets && cur.skillSets.length > 0
          ? [...cur.skillSets]
          : [{ id: '1', title: 'Default', skills: cur.skills, mainSkillGroupId: cur.mainSkillGroupId }];
      const curIdx = Math.max(0, Math.min(sets.length - 1, cur.activeSkillSetIndex ?? 0));
      sets[curIdx] = {
        ...sets[curIdx]!,
        skills: cur.skills,
        mainSkillGroupId: cur.mainSkillGroupId,
      };
      const defaultGem = getGemsForGame(cur.game)[0]!;
      const stamp = Date.now();
      const newSkills = cloneCurrent
        ? cur.skills.map((g, gi) => ({
            ...g,
            id: `sg_${stamp}_${gi}`,
            gems: g.gems.map((gem, j) => ({ ...gem, instanceId: `g_${stamp}_${gi}_${j}` })),
          }))
        : [
            {
              id: `sg_${stamp}_0`,
              label: 'Main Skill',
              enabled: true,
              slot: cur.game === 'poe1' ? ('Body Armour' as EquipmentSlotId) : undefined,
              weaponSets: cur.game === 'poe2' ? ([1, 2, 3] as WeaponSetId[]) : undefined,
              gems: [{ instanceId: `g_${stamp}_0_0`, gemId: defaultGem.id, level: 20, quality: 0, enabled: true }],
            },
          ];
      const curMainIdx = Math.max(0, cur.skills.findIndex((g) => g.id === cur.mainSkillGroupId));
      const newMainId = newSkills[curMainIdx]?.id ?? newSkills[0]?.id ?? '';
      const newSet: SkillSetSpec = {
        id: String(stamp),
        title,
        skills: newSkills,
        mainSkillGroupId: newMainId,
      };
      const nextSets = [...sets, newSet];
      commitBuild({
        ...cur,
        skills: newSkills,
        mainSkillGroupId: newMainId,
        skillSets: nextSets,
        activeSkillSetIndex: nextSets.length - 1,
      });
    },

    deleteSkillSet: (index) => {
      const cur = get().build;
      const sets = cur.skillSets && cur.skillSets.length > 0 ? [...cur.skillSets] : [];
      if (sets.length <= 1 || index < 0 || index >= sets.length) return;
      sets.splice(index, 1);
      const nextIdx = Math.max(0, Math.min(sets.length - 1, index > 0 ? index - 1 : 0));
      const nextActive = sets[nextIdx]!;
      commitBuild({
        ...cur,
        skills: nextActive.skills,
        mainSkillGroupId: nextActive.mainSkillGroupId || nextActive.skills[0]?.id || '',
        skillSets: sets,
        activeSkillSetIndex: nextIdx,
      });
    },

    addItem: (item, autoEquipSlot) => {
      commitBuild(addItemToBuild(get().build, item, autoEquipSlot));
    },

    updateItem: (item) => {
      const cur = get().build;
      commitBuild({ ...cur, items: { ...cur.items, [item.id]: item } });
    },

    equipItem: (slot, itemId) => {
      const cur = get().build;
      const targetSlot = slot as EquipmentSlotId;
      const nextEquipped = reconcilePoe2MainHandOffHand(cur, targetSlot, {
        ...cur.equipped,
        [targetSlot]: itemId,
      });
      commitBuild({ ...cur, equipped: nextEquipped });
    },

    unequipSlot: (slot) => {
      const cur = get().build;
      const nextEquipped = { ...cur.equipped };
      delete nextEquipped[slot as EquipmentSlotId];
      const nextFlasks = { ...(cur.activeFlaskSlots ?? {}) };
      delete nextFlasks[slot as EquipmentSlotId];
      commitBuild({ ...cur, equipped: nextEquipped, activeFlaskSlots: nextFlasks });
    },

    toggleFlaskActive: (slot) => {
      const cur = get().build;
      const currentActive = Boolean(cur.activeFlaskSlots?.[slot]);
      commitBuild({
        ...cur,
        activeFlaskSlots: {
          ...(cur.activeFlaskSlots ?? {}),
          [slot]: !currentActive,
        },
      });
    },

    switchTreeSpec: (index) => {
      const cur = get().build;
      const specs = cur.treeSpecs && cur.treeSpecs.length > 0 ? cur.treeSpecs : [cur.tree];
      if (!Number.isInteger(index) || index < 0 || index >= specs.length) return;
      activateTreeSpec(cur, specs, index);
    },

    addTreeSpec: (title, cloneCurrent = true) => {
      const cur = get().build;
      const specs = cur.treeSpecs && cur.treeSpecs.length > 0 ? [...cur.treeSpecs] : [cur.tree];
      const curIdx = Math.max(0, Math.min(specs.length - 1, cur.activeTreeSpecIndex ?? 0));
      specs[curIdx] = cur.tree;
      const tree = getTreeForGame(cur.game, cur.tree.treeVersion);
      const startId = tree.classStartNodeIds[cur.classId];
      const newSpec = cloneCurrent
        ? {
            ...structuredClone(cur.tree),
            title: title.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 40) || cur.tree.title,
          }
        : {
            title: title.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 40) || cur.tree.title,
            treeVersion: tree.version,
            allocatedNodeIds: [
              ...new Set(
                [
                  startId,
                  getAscendancyStartNodeId(tree, cur.ascendancyId),
                  cur.game === 'poe1'
                    ? getAscendancyStartNodeId(tree, cur.secondaryAscendancyId)
                    : undefined,
                ].filter((id): id is number => id !== undefined),
              ),
            ],
            ...(cur.game === 'poe1' && cur.secondaryAscendancyId
              ? { secondaryAscendancyId: cur.secondaryAscendancyId }
              : {}),
            weaponSet1NodeIds: [],
            weaponSet2NodeIds: [],
            weaponSet3NodeIds: [],
            masteryEffects: {},
          };
      const nextSpecs = [...specs, newSpec];
      commitBuild({
        ...cur,
        tree: newSpec,
        treeSpecs: nextSpecs,
        activeTreeSpecIndex: nextSpecs.length - 1,
      });
    },

    renameTreeSpec: (index, title) => {
      const cur = get().build;
      const specs = [...(cur.treeSpecs?.length ? cur.treeSpecs : [cur.tree])];
      if (!Number.isInteger(index) || !specs[index]) return;
      const clean = title.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 40);
      if (!clean) return;
      specs[index] = { ...specs[index]!, title: clean };
      commitBuild({ ...cur, treeSpecs: specs, tree: index === (cur.activeTreeSpecIndex ?? 0) ? specs[index]! : cur.tree });
    },
    reorderTreeSpecs: (fromIndex, toIndex) => {
      const cur = get().build;
      const specs = [...(cur.treeSpecs?.length ? cur.treeSpecs : [cur.tree])];
      if (!Number.isInteger(fromIndex) || !Number.isInteger(toIndex) || !specs[fromIndex] || !specs[toIndex]) return;
      const active = specs[cur.activeTreeSpecIndex ?? 0]!;
      const [moved] = specs.splice(fromIndex, 1);
      specs.splice(toIndex, 0, moved!);
      commitBuild({ ...cur, treeSpecs: specs, activeTreeSpecIndex: specs.indexOf(active) });
    },
    deleteTreeSpec: (index) => {
      const cur = get().build;
      const specs = cur.treeSpecs && cur.treeSpecs.length > 0 ? [...cur.treeSpecs] : [cur.tree];
      if (specs.length <= 1 || !Number.isInteger(index) || index < 0 || index >= specs.length) return;
      const active = cur.activeTreeSpecIndex ?? 0;
      specs.splice(index, 1);
      const nextIdx = index < active ? active - 1 : index === active ? Math.min(active, specs.length - 1) : active;
      if (index === active) activateTreeSpec(cur, specs, nextIdx);
      else void commitBuild({ ...cur, treeSpecs: specs, activeTreeSpecIndex: nextIdx });
    },

    switchItemSet: (index) => {
      const rawCur = get().build;
      const wasAfterSkillSwitch = rawCur === pendingSkillSwitchBuildRef;
      const isTransient = wasAfterSkillSwitch || rawCur === pendingItemSwitchBuildRef;
      const cur = pinLegacyEquippedSkillGroupItemIds(
        migrateLegacyWeaponSet3Build(rawCur).build,
        { allowTiedActivePin: !isTransient },
      );
      const sets =
        cur.itemSets && cur.itemSets.length > 0
          ? [...cur.itemSets]
          : [{ id: '1', title: 'Default', equipped: cur.equipped, activeFlaskSlots: cur.activeFlaskSlots }];
      if (index < 0 || index >= sets.length) return;
      const curIdx = Math.max(0, Math.min(sets.length - 1, cur.activeItemSetIndex ?? 0));
      if (curIdx !== index) {
        const outgoing = sets[curIdx]!;
        const outgoingWeaponSet =
          cur.game === 'poe2'
            ? (outgoing.rawWeaponSet ?? 0) > 3 && cur.activeWeaponSet === 1
              ? (outgoing.weaponSet ?? 1)
              : cur.activeWeaponSet
            : outgoing.weaponSet;
        const { rawWeaponSet: outgoingRaw, ...outgoingRest } = outgoing;
        const keepRaw = (outgoingRaw ?? 0) > 3 && cur.activeWeaponSet === 1;
        sets[curIdx] = {
          ...outgoingRest,
          equipped: { ...cur.equipped },
          activeFlaskSlots: { ...(cur.activeFlaskSlots ?? {}) },
          ...(outgoingWeaponSet !== undefined ? { weaponSet: outgoingWeaponSet } : {}),
          ...(keepRaw ? { rawWeaponSet: outgoingRaw } : {}),
        };
      }
      const target = sets[index]!;
      commitBuild({
        ...cur,
        equipped: { ...target.equipped },
        activeFlaskSlots: target.activeFlaskSlots ? { ...target.activeFlaskSlots } : {},
        ...(cur.game === 'poe2' && target.weaponSet !== undefined ? { activeWeaponSet: target.weaponSet } : {}),
        itemSets: sets,
        activeItemSetIndex: index,
      });
      if (curIdx !== index) {
        pendingSkillSwitchBuildRef = null;
        pendingItemSwitchBuildRef = wasAfterSkillSwitch ? null : get().build;
      }
    },

    addItemSet: (title, cloneCurrent = true) => {
      const cur = migrateLegacyWeaponSet3Build(get().build).build;
      const sets =
        cur.itemSets && cur.itemSets.length > 0
          ? [...cur.itemSets]
          : [{ id: '1', title: 'Default', equipped: { ...cur.equipped }, activeFlaskSlots: { ...(cur.activeFlaskSlots ?? {}) } }];
      const curIdx = Math.max(0, Math.min(sets.length - 1, cur.activeItemSetIndex ?? 0));
      const prevActive = sets[curIdx]!;
      const { rawWeaponSet: previousRaw, ...previousRest } = prevActive;
      const preserveRaw = (previousRaw ?? 0) > 3 && cur.activeWeaponSet === 1;
      sets[curIdx] = {
        ...previousRest,
        ...(preserveRaw ? { rawWeaponSet: previousRaw } : {}),
        equipped: { ...cur.equipped },
        activeFlaskSlots: { ...(cur.activeFlaskSlots ?? {}) },
        ...(cur.game === 'poe2'
          ? { weaponSet: preserveRaw ? (prevActive.weaponSet ?? 1) : cur.activeWeaponSet }
          : {}),
      };
      const newSet = {
        id: String(Date.now()),
        title,
        equipped: cloneCurrent ? { ...cur.equipped } : {},
        activeFlaskSlots: cloneCurrent ? { ...(cur.activeFlaskSlots ?? {}) } : {},
        ...(cur.game === 'poe2'
          ? {
              weaponSet: cloneCurrent ? cur.activeWeaponSet : (1 as const),
              ...(cloneCurrent && preserveRaw ? { rawWeaponSet: previousRaw } : {}),
            }
          : {}),
      };
      const nextSets = [...sets, newSet];
      commitBuild({
        ...cur,
        equipped: { ...newSet.equipped },
        activeFlaskSlots: { ...newSet.activeFlaskSlots },
        ...(cur.game === 'poe2' && newSet.weaponSet !== undefined ? { activeWeaponSet: newSet.weaponSet } : {}),
        itemSets: nextSets,
        activeItemSetIndex: nextSets.length - 1,
      });
    },

    deleteItemSet: (index) => {
      const cur = get().build;
      const sets = cur.itemSets && cur.itemSets.length > 0 ? [...cur.itemSets] : [];
      if (sets.length <= 1 || index < 0 || index >= sets.length) return;
      sets.splice(index, 1);
      const nextIdx = Math.max(0, Math.min(sets.length - 1, index > 0 ? index - 1 : 0));
      const nextActive = sets[nextIdx]!;
      commitBuild({
        ...cur,
        equipped: { ...nextActive.equipped },
        activeFlaskSlots: nextActive.activeFlaskSlots ? { ...nextActive.activeFlaskSlots } : {},
        ...(cur.game === 'poe2' && nextActive.weaponSet !== undefined ? { activeWeaponSet: nextActive.weaponSet } : {}),
        itemSets: sets,
        activeItemSetIndex: nextIdx,
      });
    },

    updateConfig: (patch) => {
      const cur = get().build;
      const syncedPatch = syncChargeOverridesInConfigPatch(cur.config, patch);
      commitBuild({ ...cur, config: { ...cur.config, ...syncedPatch } });
    },
  };
});

/**
 * Checks IndexedDB for a durable recovery snapshot on cold startup when neither localStorage nor
 * sessionStorage contained a draft, or when startup hydrated from a fallback/stale tier that may
 * be older than IndexedDB. Auto-restores seamlessly during preserve-reload fallback mode, or
 * surfaces a non-destructive 1-click recovery banner otherwise.
 */
export function checkRecoverableIdbDraft(): Promise<void> {
  if (idbRecoveryCheckPromise) return idbRecoveryCheckPromise;
  idbRecoveryCheckPromise = (async () => {
    const shouldCheck = initial.hydratedFromDefault || initial.storageWasFallbackOrStale;
    if (
      !shouldCheck ||
      initial.explicitReset ||
      recoverableDraftDismissed ||
      userHasInteractedWithBuild ||
      hasPendingUrlBuildImport()
    ) {
      return;
    }
    const rec = await readLatestDurableRecoverySnapshot();
    if (
      !rec ||
      rec.durable !== true ||
      recoverableDraftDismissed ||
      userHasInteractedWithBuild ||
      hasPendingUrlBuildImport()
    ) {
      return;
    }
    const recReconciledBuild = reconcileBuildBossPresetConfig(rec.build);
    const normalizedRec =
      recReconciledBuild !== rec.build ? { ...rec, build: recReconciledBuild } : rec;
    const latestState = useWebPobStore.getState();
    if (!initial.hydratedFromDefault) {
      const currentFp = computeBuildFingerprint(latestState.build);
      if (rec.fingerprint === currentFp || computeBuildFingerprint(recReconciledBuild) === currentFp) {
        return;
      }
      if (initial.persistedSavedAt !== null && rec.savedAt <= initial.persistedSavedAt) {
        return;
      }
    }
    if (initial.preserveReloadActive) {
      const seqBefore = latestState.getBuildMutationSeq();
      const epochBefore = latestState.buildSessionEpoch;
      const replaced = await latestState.replaceBuild(normalizedRec.build, {
        skipBeforeReplaceBackup: true,
        fromColdStartRecovery: true,
        expectedMutationSeq: seqBefore,
        expectedSessionEpoch: epochBefore,
      });
      if (!replaced) return;
      const after = useWebPobStore.getState();
      if (computeBuildFingerprint(after.build) === rec.fingerprint || computeBuildFingerprint(after.build) === computeBuildFingerprint(recReconciledBuild)) {
        recordDurableSnapshotFingerprint(normalizedRec, after.build);
        useWebPobStore.setState({
          autosaveStatus: after.autosaveStatus === 'saved' ? 'saved' : 'fallback-idb',
          autosaveIdbConfirmed: true,
          lastAutosavedAt: rec.savedAt,
        });
      } else {
        recordDurableSnapshotFingerprint(normalizedRec);
      }
    } else {
      useWebPobStore.setState({ recoverableDraft: normalizedRec });
    }
  })().catch(() => {
    // ignore IDB startup recovery errors
  });
  return idbRecoveryCheckPromise;
}

/**
 * Preserves a reset-surviving durable recovery snapshot (reset-safe localStorage rescue
 * and/or durable IndexedDB `before-replace` checkpoint) BEFORE an explicit build reset
 * deletes `webpob_state_v1` and marks `webpob_explicit_reset_v1`.
 *
 * Unlike `syncFlushBuildForReload`, `webpob_state_v1` and `webpob_tab_draft_v1` are
 * NEVER treated as sufficient here because the explicit reset deletes both.
 */
export async function preserveBuildForExplicitReset(
  build: Build,
  locale: Locale,
): Promise<boolean> {
  if (!isValidBuild(build)) return true;
  if (isCurrentBuildUntouchedStarter(build)) return true;
  const fp = computeBuildFingerprint(build);
  const lsRescueOk = writeBeforeReplaceRescue(build, locale);
  let idbDurable = false;
  try {
    const idbRec = await saveDraftSnapshot(build, 'before-replace', { locale });
    if (idbRec && idbRec.durable === true && idbRec.fingerprint === fp) {
      recordDurableSnapshotFingerprint(idbRec);
      idbDurable = true;
    }
  } catch {
    idbDurable = false;
  }
  return lsRescueOk || idbDurable;
}

/**
 * Synchronously persists the active build to browser storage and awaits durable IndexedDB
 * confirmation before user-initiated reloads. Re-flushes up to 3 passes if edits occur mid-commit,
 * and strictly verifies that any confirmed IDB record matches the exact build fingerprint.
 */
export async function syncFlushBuildForReload(): Promise<boolean> {
  for (let pass = 0; pass < 3; pass++) {
    clearAutosaveDebounce();
    syncClearDeleteRevision();
    const startState = useWebPobStore.getState();
    const { build, locale, buildSessionEpoch } = startState;
    const startMutationSeq = startState.getBuildMutationSeq();
    const res = persistToBrowserStorage(build, locale);
    if (res.lsOk) {
      useWebPobStore.setState({
        autosaveStatus: 'saved',
        lastAutosavedAt: res.savedAt,
        autosaveError: null,
        autosaveTabSessionOk: res.tabOk,
      });
    } else if (res.tabOk) {
      useWebPobStore.setState({
        autosaveStatus: 'fallback-idb',
        lastAutosavedAt: res.savedAt,
        autosaveError: res.error,
        autosaveTabSessionOk: true,
        autosaveIdbConfirmed: false,
      });
    } else {
      useWebPobStore.setState({
        autosaveStatus: 'error',
        autosaveError: res.error,
        autosaveTabSessionOk: false,
        autosaveIdbConfirmed: false,
      });
    }
    const fp = computeBuildFingerprint(build);
    let idbDurable = false;
    let idbSavedAt: number | null = null;
    if (fp !== lastDurableLatestFingerprint || (!res.lsOk && !res.tabOk)) {
      const rec = await saveDraftSnapshot(build, 'before-reload', { locale });
      if (rec && rec.durable === true && rec.fingerprint === fp) {
        recordDurableSnapshotFingerprint(rec);
        idbDurable = true;
        idbSavedAt = rec.savedAt;
      }
    } else {
      idbDurable = true;
    }
    // Re-verify live state after async IDB commit: if ANY mutation occurred (including
    // metadata/spec renames) while awaiting persistence, loop to flush the newer build.
    const latest = useWebPobStore.getState();
    const unchanged =
      latest.build === build &&
      latest.getBuildMutationSeq() === startMutationSeq &&
      latest.buildSessionEpoch === buildSessionEpoch &&
      computeBuildFingerprint(latest.build) === fp &&
      latest.locale === locale;
    if (unchanged) {
      if (idbDurable) {
        if (!res.lsOk) {
          useWebPobStore.setState({
            autosaveStatus: 'fallback-idb',
            autosaveIdbConfirmed: true,
            ...(idbSavedAt !== null ? { lastAutosavedAt: idbSavedAt } : {}),
          });
        } else {
          useWebPobStore.setState({ autosaveIdbConfirmed: true });
        }
      } else if (!res.lsOk && !res.tabOk) {
        useWebPobStore.setState({
          autosaveStatus: 'error',
          autosaveIdbConfirmed: false,
        });
      }
      return res.lsOk || res.tabOk || idbDurable;
    }
  }
  return false;
}

let draftAutosaveLifecycleRefs = 0;
let draftAutosaveLifecycleTeardown: (() => void) | null = null;

/**
 * Installs idempotent draft auto-save lifecycle listeners (stale-asset flush hook,
 * 2-minute periodic snapshot timer, live snapshot-revision subscription, IDB cold-startup
 * recovery check, and visibilitychange/pagehide/beforeunload flush-only hooks).
 * Never calls `preventDefault()` on `beforeunload` so reloads and E2E remain unblocked.
 */
export function installDraftAutosaveLifecycle(): () => void {
  draftAutosaveLifecycleRefs += 1;

  if (!draftAutosaveLifecycleTeardown) {
    void useWebPobStore.getState().refreshSavedBuildCount();
    void useWebPobStore.getState().refreshAutosaveSnapshotCount();
    void checkRecoverableIdbDraft();

    const passiveLifecycleFlush = (opts?: { syncOnly?: boolean }) => {
      const { build, locale, autosaveStatus, recoverableDraft } = useWebPobStore.getState();
      const isUntouchedStarter =
        !userHasInteractedWithBuild && isCurrentBuildUntouchedStarter(build);
      const hasPendingRecoveryProtection =
        recoverableDraft !== null ||
        (!userHasInteractedWithBuild && initial.storageWasFallbackOrStale);
      // Never resurrect an explicitly cleared localStorage key during page unload when
      // the latest in-memory build was already persisted synchronously on commit, never
      // passively persist an untouched default starter build, and never let a stale
      // fallback build overwrite a newer recoverable IndexedDB draft before user action.
      const skipBrowserPersist =
        hasPendingRecoveryProtection || (initial.hydratedFromDefault && isUntouchedStarter);
      const browserNeedsPersist =
        !skipBrowserPersist &&
        (build !== lastPersistedStateRef?.build ||
          locale !== lastPersistedStateRef?.locale ||
          !lastPersistedStateRef?.lsOk);
      if (browserNeedsPersist) {
        const res = persistToBrowserStorage(build, locale);
        if (res.lsOk) {
          useWebPobStore.setState({
            autosaveStatus: 'saved',
            lastAutosavedAt: res.savedAt,
            autosaveError: null,
            autosaveTabSessionOk: res.tabOk,
          });
        } else if (res.tabOk) {
          useWebPobStore.setState({
            autosaveStatus: 'fallback-idb',
            lastAutosavedAt: res.savedAt,
            autosaveError: res.error,
            autosaveTabSessionOk: true,
            autosaveIdbConfirmed: false,
          });
        } else {
          useWebPobStore.setState({
            autosaveStatus: 'error',
            autosaveError: res.error,
            autosaveTabSessionOk: false,
            autosaveIdbConfirmed: false,
          });
        }
      }
      if (opts?.syncOnly) return;
      clearAutosaveDebounce();
      syncClearDeleteRevision();
      // Fast-path O(1) exit on hide/pagehide when no user edits occurred since cold load
      // and primary browser storage is healthy (or build is an untouched starter), or when
      // this exact immutable Build ref was already durably committed or queued during this
      // unload sequence (avoids running heavy canonical hashing & structuredClone redundantly).
      const liveStatus = browserNeedsPersist ? useWebPobStore.getState().autosaveStatus : autosaveStatus;
      if (
        hasPendingRecoveryProtection ||
        isUntouchedStarter ||
        (!userHasInteractedWithBuild && (liveStatus === 'saved' || liveStatus === 'idle')) ||
        build === lastDurableLatestBuildRef ||
        build === lastPassiveIdbTriggeredBuildRef
      ) {
        return;
      }
      lastPassiveIdbTriggeredBuildRef = build;
      const fp = computeBuildFingerprint(build);
      if (fp !== lastDurableLatestFingerprint) {
        void saveDraftSnapshot(build, 'before-reload', { locale })
          .then((rec) => {
            if (rec && rec.durable === true && rec.fingerprint === fp) {
              recordDurableSnapshotFingerprint(rec, build);
            } else if (lastPassiveIdbTriggeredBuildRef === build) {
              lastPassiveIdbTriggeredBuildRef = null;
            }
          })
          .catch(() => {
            if (lastPassiveIdbTriggeredBuildRef === build) {
              lastPassiveIdbTriggeredBuildRef = null;
            }
          });
      }
    };

    const unregisterFlushHook = registerDraftFlushHook(syncFlushBuildForReload);

    const unsubSnapshotsChanged = subscribeDraftSnapshotsChanged(() => {
      syncClearDeleteRevision();
      useWebPobStore.setState({ autosaveSnapshotRevision: getDraftSnapshotRevision() });
      void useWebPobStore.getState().refreshAutosaveSnapshotCount();
    });

    const periodicTimer =
      typeof setInterval === 'function'
        ? setInterval(() => {
            syncClearDeleteRevision();
            const { build, locale, past, recoverableDraft } = useWebPobStore.getState();
            if (
              recoverableDraft !== null ||
              (!userHasInteractedWithBuild && initial.storageWasFallbackOrStale)
            ) {
              return;
            }
            if (past.length === 0 && isCurrentBuildUntouchedStarter(build)) return;
            const fp = computeBuildFingerprint(build);
            if (fp === lastDurableHistoryFingerprint) return;
            void saveDraftSnapshot(build, 'periodic', { locale }).then((rec) => {
              if (rec && rec.durable === true && rec.fingerprint === fp) {
                recordDurableSnapshotFingerprint(rec);
                const cur = useWebPobStore.getState();
                if (cur.build === build || computeBuildFingerprint(cur.build) === fp) {
                  useWebPobStore.setState({ autosaveIdbConfirmed: true });
                }
              }
              void useWebPobStore.getState().refreshAutosaveSnapshotCount();
            });
          }, PERIODIC_SNAPSHOT_INTERVAL_MS)
        : null;

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        passiveLifecycleFlush();
      }
    };
    const onPageHide = () => {
      passiveLifecycleFlush();
    };
    const onBeforeUnload = () => {
      // Flush-only: intentionally do NOT call event.preventDefault() or set returnValue,
      // and keep beforeunload O(1) sync-only so navigation/reload is never delayed;
      // visibilitychange(hidden) + pagehide immediately handle async IDB snapshotting.
      passiveLifecycleFlush({ syncOnly: true });
    };

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', onPageHide);
      window.addEventListener('beforeunload', onBeforeUnload);
    }

    draftAutosaveLifecycleTeardown = () => {
      clearAutosaveDebounce();
      unregisterFlushHook();
      unsubSnapshotsChanged();
      if (periodicTimer !== null) clearInterval(periodicTimer);
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('pagehide', onPageHide);
        window.removeEventListener('beforeunload', onBeforeUnload);
      }
    };
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    draftAutosaveLifecycleRefs = Math.max(0, draftAutosaveLifecycleRefs - 1);
    if (draftAutosaveLifecycleRefs === 0 && draftAutosaveLifecycleTeardown) {
      draftAutosaveLifecycleTeardown();
      draftAutosaveLifecycleTeardown = null;
    }
  };
}
