import { loadOfficialBaseItems, loadOfficialCraftMeta, loadOfficialItemMods } from '@webpob/data';
import type { PreparedCraftPlan } from '../utils/poe2/craftingGuide';
import type { EquipmentSlotId } from '@webpob/core';
import {
  buildCraftDataContext, DEFAULT_CRAFT_PRICES, type CraftPriceTable, type CraftRouteGoal,
  type CraftingItemState, type RouteStrategyId,
} from '@webpob/craft';

export const CRAFT_PRICE_STORAGE_KEY = 'webpob.craftPrices.v1';
export const CRAFT_DRAFT_STORAGE_KEY = 'webpob.craftDraft.v1';
export const CRAFT_PLAN_JSON_FORMAT = 'webpob-craft-plan-v1';
export const CRAFT_PLANS_JSON_FORMAT = 'webpob-craft-plans-v1';
export const CRAFT_PRICES_JSON_FORMAT = 'webpob-craft-prices-v1';
export const CRAFT_DRAFT_MAX_HISTORY = 15;
export const CRAFT_DRAFT_MAX_LOGS = 25;
export const CRAFT_IDB_OPEN_TIMEOUT_MS = 3_000;
export const CRAFT_IDB_TX_TIMEOUT_MS = 5_000;

export interface CraftLogEntry {
  id: number;
  en: string;
  zh: string;
  zhTw: string;
}

export interface SavedCraftRouteSummary {
  strategyId: RouteStrategyId;
  titleEn: string;
  titleZh: string;
  titleZhTw: string;
  expectedCostEx: number;
  divineToExalt: number;
}

export interface PersistedGuidedSessionRef {
  goal: CraftRouteGoal;
  strategyId: RouteStrategyId;
  routeSummary?: SavedCraftRouteSummary;
}

export interface CraftWorkbenchHistoryMeta {
  consumption: Record<string, number>;
  targetSlot: EquipmentSlotId;
  activeOmenIds: string[];
}

export interface CraftWorkbenchDraftSnapshot {
  version: 1;
  updatedAt: number;
  targetSlot: EquipmentSlotId;
  selectedBaseName: string;
  itemLevelInput: number;
  craftState: CraftingItemState;
  activeOmenIds: string[];
  consumption: Record<string, number>;
  craftLogs: CraftLogEntry[];
  historyPast: CraftingItemState[];
  historyMetaPast?: CraftWorkbenchHistoryMeta[];
  guidedSession?: PersistedGuidedSessionRef | null;
}

export function craftCodeFromLocation({ hash, search }: Pick<Location, 'hash' | 'search'>): string | null {
  return new URLSearchParams(hash.slice(1)).get('craft') ?? new URLSearchParams(search).get('craft');
}

export async function resolveValidatedCraftShareLocation(
  loc: Pick<Location, 'pathname' | 'search' | 'hash'>,
): Promise<
  | { status: 'none' }
  | ({ status: 'valid'; code: string } & PreparedCraftPlan)
  | { status: 'invalid'; code: string; cleanedUrl: string | null }
> {
  const code = craftCodeFromLocation(loc);
  if (code === null) return { status: 'none' };
  const plan = await decodeCraftPlanShareCode(code);
  if (plan) {
    try {
      const [{ prepareCraftPlan }, bases] = await Promise.all([
        import('../utils/poe2/craftingGuide'),
        loadOfficialBaseItems('poe2'), loadOfficialItemMods('poe2'), loadOfficialCraftMeta('poe2'),
      ]);
      const ctx = bases && buildCraftDataContext();
      const prepared = ctx && prepareCraftPlan(plan, ctx, loadSavedCraftPricesFromStorage());
      if (prepared) return { status: 'valid', code, ...prepared };
    } catch { /* Unavailable data cannot authorize a game switch. */ }
  }
  return { status: 'invalid', code, cleanedUrl: stripCraftCodeFromUrl(loc, code) };
}

export function stripCraftCodeFromUrl(
  loc: Pick<Location, 'pathname' | 'search' | 'hash'>,
  codeToStrip?: string | null,
): string | null {
  const search = new URLSearchParams(loc.search);
  const hash = new URLSearchParams(loc.hash.slice(1));
  let changed = false;
  if (search.has('craft') && (!codeToStrip || search.get('craft') === codeToStrip)) {
    search.delete('craft');
    changed = true;
  }
  if (hash.has('craft') && (!codeToStrip || hash.get('craft') === codeToStrip)) {
    hash.delete('craft');
    changed = true;
  }
  if (!changed) return null;
  const nextSearch = search.size ? `?${search.toString()}` : '';
  const nextHash = hash.size ? `#${hash.toString()}` : '';
  return `${loc.pathname}${nextSearch}${nextHash}`;
}

export type SavedCraftPlanMode = 'route' | 'workbench';

export interface SavedCraftPlanRecord {
  id: string;
  name: string;
  mode: SavedCraftPlanMode;
  baseName: string;
  itemLevel: number;
  slot: EquipmentSlotId | 'Any';
  note?: string;
  createdAt: number;
  updatedAt: number;
  goal?: CraftRouteGoal;
  routeSummary?: SavedCraftRouteSummary;
  workbenchState?: CraftingItemState;
  consumption?: Record<string, number>;
  guidedSession?: PersistedGuidedSessionRef | null;
}

export interface SaveCraftPlanResult {
  ok: boolean;
  storage: 'idb' | 'localStorage' | 'none';
  error?: string;
}

export interface CraftPricesExportPayload {
  format: typeof CRAFT_PRICES_JSON_FORMAT;
  exportedAt: string;
  prices: CraftPriceTable;
}

function storage(): Storage | undefined {
  try { return globalThis.window?.localStorage ?? globalThis.localStorage; }
  catch { return undefined; }
}

function read(key: string): unknown {
  try { return JSON.parse(storage()?.getItem(key) ?? 'null'); }
  catch { return null; }
}

function write(key: string, value: unknown): boolean {
  try {
    const target = storage();
    if (!target) return false;
    target.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}

// Keep failed writes in this tab, even when storage is readable but over quota.
// The serialized fallback also isolates every read from subsequent mutations.
const sessionFallback = new Map<string, string>();

export function readCraftSession(key: string): unknown {
  const pending = sessionFallback.get(key);
  return pending === undefined ? read(key) : JSON.parse(pending);
}

export function writeCraftSession(key: string, value: unknown): void {
  if (write(key, value)) sessionFallback.delete(key);
  else sessionFallback.set(key, JSON.stringify(value));
}

function isObject(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

function finite(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}

function nonempty(x: unknown): x is string {
  return typeof x === 'string' && x.trim().length > 0;
}

function validPrice(x: unknown): x is number {
  return finite(x) && x >= 0;
}

const RESERVED_MATERIAL_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function materialPrices(x: unknown): Record<string, number> {
  if (!isObject(x)) return {};
  const entries = Object.entries(x).filter(([key, value]) =>
    nonempty(key) && !RESERVED_MATERIAL_KEYS.has(key) && !Object.hasOwn(Object.prototype, key) && validPrice(value));
  return Object.fromEntries(entries) as Record<string, number>;
}

export function normalizeCraftPriceTable(raw: unknown): CraftPriceTable {
  const defaults = DEFAULT_CRAFT_PRICES;
  const data = isObject(raw) ? raw : {};
  const materials = materialPrices(data.materials);
  const divineToExalt = finite(data.divineToExalt) && data.divineToExalt > 0
    ? data.divineToExalt : (materials.DivineOrb || defaults.divineToExalt);
  // A partial price table (or a shallow copy of defaults) has no explicit Divine override.
  if (materials.DivineOrb === undefined || data.materials === defaults.materials) {
    materials.DivineOrb = divineToExalt;
  }
  return {
    divineToExalt,
    whiteBaseCost: validPrice(data.whiteBaseCost) ? data.whiteBaseCost : defaults.whiteBaseCost,
    fracturedBaseCost: validPrice(data.fracturedBaseCost) ? data.fracturedBaseCost : defaults.fracturedBaseCost,
    materials: { ...defaults.materials, ...materials },
  };
}

export function loadSavedCraftPricesFromStorage(): CraftPriceTable {
  return normalizeCraftPriceTable(read(CRAFT_PRICE_STORAGE_KEY));
}

const priceListeners = new Set<(prices: CraftPriceTable) => void>();

export function subscribeCraftPricesChanged(listener: (prices: CraftPriceTable) => void) {
  priceListeners.add(listener);
  const refresh = (event: StorageEvent) => {
    if (!event.key || event.key === CRAFT_PRICE_STORAGE_KEY) listener(loadSavedCraftPricesFromStorage());
  };
  globalThis.window?.addEventListener('storage', refresh);
  return () => {
    priceListeners.delete(listener);
    globalThis.window?.removeEventListener('storage', refresh);
  };
}

export function saveCraftPricesToStorage(prices: CraftPriceTable): boolean {
  const next = normalizeCraftPriceTable(prices);
  if (!write(CRAFT_PRICE_STORAGE_KEY, next)) return false;
  for (const listener of priceListeners) listener(next);
  return true;
}

function hasPrices(raw: unknown): raw is Record<string, unknown> {
  return isObject(raw) && ((finite(raw.divineToExalt) && raw.divineToExalt > 0)
    || validPrice(raw.whiteBaseCost) || validPrice(raw.fracturedBaseCost)
    || Object.keys(materialPrices(raw.materials)).length > 0);
}

export function hasCustomCraftPricesInStorage(): boolean {
  return hasPrices(read(CRAFT_PRICE_STORAGE_KEY));
}

export function exportCraftPricesPayload(prices = loadSavedCraftPricesFromStorage()): CraftPricesExportPayload {
  return {
    format: CRAFT_PRICES_JSON_FORMAT, exportedAt: new Date().toISOString(),
    prices: normalizeCraftPriceTable(prices),
  };
}

export function importCraftPricesPayload(raw: unknown): { ok: boolean; importedCount: number } {
  if (!isObject(raw) || raw.format !== CRAFT_PRICES_JSON_FORMAT || !hasPrices(raw.prices)
    || !saveCraftPricesToStorage(normalizeCraftPriceTable(raw.prices))) {
    return { ok: false, importedCount: 0 };
  }
  return { ok: true, importedCount: Object.keys(materialPrices(raw.prices.materials)).length };
}

function strings(x: unknown): x is string[] {
  return Array.isArray(x) && x.every(value => typeof value === 'string');
}

function counts(x: unknown): x is Record<string, number> {
  return isObject(x) && Object.values(x).every(validPrice);
}

function slot(x: unknown): x is EquipmentSlotId {
  return nonempty(x) && /^(?:(?:Squire )?(?:Weapon [12]|Helmet|Body Armour|Gloves|Boots)|Weapon [12] (?:Swap|Set 3)|Amulet|Ring [123]|Prospero's Coin [12]|Belt|Graft [12]|Head|Body|Arm|Leg|Flask [1-5]|Charm [1-6])$/.test(x);
}

const BLOODFORGED_FACTIONS = new Set(['karui', 'ezomyte', 'maraketh', 'vampire']);
const VALID_MOD_POOLS = new Set([
  'item', 'corrupted', 'desecrated', 'bloodforged', 'jewel',
  'flask', 'charm', 'essence', 'alloy', 'limb',
]);

function intRange(x: unknown, min: number, max: number): x is number {
  return typeof x === 'number' && Number.isSafeInteger(x) && x >= min && x <= max;
}

function validForgemark(x: unknown): boolean {
  return isObject(x) && nonempty(x.markId)
    && (x.kind === 'forgemark' || x.kind === 'upgrading_forgemark' || x.kind === 'bloodmark')
    && intRange(x.minLevel, 0, 100)
    && (x.bloodforgedFaction === undefined || (typeof x.bloodforgedFaction === 'string' && BLOODFORGED_FACTIONS.has(x.bloodforgedFaction)));
}

function optBool(x: unknown): boolean {
  return x === undefined || typeof x === 'boolean';
}

function optStr(x: unknown): boolean {
  return x === undefined || typeof x === 'string';
}

function validRolls(x: unknown) {
  return isObject(x) && Array.isArray(x.rolls) && x.rolls.every(finite)
    && strings(x.enLines) && strings(x.zhLines) && strings(x.zhTwLines);
}

function validAffixList(list: unknown, expectedSide?: 'P' | 'S'): boolean {
  return Array.isArray(list) && list.length <= 12 && list.every(a => isObject(a)
    && nonempty(a.uid) && nonempty(a.modId)
    && typeof a.pool === 'string' && VALID_MOD_POOLS.has(a.pool)
    && (expectedSide ? a.side === expectedSide : (a.side === 'P' || a.side === 'S'))
    && nonempty(a.group) && intRange(a.level, 0, 100)
    && validRolls(a) && (a.beforeSanctification === undefined || validRolls(a.beforeSanctification))
    && (a.addsTags === undefined || strings(a.addsTags))
    && (a.modTags === undefined || strings(a.modTags))
    && (a.forgemark === undefined || validForgemark(a.forgemark))
    && (a.sanctifiedMultiplier === undefined || finite(a.sanctifiedMultiplier))
    && (a.tierRank === undefined || intRange(a.tierRank, 1, 99))
    && optStr(a.affixName)
    && optBool(a.isFractured) && optBool(a.isDesecrated) && optBool(a.isCrafted)
    && optBool(a.isEssence) && optBool(a.isBloodforged) && optBool(a.isMarkOfAbyssalLord));
}

function validPendingDesecration(x: unknown): boolean {
  const side = x && isObject(x) && (x.side === 'P' || x.side === 'S') ? x.side : null;
  return isObject(x) && nonempty(x.boneId) && side !== null
    && intRange(x.minLevel, 0, 100) && intRange(x.rerollsRemaining, 0, 20)
    && optStr(x.desecrationTag) && optBool(x.upgradedFromMark)
    && (x.revealedChoices === undefined || validAffixList(x.revealedChoices, side));
}

function validAnoint(x: unknown): boolean {
  return isObject(x) && nonempty(x.passiveId)
    && typeof x.en === 'string' && typeof x.zh === 'string' && typeof x.zhTw === 'string'
    && (x.oils === undefined || strings(x.oils));
}

function validUniqueMods(lines: unknown): boolean {
  return lines === undefined || (Array.isArray(lines) && lines.every(m => isObject(m)
    && typeof m.template === 'string' && typeof m.line === 'string'
    && (m.range === undefined || finite(m.range))
    && (m.corruptedMultiplier === undefined || finite(m.corruptedMultiplier))
    && (m.sanctifiedMultiplier === undefined || finite(m.sanctifiedMultiplier))
    && (m.modTags === undefined || strings(m.modTags)) && optBool(m.isMutated) && optBool(m.unscalable)));
}

export function validCraftItem(x: unknown): x is CraftingItemState {
  return isObject(x) && nonempty(x.id) && typeof x.name === 'string'
    && nonempty(x.baseName) && nonempty(x.itemClass) && optStr(x.subType)
    && (x.slotType === 'Any' || slot(x.slotType))
    && intRange(x.itemLevel, 1, 100)
    && (x.rarity === 'NORMAL' || x.rarity === 'MAGIC' || x.rarity === 'RARE' || x.rarity === 'UNIQUE')
    && optStr(x.uniqueName) && optStr(x.uniqueNameZh) && optStr(x.uniqueNameZhTw)
    && validUniqueMods(x.uniqueImplicits) && validUniqueMods(x.uniqueExplicits)
    && (x.uniqueProperties === undefined || (isObject(x.uniqueProperties)
      && (x.uniqueProperties.variantAlts === undefined || (Array.isArray(x.uniqueProperties.variantAlts) && x.uniqueProperties.variantAlts.every(finite)))
      && (x.uniqueProperties.grantedSkills === undefined || (Array.isArray(x.uniqueProperties.grantedSkills)
        && x.uniqueProperties.grantedSkills.every(s => isObject(s) && nonempty(s.name) && finite(s.level))))))
    && optBool(x.doubleCorrupted) && (x.corruptedImplicitGroups === undefined || strings(x.corruptedImplicitGroups))
    && (x.corruptedBonusSockets === undefined || intRange(x.corruptedBonusSockets, 0, 2))
    && (x.baseSocketMax === undefined || intRange(x.baseSocketMax, 0, 12))
    && intRange(x.quality, 0, 100) && intRange(x.catalystQuality, 0, 100)
    && intRange(x.socketLimit, 0, 12) && intRange(x.socketCount, 0, 12)
    && intRange(x.prefixLimitBonus, -6, 6) && intRange(x.suffixLimitBonus, -6, 6) && intRange(x.craftedLimitBonus, -6, 6)
    && optStr(x.catalystId) && optStr(x.catalystTag)
    && optBool(x.corrupted) && optBool(x.sanctified) && optBool(x.destroyed)
    && (x.unstableDesecrationCount === undefined || intRange(x.unstableDesecrationCount, 0, 100))
    && validAffixList(x.prefixes, 'P') && validAffixList(x.suffixes, 'S')
    && strings(x.implicits) && strings(x.runes) && x.runes.length <= 12
    && (x.lockedRunes === undefined || strings(x.lockedRunes))
    && (x.corruptedImplicits === undefined || strings(x.corruptedImplicits))
    && (x.anoint === undefined || validAnoint(x.anoint))
    && (x.pendingDesecration === undefined || validPendingDesecration(x.pendingDesecration))
    && (x.pendingDesecrations === undefined
      || (Array.isArray(x.pendingDesecrations) && x.pendingDesecrations.every(validPendingDesecration)));
}

const ALLOWED_TARGET_KEYS = new Set([
  'side', 'group', 'maxTierRank', 'sourcePool', 'sampleEn', 'sampleZh', 'sampleZhTw',
]);

function validGoal(x: unknown): x is CraftRouteGoal {
  return isObject(x) && nonempty(x.baseName) && intRange(x.itemLevel, 1, 100)
    && optBool(x.allowLegacyOmens) && optBool(x.promoteSkillPlusOneViaBreach)
    && (x.marketFinishedPriceEx === undefined || validPrice(x.marketFinishedPriceEx))
    && Array.isArray(x.targets) && x.targets.length <= 12 && x.targets.every(t => isObject(t)
      && Object.keys(t).every(k => ALLOWED_TARGET_KEYS.has(k))
      && (t.side === 'P' || t.side === 'S') && nonempty(t.group) && intRange(t.maxTierRank, 1, 99)
      && (t.sourcePool === undefined || (typeof t.sourcePool === 'string' && VALID_MOD_POOLS.has(t.sourcePool)))
      && optStr(t.sampleEn) && optStr(t.sampleZh) && optStr(t.sampleZhTw))
    && (x.startingItem === undefined || validCraftItem(x.startingItem))
    && (x.flexibleGroups === undefined || (Array.isArray(x.flexibleGroups) && x.flexibleGroups.length <= 12
      && x.flexibleGroups.every(g => isObject(g)
        && nonempty(g.id) && (g.side === 'P' || g.side === 'S')
        && strings(g.groups) && g.groups.length > 0
        && intRange(g.minCount, 1, 6) && intRange(g.maxTierRank, 1, 99)
        && typeof g.labelEn === 'string' && typeof g.labelZh === 'string' && typeof g.labelZhTw === 'string')));
}

function strategy(x: unknown): x is RouteStrategyId {
  return x === 'optimal_mdp' || x === 'budget_progressive' || x === 'pre_fractured' || x === 'current_item_start' || x === 'recombinator';
}

function summary(x: unknown): SavedCraftRouteSummary | undefined {
  if (!isObject(x) || !strategy(x.strategyId) || !finite(x.expectedCostEx) || !finite(x.divineToExalt)
    || typeof x.titleEn !== 'string' || typeof x.titleZh !== 'string' || typeof x.titleZhTw !== 'string') return;
  const { strategyId, expectedCostEx, divineToExalt, titleEn, titleZh, titleZhTw } = x;
  return { strategyId, expectedCostEx, divineToExalt, titleEn, titleZh, titleZhTw };
}

// Whitelist the reference fields. The solver's policy Maps belong only to the live session.
function guidedRef(x: unknown): PersistedGuidedSessionRef | null | undefined {
  if (x === undefined) return;
  if (!isObject(x) || !validGoal(x.goal) || !strategy(x.strategyId)) return null;
  return { goal: x.goal, strategyId: x.strategyId, routeSummary: summary(x.routeSummary) };
}

export function validHistoryMeta(x: unknown): x is CraftWorkbenchHistoryMeta {
  return isObject(x) && counts(x.consumption) && slot(x.targetSlot) && strings(x.activeOmenIds);
}

export function validateCraftWorkbenchDraft(raw: unknown): CraftWorkbenchDraftSnapshot | null {
  if (!isObject(raw) || raw.version !== 1 || !finite(raw.updatedAt) || !slot(raw.targetSlot)
    || !nonempty(raw.selectedBaseName) || !intRange(raw.itemLevelInput, 1, 100) || !validCraftItem(raw.craftState)
    || !strings(raw.activeOmenIds) || !counts(raw.consumption)
    || !Array.isArray(raw.historyPast) || !Array.isArray(raw.craftLogs)) return null;
  const hasAlignedMeta = Array.isArray(raw.historyMetaPast) && raw.historyMetaPast.length === raw.historyPast.length;
  const startIdx = Math.max(0, raw.historyPast.length - CRAFT_DRAFT_MAX_HISTORY);
  const historyPast: CraftingItemState[] = [];
  const historyMetaPast: CraftWorkbenchHistoryMeta[] = [];
  for (let i = startIdx; i < raw.historyPast.length; i++) {
    const item = raw.historyPast[i];
    if (!validCraftItem(item)) continue;
    historyPast.push(item);
    if (hasAlignedMeta) {
      const meta = (raw.historyMetaPast as unknown[])[i];
      historyMetaPast.push(validHistoryMeta(meta) ? {
        consumption: { ...meta.consumption },
        targetSlot: meta.targetSlot,
        activeOmenIds: [...meta.activeOmenIds],
      } : {
        consumption: { ...raw.consumption },
        targetSlot: raw.targetSlot,
        activeOmenIds: [...raw.activeOmenIds],
      });
    }
  }
  const craftLogs = raw.craftLogs.slice(-CRAFT_DRAFT_MAX_LOGS).filter(log =>
    isObject(log) && finite(log.id) && strings([log.en, log.zh, log.zhTw]));
  return {
    version: 1, updatedAt: raw.updatedAt, targetSlot: raw.targetSlot,
    selectedBaseName: raw.selectedBaseName, itemLevelInput: raw.itemLevelInput,
    craftState: raw.craftState, activeOmenIds: raw.activeOmenIds, consumption: raw.consumption,
    historyPast,
    ...(hasAlignedMeta ? { historyMetaPast } : {}),
    craftLogs, guidedSession: guidedRef(raw.guidedSession),
  };
}

export function readCraftWorkbenchDraft(): CraftWorkbenchDraftSnapshot | null {
  return validateCraftWorkbenchDraft(read(CRAFT_DRAFT_STORAGE_KEY));
}

export function writeCraftWorkbenchDraft(
  draft: Omit<CraftWorkbenchDraftSnapshot, 'version' | 'updatedAt'> & { updatedAt?: number },
): boolean {
  const snapshot = validateCraftWorkbenchDraft({ ...draft, version: 1, updatedAt: draft.updatedAt ?? Date.now() });
  return !!snapshot && (write(CRAFT_DRAFT_STORAGE_KEY, snapshot)
    || write(CRAFT_DRAFT_STORAGE_KEY, { ...snapshot, historyPast: [], historyMetaPast: [], craftLogs: [] }));
}

export function clearCraftWorkbenchDraft(): void {
  try { storage()?.removeItem(CRAFT_DRAFT_STORAGE_KEY); } catch { /* storage disabled */ }
}

export function createCraftPlanId(now = Date.now()): string {
  return `craft_${now}_${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;
}

export function validateAndNormalizeCraftPlanRecord(
  raw: unknown, opts?: { allowDefaultTimestamps?: boolean },
): SavedCraftPlanRecord | null {
  if (!isObject(raw) || !nonempty(raw.id) || !nonempty(raw.name) || !nonempty(raw.baseName)
    || !intRange(raw.itemLevel, 1, 100) || (raw.slot !== 'Any' && !slot(raw.slot))
    || (raw.mode !== 'route' && raw.mode !== 'workbench')) return null;
  const updatedAt = raw.updatedAt === undefined && opts?.allowDefaultTimestamps ? Date.now() : raw.updatedAt;
  const createdAt = raw.createdAt === undefined && opts?.allowDefaultTimestamps ? updatedAt : raw.createdAt;
  if (!finite(createdAt) || !finite(updatedAt)) return null;
  const goal = validGoal(raw.goal) ? raw.goal : undefined;
  const workbenchState = validCraftItem(raw.workbenchState) ? raw.workbenchState : undefined;
  if ((raw.mode === 'route' ? goal : workbenchState)?.baseName !== raw.baseName) return null;
  return {
    id: raw.id, name: raw.name.trim(), mode: raw.mode, baseName: raw.baseName, itemLevel: raw.itemLevel,
    slot: raw.slot, createdAt, updatedAt, note: typeof raw.note === 'string' ? raw.note : undefined,
    goal, workbenchState, routeSummary: summary(raw.routeSummary),
    consumption: counts(raw.consumption) ? raw.consumption : undefined, guidedSession: guidedRef(raw.guidedSession),
  };
}

export function exportCraftPlanToJson(record: SavedCraftPlanRecord): string {
  const plan = validateAndNormalizeCraftPlanRecord(record);
  if (!plan) throw new Error('Invalid craft plan');
  return JSON.stringify({ format: CRAFT_PLAN_JSON_FORMAT, exportedAt: new Date().toISOString(), plan }, null, 2);
}

// Bound both the URL input and the inflated UTF-8 payload before parsing untrusted plans.
const MAX_SHARE_CHARS = 16_384;
const MAX_PLAN_BYTES = 128 * 1024;

async function readBounded(stream: ReadableStream<Uint8Array>, limit: number) {
  const reader = stream.getReader();
  const bytes = new Uint8Array(limit);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return bytes.subarray(0, size);
      if (size + value.length > limit) {
        await reader.cancel();
        throw new RangeError('Craft plan exceeds share limit');
      }
      bytes.set(value, size);
      size += value.length;
    }
  } finally {
    reader.releaseLock();
  }
}

function sharePlan(raw: unknown) {
  const plan = validateAndNormalizeCraftPlanRecord(raw);
  // Local recovery can discard malformed optional fields. Sharing must reject them.
  if (!plan || !isObject(raw) || Object.keys(raw).some(key => !Object.hasOwn(plan, key))
    || !optStr(raw.note) || (raw.goal !== undefined && !plan.goal)
    || (raw.workbenchState !== undefined && !plan.workbenchState)
    || (raw.routeSummary !== undefined && !plan.routeSummary)
    || (raw.consumption !== undefined && (!plan.consumption || Object.entries(plan.consumption)
      .some(([key, count]) => !nonempty(key) || !Number.isSafeInteger(count))))
    || (raw.guidedSession != null && (!plan.guidedSession
      || (isObject(raw.guidedSession) && raw.guidedSession.routeSummary !== undefined && !plan.guidedSession.routeSummary)))) {
    throw new Error('Invalid craft plan');
  }
  return plan;
}

export async function encodeCraftPlanShareCode(record: SavedCraftPlanRecord): Promise<string> {
  const json = JSON.stringify({ format: CRAFT_PLAN_JSON_FORMAT, plan: sharePlan(record) });
  const blob = new Blob([json]);
  if (blob.size > MAX_PLAN_BYTES) throw new RangeError('Craft plan exceeds share limit');
  const bytes = await readBounded(blob.stream().pipeThrough(new CompressionStream('deflate')), MAX_SHARE_CHARS * 3 / 4);
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function decodeCraftPlanShareCode(code: string): Promise<SavedCraftPlanRecord | null> {
  if (typeof code !== 'string' || code.length > MAX_SHARE_CHARS || !/^[A-Za-z0-9_-]+$/.test(code)) return null;
  try {
    const bytes = Uint8Array.from(atob(code.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
    const inflated = await readBounded(
      new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')), MAX_PLAN_BYTES,
    );
    const raw: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(inflated), (key, value) => {
      if (RESERVED_MATERIAL_KEYS.has(key)) throw new Error('Invalid craft plan field');
      return value;
    });
    if (!isObject(raw) || raw.format !== CRAFT_PLAN_JSON_FORMAT || Object.keys(raw).length !== 2) return null;
    return sharePlan(raw.plan);
  } catch { return null; }
}

export function parseCraftPlansFromJson(text: string): SavedCraftPlanRecord[] {
  try {
    return parseCraftPlansPayload(JSON.parse(text));
  } catch { return []; }
}

export function parseCraftPlansPayload(raw: unknown): SavedCraftPlanRecord[] {
  const rows = Array.isArray(raw) ? raw : isObject(raw)
    ? raw.plans ?? raw.records ?? [raw.plan ?? raw.record ?? raw] : [];
  if (!Array.isArray(rows)) return [];
  return rows.flatMap(row => validateAndNormalizeCraftPlanRecord(row, { allowDefaultTimestamps: true }) ?? []);
}

export function computeCraftPlanFingerprint(plan: SavedCraftPlanRecord): string {
  const { id, createdAt, updatedAt, ...content } = plan;
  const normalized = { ...content, name: plan.name.trim() };
  return JSON.stringify(normalized, (_, value: unknown) => isObject(value)
    ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value);
}

const PREFIX = 'webpob_craft_plan_v1:';
const STORE = 'plans';

function fallback(id: string): SavedCraftPlanRecord | null {
  const row = validateAndNormalizeCraftPlanRecord(read(PREFIX + id));
  return row?.id === id ? row : null;
}

function fallbacks(): SavedCraftPlanRecord[] {
  const rows: SavedCraftPlanRecord[] = [];
  try {
    const target = storage();
    if (target) {
      for (let i = 0; i < target.length; i++) {
        const key = target.key(i);
        if (!key?.startsWith(PREFIX)) continue;
        const row = fallback(key.slice(PREFIX.length));
        if (row) rows.push(row);
      }
    }
  } catch { /* keep readable rows */ }
  return rows;
}

function removeFallback(id: string, through: number): boolean {
  try {
    const current = fallback(id);
    if (current && current.updatedAt > through) return false;
    storage()?.removeItem(PREFIX + id);
    return true;
  } catch { return false; }
}

function close(db: IDBDatabase): void {
  try { db.close(); } catch { /* already closed */ }
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        if (db) close(db);
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };
    const timer = setTimeout(() => finish(null), CRAFT_IDB_OPEN_TIMEOUT_MS);
    try {
      const req = indexedDB.open('webpob_craft_v1', 1);
      req.onupgradeneeded = () => {
        try {
          if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
        } catch {
          finish(null);
          req.transaction?.abort();
        }
      };
      req.onsuccess = () => {
        if (settled) {
          close(req.result);
          return;
        }
        req.result.onversionchange = () => close(req.result);
        finish(req.result);
      };
      req.onblocked = req.onerror = () => finish(null);
    } catch { finish(null); }
  });
}

// Only a committed transaction can authorize removing a fallback copy.
async function transact<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, result: (value: T) => void) => void,
): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise(resolve => {
    let tx: IDBTransaction | undefined;
    let value: T | null = null;
    let settled = false;
    const finish = (result: T | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      close(db);
      resolve(result);
    };
    const timer = setTimeout(() => {
      finish(null);
      try { tx?.abort(); } catch { /* already finished */ }
    }, CRAFT_IDB_TX_TIMEOUT_MS);
    try {
      tx = db.transaction(STORE, mode);
      tx.onerror = tx.onabort = () => finish(null);
      tx.oncomplete = () => finish(value);
      run(tx.objectStore(STORE), result => { value = result; });
    } catch { finish(null); }
  });
}

function readPlans(cleanup?: SavedCraftPlanRecord[]) {
  return transact<Map<string, SavedCraftPlanRecord>>(cleanup ? 'readwrite' : 'readonly', (store, done) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const byId = new Map<string, SavedCraftPlanRecord>();
      for (const raw of req.result) {
        const row = validateAndNormalizeCraftPlanRecord(raw);
        if (row) byId.set(row.id, row);
      }
      if (cleanup) {
        for (const row of fallbacks()) {
          const existing = byId.get(row.id);
          if (!existing || existing.updatedAt <= row.updatedAt) {
            store.put(row);
            byId.set(row.id, row);
          }
          cleanup.push(row);
        }
      }
      done(byId);
    };
  });
}

export async function listSavedCraftPlans(opts?: { strict?: boolean }): Promise<SavedCraftPlanRecord[]> {
  const capturedFallbacks = fallbacks();
  let rows = await readPlans();
  if (rows === null && opts?.strict && typeof indexedDB !== 'undefined') {
    throw new Error('Local database unavailable');
  }
  if (opts?.strict) {
    const byId = rows ?? new Map<string, SavedCraftPlanRecord>();
    for (const row of capturedFallbacks) {
      const existing = byId.get(row.id);
      if (!existing || existing.updatedAt <= row.updatedAt) byId.set(row.id, row);
    }
    return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }
  // Keep the readable library even if the subsequent migration hits a quota error.
  if (rows && fallbacks().length) {
    const cleanup: SavedCraftPlanRecord[] = [];
    const migrated = await readPlans(cleanup);
    if (migrated) {
      rows = migrated;
      for (const row of cleanup) removeFallback(row.id, row.updatedAt);
    }
  }
  const byId = rows ?? new Map<string, SavedCraftPlanRecord>();
  for (const row of fallbacks()) {
    const existing = byId.get(row.id);
    if (!existing || existing.updatedAt <= row.updatedAt) byId.set(row.id, row);
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

const craftPlanListeners = new Set<() => void>();

export function subscribeCraftPlansChanged(listener: () => void): () => void {
  craftPlanListeners.add(listener);
  return () => {
    craftPlanListeners.delete(listener);
  };
}

function notifyCraftPlansChanged(): void {
  for (const listener of craftPlanListeners) {
    try {
      listener();
    } catch {
      // isolate subscriber errors
    }
  }
}

export async function saveCraftPlanRecord(record: SavedCraftPlanRecord): Promise<SaveCraftPlanResult> {
  const row = validateAndNormalizeCraftPlanRecord(record);
  if (!row) return { ok: false, storage: 'none', error: 'Invalid craft plan' };
  const saved = await transact<boolean>('readwrite', (store, done) => {
    const req = store.get(row.id);
    req.onsuccess = () => {
      const existing = validateAndNormalizeCraftPlanRecord(req.result);
      if (existing && existing.updatedAt > row.updatedAt) return done(false);
      store.put(row);
      done(true);
    };
  });
  const current = fallback(row.id);
  if (saved === false || (current && current.updatedAt > row.updatedAt)) {
    return { ok: false, storage: 'none', error: 'Superseded by newer saved record' };
  }
  if (saved) {
    removeFallback(row.id, row.updatedAt);
    notifyCraftPlansChanged();
    return { ok: true, storage: 'idb' };
  }
  if (write(PREFIX + row.id, row)) {
    notifyCraftPlansChanged();
    return { ok: true, storage: 'localStorage' };
  }
  return { ok: false, storage: 'none', error: 'Craft plan storage unavailable' };
}

export async function deleteSavedCraftPlan(id: string): Promise<boolean> {
  const existingFallback = fallback(id);
  const through = existingFallback?.updatedAt ?? -Infinity;
  let existedInIdb = false;
  if (typeof indexedDB !== 'undefined') {
    const db = await openDb();
    if (!db) {
      if (!existingFallback) return false;
      const removed = removeFallback(id, through);
      if (removed) notifyCraftPlansChanged();
      return removed;
    }
    const deleted = await new Promise<{ existed: boolean } | null>(resolve => {
      let tx: IDBTransaction | undefined;
      let existed = false;
      let settled = false;
      const finish = (result: { existed: boolean } | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        close(db);
        resolve(result);
      };
      const timer = setTimeout(() => {
        finish(null);
        try { tx?.abort(); } catch { /* already finished */ }
      }, CRAFT_IDB_TX_TIMEOUT_MS);
      try {
        tx = db.transaction(STORE, 'readwrite');
        tx.onerror = tx.onabort = () => finish(null);
        tx.oncomplete = () => finish({ existed });
        const store = tx.objectStore(STORE);
        const getReq = store.get(id);
        getReq.onsuccess = () => {
          existed = getReq.result !== undefined;
          store.delete(id);
        };
      } catch { finish(null); }
    });
    if (!deleted) return false;
    existedInIdb = deleted.existed;
  }
  const removed = removeFallback(id, through);
  if (removed && (existedInIdb || existingFallback !== null)) notifyCraftPlansChanged();
  return removed;
}

export async function renameSavedCraftPlan(id: string, nextName: string): Promise<SavedCraftPlanRecord | null> {
  const name = nextName.trim();
  if (!name) return null;
  const existing = (await listSavedCraftPlans()).find(row => row.id === id);
  if (!existing) return null;
  const row = { ...existing, name, updatedAt: Math.max(Date.now(), existing.updatedAt + 1) };
  return (await saveCraftPlanRecord(row)).ok ? row : null;
}
