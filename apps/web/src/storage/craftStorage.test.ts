import { deflateSync } from 'node:zlib';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CRAFT_PRICES, type CraftingItemState } from '@webpob/craft';
import {
  CRAFT_DRAFT_STORAGE_KEY, CRAFT_IDB_OPEN_TIMEOUT_MS, CRAFT_IDB_TX_TIMEOUT_MS,
  CRAFT_PLANS_JSON_FORMAT, CRAFT_PRICE_STORAGE_KEY, CRAFT_PRICES_JSON_FORMAT,
  CRAFT_PLAN_JSON_FORMAT, craftCodeFromLocation, decodeCraftPlanShareCode, encodeCraftPlanShareCode,
  normalizeCraftPriceTable, resolveValidatedCraftShareLocation, stripCraftCodeFromUrl, subscribeCraftPricesChanged,
  clearCraftWorkbenchDraft, computeCraftPlanFingerprint, createCraftPlanId, deleteSavedCraftPlan,
  exportCraftPlanToJson, exportCraftPricesPayload, hasCustomCraftPricesInStorage,
  importCraftPricesPayload, listSavedCraftPlans, loadSavedCraftPricesFromStorage,
  parseCraftPlansFromJson, readCraftWorkbenchDraft, renameSavedCraftPlan, saveCraftPlanRecord,
  saveCraftPricesToStorage, subscribeCraftPlansChanged, validateAndNormalizeCraftPlanRecord, writeCraftWorkbenchDraft,
  type SavedCraftPlanRecord,
} from './craftStorage';

const state: CraftingItemState = {
  id: 'item', name: 'Helm', baseName: 'Iron Helm', itemClass: 'Helmet', slotType: 'Helmet',
  itemLevel: 82, rarity: 'NORMAL', quality: 0, catalystQuality: 0, socketLimit: 1, socketCount: 0,
  runes: [], implicits: [], prefixes: [], suffixes: [], prefixLimitBonus: 0, suffixLimitBonus: 0,
  craftedLimitBonus: 0,
};
const goal = { baseName: state.baseName, itemLevel: 82, targets: [] };
const guidedSession = { goal, strategyId: 'optimal_mdp' as const };
const draft = {
  craftState: state, selectedBaseName: state.baseName, targetSlot: 'Helmet' as const, itemLevelInput: 82,
  activeOmenIds: [], consumption: {}, guidedSession,
  historyPast: Array.from({ length: 40 }, (_, quality) => ({ ...state, quality })),
  craftLogs: Array.from({ length: 40 }, (_, id) => ({ id, en: 'test', zh: '测试', zhTw: '測試' })),
};
const plan: SavedCraftPlanRecord = {
  id: 'one', name: 'test', baseName: state.baseName, mode: 'route', itemLevel: 82, slot: 'Any',
  createdAt: 1, updatedAt: 2, goal,
};
const key = 'webpob_craft_plan_v1:one';

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('localStorage', {
    get length() { return data.size; },
    key: (i: number) => [...data.keys()][i],
    getItem: (k: string) => data.get(k) ?? null,
    setItem: vi.fn((k: string, v: string) => data.set(k, v)),
    removeItem: (k: string) => data.delete(k),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('craft workbench', () => {
  it('caps the newest history and logs, strips live solver policy and clears cleanly', () => {
    const session = { ...guidedSession, route: { policy: new Map() } };
    expect(writeCraftWorkbenchDraft({ ...draft, guidedSession: session })).toBe(true);
    expect(readCraftWorkbenchDraft()).toMatchObject({
      version: 1, craftState: state, guidedSession,
      historyPast: draft.historyPast.slice(-15), craftLogs: draft.craftLogs.slice(-25),
    });
    expect(localStorage.getItem(CRAFT_DRAFT_STORAGE_KEY)).not.toContain('policy');
    clearCraftWorkbenchDraft();
    expect(readCraftWorkbenchDraft()).toBeNull();
    localStorage.setItem(CRAFT_DRAFT_STORAGE_KEY, '{');
    expect(readCraftWorkbenchDraft()).toBeNull();
  });

  it('retries quota failures once, retaining active state and guided goal', () => {
    vi.mocked(localStorage.setItem).mockImplementationOnce(() => { throw new DOMException('', 'QuotaExceededError'); });
    expect(writeCraftWorkbenchDraft(draft)).toBe(true);
    expect(localStorage.setItem).toHaveBeenCalledTimes(2);
    expect(readCraftWorkbenchDraft()).toMatchObject({ craftState: state, guidedSession, historyPast: [], craftLogs: [] });
  });

  it('normalizes custom prices in the existing planner format and rejects broken imports', () => {
    expect(hasCustomCraftPricesInStorage()).toBe(false);
    expect(CRAFT_PRICE_STORAGE_KEY).toBe('webpob.craftPrices.v1');
    localStorage.setItem(CRAFT_PRICE_STORAGE_KEY, JSON.stringify({
      divineToExalt: 0, whiteBaseCost: 0, fracturedBaseCost: -1, materials: { good: 4, bad: -2 },
    }));
    const prices = loadSavedCraftPricesFromStorage();
    expect(prices).toEqual({ ...DEFAULT_CRAFT_PRICES, whiteBaseCost: 0, materials: { ...DEFAULT_CRAFT_PRICES.materials, good: 4 } });
    expect(saveCraftPricesToStorage(prices)).toBe(true);
    expect(hasCustomCraftPricesInStorage()).toBe(true);
    const payload = exportCraftPricesPayload();
    localStorage.removeItem(CRAFT_PRICE_STORAGE_KEY);
    expect(importCraftPricesPayload(payload).ok).toBe(true);
    expect(importCraftPricesPayload({ format: CRAFT_PRICES_JSON_FORMAT, prices: {} }).ok).toBe(false);
    expect(loadSavedCraftPricesFromStorage()).toEqual(prices);
  });
});

// Model IDB request success before commit so tests can interleave concurrent fallback writes.
function fakeDb(options: { hang?: boolean; beforeCommit?: () => void } = {}) {
  const rows = new Map<string, SavedCraftPlanRecord>();
  const abort = vi.fn();
  const db = {
    close: vi.fn(),
    transaction: () => {
      const request = (result: unknown) => {
        const req = { result, onsuccess: () => {} };
        if (!options.hang) queueMicrotask(() => { req.onsuccess(); commit(); });
        return req;
      };
      const tx = {
        abort, oncomplete: () => {},
        objectStore: () => ({
          get: (id: string) => request(rows.get(id)),
          getAll: () => request([...rows.values()]),
          put: (row: SavedCraftPlanRecord) => rows.set(row.id, row),
          delete: (id: string) => { rows.delete(id); queueMicrotask(commit); },
        }),
      };
      function commit() { options.beforeCommit?.(); tx.oncomplete(); }
      return tx;
    },
  };
  vi.stubGlobal('indexedDB', {
    open: () => {
      const req = { result: db, onsuccess: () => {} };
      queueMicrotask(() => req.onsuccess());
      return req;
    },
  });
  return { rows, abort };
}

describe('saved craft plans', () => {
  it('exports and parses single and batch files with stable content fingerprints', () => {
    const second = { ...plan, id: createCraftPlanId(), mode: 'workbench' as const, workbenchState: state, guidedSession };
    expect(parseCraftPlansFromJson(exportCraftPlanToJson(second))).toEqual([second]);
    expect(parseCraftPlansFromJson(JSON.stringify({ format: CRAFT_PLANS_JSON_FORMAT, plans: [plan, second] })))
      .toEqual([plan, second]);
    expect(parseCraftPlansFromJson('bad')).toEqual([]);
    expect(computeCraftPlanFingerprint(plan)).toBe(computeCraftPlanFingerprint({
      ...plan, id: 'copy', updatedAt: 5, name: ' test ', goal: { targets: [], ...{ baseName: goal.baseName, itemLevel: 82 } },
    }));
    expect(computeCraftPlanFingerprint(plan)).not.toBe(computeCraftPlanFingerprint({ ...plan, name: 'new' }));
    expect(computeCraftPlanFingerprint(plan)).not.toBe(computeCraftPlanFingerprint(second));
  });

  it.each([{ name: ' ' }, { id: null }, { slot: 'Unknown' }, { itemLevel: Infinity }, { createdAt: 'now' },
    { mode: 'other' }, { goal: { ...goal, targets: [null] } }, { mode: 'workbench', workbenchState: { ...state, runes: null } }])(
    'rejects malformed records %o', overrides => {
      expect(validateAndNormalizeCraftPlanRecord({ ...plan, ...overrides })).toBeNull();
    });

  it('supports fallback CRUD and timestamp guards', async () => {
    expect((await saveCraftPlanRecord(plan)).storage).toBe('localStorage');
    expect(await renameSavedCraftPlan(plan.id, ' ')).toBeNull();
    expect(await renameSavedCraftPlan('absent', 'new')).toBeNull();
    expect(await renameSavedCraftPlan(plan.id, ' next ')).toMatchObject({ name: 'next' });
    expect((await saveCraftPlanRecord(plan)).ok).toBe(false);
    expect(await deleteSavedCraftPlan(plan.id)).toBe(true);
    expect(await listSavedCraftPlans()).toEqual([]);
  });

  it('migrates after failed open then protects newer IDB content, renames and deletes', async () => {
    vi.stubGlobal('indexedDB', { open() { throw new Error('disabled'); } });
    expect((await saveCraftPlanRecord(plan)).storage).toBe('localStorage');
    const { rows } = fakeDb();
    expect(await listSavedCraftPlans()).toEqual([plan]);
    expect(localStorage.getItem(key)).toBeNull();
    expect(rows.get(plan.id)).toEqual(plan);
    const newer = { ...plan, updatedAt: Date.now() + 10000 };
    expect((await saveCraftPlanRecord(newer)).storage).toBe('idb');
    expect((await saveCraftPlanRecord(plan)).ok).toBe(false);
    localStorage.setItem(key, JSON.stringify(plan));
    expect(await listSavedCraftPlans()).toEqual([newer]);
    expect(await renameSavedCraftPlan(plan.id, 'new')).toMatchObject({ updatedAt: newer.updatedAt + 1 });
    expect(await deleteSavedCraftPlan(plan.id)).toBe(true);
    expect(rows.size).toBe(0);
  });

  it('does not erase a fallback written while migration commits', async () => {
    await saveCraftPlanRecord(plan);
    const newer = { ...plan, updatedAt: 10 };
    let commits = 0;
    fakeDb({ beforeCommit: () => {
      if (++commits === 2) localStorage.setItem(key, JSON.stringify(newer));
    } });
    expect(await listSavedCraftPlans()).toEqual([newer]);
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(newer);
  });

  it('bounds open and transaction hangs', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('indexedDB', { open: () => ({}) });
    const first = saveCraftPlanRecord(plan);
    await vi.advanceTimersByTimeAsync(CRAFT_IDB_OPEN_TIMEOUT_MS);
    expect((await first).storage).toBe('localStorage');
    const { abort } = fakeDb({ hang: true });
    const next = saveCraftPlanRecord({ ...plan, updatedAt: 3 });
    await vi.advanceTimersByTimeAsync(CRAFT_IDB_TX_TIMEOUT_MS);
    expect((await next).storage).toBe('localStorage');
    expect(abort).toHaveBeenCalled();
  });

  it('notifies subscribers only when craft plans are actually saved or deleted, strips prototype key, rejects malformed pendingDesecration, and deletes fallback when IDB open throws', async () => {
    const listener = vi.fn();
    const unsub = subscribeCraftPlansChanged(listener);
    // Deleting missing ID does not notify
    expect(await deleteSavedCraftPlan('missing-id')).toBe(true);
    expect(listener).toHaveBeenCalledTimes(0);

    await saveCraftPlanRecord(plan);
    expect(listener).toHaveBeenCalledTimes(1);
    await deleteSavedCraftPlan(plan.id);
    expect(listener).toHaveBeenCalledTimes(2);
    unsub();

    // Reserved 'prototype' key is stripped from material prices
    const poisoned = JSON.parse('{"divineToExalt":100,"materials":{"prototype":99,"constructor":88,"ExaltedOrb":2}}');
    const importedPrices = importCraftPricesPayload({ format: CRAFT_PRICES_JSON_FORMAT, prices: poisoned });
    expect(importedPrices.ok).toBe(true);
    const loadedPrices = loadSavedCraftPricesFromStorage();
    expect(Object.prototype.hasOwnProperty.call(loadedPrices.materials, 'prototype')).toBe(false);
    expect(loadedPrices.materials.ExaltedOrb).toBe(2);

    // Non-array pendingDesecration.revealedChoices is rejected cleanly
    const malformedBench = {
      ...plan,
      mode: 'workbench' as const,
      workbenchState: {
        ...state,
        pendingDesecration: {
          boneId: 'GnawedJawbone',
          side: 'P' as const,
          minLevel: 70,
          rerollsRemaining: 1,
          revealedChoices: 'not-an-array',
        },
      },
    };
    expect(validateAndNormalizeCraftPlanRecord(malformedBench)).toBeNull();

    // revealedChoices with non-array addsTags or modTags or invalid forgemark is rejected cleanly
    const badAddsTags = {
      ...plan,
      mode: 'workbench' as const,
      workbenchState: {
        ...state,
        pendingDesecration: {
          boneId: 'GnawedJawbone',
          side: 'P' as const,
          minLevel: 70,
          rerollsRemaining: 1,
          revealedChoices: [{
            uid: 'a1', modId: 'm1', pool: 'item', side: 'P', group: 'Life', level: 1,
            rolls: [10], enLines: ['+10 Life'], zhLines: ['+10 生命'], zhTwLines: ['+10 生命'],
            addsTags: { broken: true },
          }],
        },
      },
    };
    expect(validateAndNormalizeCraftPlanRecord(badAddsTags)).toBeNull();

    // Non-numeric affix level or non-string modId in prefixes/suffixes is rejected cleanly
    const validAffix = {
      uid: 'a1', modId: 'm1', pool: 'item', side: 'P' as const, group: 'Fire', level: 10,
      rolls: [10], enLines: ['+10 Fire'], zhLines: ['+10 火焰'], zhTwLines: ['+10 火焰'],
    };
    expect(validateAndNormalizeCraftPlanRecord({
      ...plan, mode: 'workbench', workbenchState: { ...state, prefixes: [{ ...validAffix, level: {} }] },
    })).toBeNull();
    expect(validateAndNormalizeCraftPlanRecord({
      ...plan, mode: 'workbench', workbenchState: { ...state, prefixes: [{ ...validAffix, modId: {} }] },
    })).toBeNull();
    expect(validateAndNormalizeCraftPlanRecord({
      ...plan, mode: 'workbench', workbenchState: { ...state, prefixes: [validAffix] },
    })).not.toBeNull();
    // Bounded socketCount, pool enum, matching side, and boolean upgradedFromMark
    expect(validateAndNormalizeCraftPlanRecord({
      ...plan, mode: 'workbench', workbenchState: { ...state, socketCount: 4294967296 },
    })).toBeNull();
    expect(validateAndNormalizeCraftPlanRecord({
      ...plan, mode: 'workbench', workbenchState: { ...state, prefixes: [{ ...validAffix, pool: 'invalid' }] },
    })).toBeNull();
    expect(validateAndNormalizeCraftPlanRecord({
      ...plan, mode: 'workbench', workbenchState: { ...state, prefixes: [{ ...validAffix, side: 'S' }] },
    })).toBeNull();
    expect(validateAndNormalizeCraftPlanRecord({
      ...plan, mode: 'workbench', workbenchState: {
        ...state,
        pendingDesecration: {
          boneId: 'GnawedJawbone', side: 'P', minLevel: 70, rerollsRemaining: 1,
          upgradedFromMark: 'false',
        },
      },
    })).toBeNull();
    // Route goal target sample strings, flexibleGroup labels/side/id, and top-level itemLevel bounds
    expect(validateAndNormalizeCraftPlanRecord({
      ...plan,
      goal: {
        ...goal,
        targets: [{ side: 'P', group: 'IncreasedLife', maxTierRank: 1, sampleEn: {} }],
      },
    })).toBeNull();
    expect(validateAndNormalizeCraftPlanRecord({
      ...plan,
      goal: {
        ...goal,
        flexibleGroups: [{ id: 'f1', side: 'S', groups: ['FireResistance'], minCount: 1, maxTierRank: 1 }],
      },
    })).toBeNull();
    expect(validateAndNormalizeCraftPlanRecord({
      ...plan,
      goal: {
        ...goal,
        flexibleGroups: [{
          id: 'f1', side: 'S', groups: ['FireResistance'], minCount: 1, maxTierRank: 1,
          labelEn: 'Res', labelZh: '抗性', labelZhTw: '抗性',
        }],
      },
    })).not.toBeNull();
    expect(validateAndNormalizeCraftPlanRecord({
      ...plan, mode: 'workbench', itemLevel: 4294967296, workbenchState: state,
    })).toBeNull();

    // Separate names with identical content produce distinct fingerprints
    expect(computeCraftPlanFingerprint({ ...plan, name: 'Plan A' }))
      .not.toBe(computeCraftPlanFingerprint({ ...plan, name: 'Plan B' }));

    // Delete removes localStorage fallback copy even when indexedDB.open throws
    vi.stubGlobal('indexedDB', { open() { throw new Error('disabled'); } });
    expect((await saveCraftPlanRecord(plan)).storage).toBe('localStorage');
    expect(await deleteSavedCraftPlan(plan.id)).toBe(true);
    expect(await listSavedCraftPlans()).toEqual([]);
    expect(await deleteSavedCraftPlan('nonexistent-when-idb-broken')).toBe(false);
  });
});

describe('shared craft plans and price edits', () => {
  it('synchronizes partial price tables and preserves explicit custom values', () => {
    expect(normalizeCraftPriceTable({ divineToExalt: 80 }).materials.DivineOrb).toBe(80);
    expect(normalizeCraftPriceTable({ materials: { DivineOrb: 45 } }).divineToExalt).toBe(45);
    const changed = vi.fn();
    const unsubscribe = subscribeCraftPricesChanged(changed);
    expect(saveCraftPricesToStorage({ ...DEFAULT_CRAFT_PRICES, divineToExalt: 75 })).toBe(true);
    expect(loadSavedCraftPricesFromStorage().materials.DivineOrb).toBe(75);
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ divineToExalt: 75 }));
    unsubscribe();
    expect(importCraftPricesPayload({ format: CRAFT_PRICES_JSON_FORMAT,
      prices: { divineToExalt: 90, materials: { DivineOrb: 105 } } }).ok).toBe(true);
    expect(exportCraftPricesPayload().prices).toMatchObject({ divineToExalt: 90, materials: { DivineOrb: 105 } });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('round-trips URL-safe multilingual route and workbench codes', async () => {
    for (const row of [plan, { ...plan, mode: 'workbench' as const, workbenchState: state, guidedSession }]) {
      const input = { ...row, name: '头盔 / 頭盔 / Helm ⚒', note: '稀有 ＋ 魔力' };
      const code = await encodeCraftPlanShareCode(input);
      expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(await decodeCraftPlanShareCode(code)).toEqual(input);
    }
  });

  it('rejects malformed and oversized compressed or inflated input before import', async () => {
    const code = (value: unknown, format = CRAFT_PLAN_JSON_FORMAT) =>
      deflateSync(JSON.stringify({ format, plan: value })).toString('base64url');
    for (const invalid of ['!?', 'A'.repeat(17000), code(plan, 'unknown'),
      code({ ...plan, baseName: 'Missing Base' }),
      code({ ...plan, mode: 'workbench', baseName: 'Missing Base', workbenchState: state }), code({ ...plan, itemLevel: 101 }),
      code({ ...plan, goal: { ...goal, targets: [null] } }),
      code({ ...plan, goal: { ...goal, targets: [{ side: 'P', group: 'IncreasedLife', maxTierRank: 1, groups: 1 }] } }),
      code({ ...plan, guidedSession: { goal } }),
      code({ ...plan, note: 'x'.repeat(140000) }), code({ ...plan, consumption: { constructor: 1 } })]) {
      expect(await decodeCraftPlanShareCode(invalid)).toBeNull();
    }
    await expect(encodeCraftPlanShareCode({ ...plan, note: 'x'.repeat(140000) })).rejects.toThrow();
  });

  it('persists aligned historyMetaPast for undo consumption restoration and strips both ?craft= and #craft= share URLs', () => {
    const historyPast = Array.from({ length: 5 }, (_, idx) => ({ ...state, id: `step_${idx}` }));
    const historyMetaPast = Array.from({ length: 5 }, (_, idx) => ({
      consumption: (idx === 0 ? { ExaltedOrb: 1 } : { ExaltedOrb: 1, ChaosOrb: idx }) as Record<string, number>,
      targetSlot: 'Helmet' as const,
      activeOmenIds: idx === 2 ? ['OmenofWhittling'] : [],
    }));
    expect(writeCraftWorkbenchDraft({
      targetSlot: 'Helmet', selectedBaseName: state.baseName, itemLevelInput: 82, craftState: state,
      activeOmenIds: [], consumption: { ExaltedOrb: 1, ChaosOrb: 5 }, craftLogs: [],
      historyPast, historyMetaPast,
    })).toBe(true);
    const loaded = readCraftWorkbenchDraft()!;
    expect(loaded.historyPast).toHaveLength(5);
    expect(loaded.historyMetaPast).toEqual(historyMetaPast);
    expect(loaded.historyMetaPast![0]?.consumption).toEqual({ ExaltedOrb: 1 });
    expect(loaded.historyMetaPast![4]?.consumption).toEqual({ ExaltedOrb: 1, ChaosOrb: 4 });

    expect(craftCodeFromLocation({ hash: '#craft=abc', search: '?lang=en' })).toBe('abc');
    expect(stripCraftCodeFromUrl({ pathname: '/', search: '?lang=zh-CN&craft=abc', hash: '' }, 'abc')).toBe('/?lang=zh-CN');
    expect(stripCraftCodeFromUrl({ pathname: '/', search: '?craft=abc', hash: '#craft=abc&other=1' }, 'abc')).toBe('/#other=1');
    expect(stripCraftCodeFromUrl({ pathname: '/', search: '?lang=en', hash: '#pob=xyz' }, 'abc')).toBeNull();
  });

  it('validates #craft= share links before navigating so #craft=garbage never switches games or wipes undo', async () => {
    const garbage = await resolveValidatedCraftShareLocation({ pathname: '/', search: '?lang=en', hash: '#craft=garbage' });
    expect(garbage).toEqual({ status: 'invalid', code: 'garbage', cleanedUrl: '/?lang=en' });

    expect(await resolveValidatedCraftShareLocation({ pathname: '/', search: '?craft=', hash: '' }))
      .toEqual({ status: 'invalid', code: '', cleanedUrl: '/' });

    const empty = await resolveValidatedCraftShareLocation({ pathname: '/', search: '', hash: '' });
    expect(empty).toEqual({ status: 'none' });
  });
});
