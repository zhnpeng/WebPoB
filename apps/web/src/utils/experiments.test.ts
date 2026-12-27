import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EXPERIMENT_REGISTRY,
  EXPERIMENT_STORAGE_KEY,
  defaultExperiments,
  experimentIds,
  loadPersistedExperiments,
  parseExperimentQuery,
  resolveInitialExperiments,
  savePersistedExperiments,
} from './experiments';

describe('experimental feature resolution', () => {
  it('graduates tree comparison by default and registers all three locales', () => {
    expect(EXPERIMENT_REGISTRY['tree-compare']).toMatchObject({
      defaultEnabled: true,
      graduated: true,
    });
    expect(defaultExperiments()).toEqual({ 'tree-compare': true });
    expect(resolveInitialExperiments('', {})).toEqual({ 'tree-compare': true });
    for (const id of experimentIds) {
      for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
        expect(EXPERIMENT_REGISTRY[id].title[locale]).toBeTruthy();
        expect(EXPERIMENT_REGISTRY[id].description[locale]).toBeTruthy();
        expect(EXPERIMENT_REGISTRY[id].description[locale]).not.toMatch(/\[[^\]|]+\|[^\]]+\]/);
      }
    }
  });
  it.each(['off', 'none', '0', 'OFF', 'off,tree-compare', 'tree-compare&exp=off'])(
    'provides an escape hatch for %s',
    (value) => {
      expect(parseExperimentQuery('?exp=' + value)).toEqual({ mode: 'clear' });
      expect(resolveInitialExperiments('?exp=' + value, { 'tree-compare': true })).toEqual(
        { 'tree-compare': false },
      );
    },
  );
  it('parses valid comma-separated, repeated, encoded and unknown tokens safely', () => {
    expect(parseExperimentQuery('')).toEqual({ mode: 'default' });
    expect(parseExperimentQuery('?lang=en')).toEqual({ mode: 'default' });
    expect(parseExperimentQuery('?exp=all')).toEqual({ mode: 'enable', ids: ['tree-compare'] });
    expect(parseExperimentQuery('?exp=tree-compare,unknown&exp=tree-compare')).toEqual({
      mode: 'enable',
      ids: ['tree-compare'],
    });
    expect(parseExperimentQuery('?exp=%20TREE-COMPARE%20')).toEqual({
      mode: 'enable',
      ids: ['tree-compare'],
    });
    expect(parseExperimentQuery('?exp=__proto__,constructor,unknown')).toEqual({
      mode: 'enable',
      ids: [],
    });
    expect(parseExperimentQuery('?exp=')).toEqual({ mode: 'enable', ids: [] });
  });
  it('resolves URL overrides before persisted settings without mutating inputs', () => {
    const persisted = Object.freeze({ 'tree-compare': false });
    expect(resolveInitialExperiments('', persisted)).toEqual({ 'tree-compare': false });
    expect(resolveInitialExperiments('?exp=unknown', persisted)).toEqual({ 'tree-compare': false });
    expect(resolveInitialExperiments('?exp=tree-compare', persisted)).toEqual({
      'tree-compare': true,
    });
    expect(resolveInitialExperiments('', { 'tree-compare': 'false' } as never)).toEqual({
      'tree-compare': true,
    });
    expect(persisted).toEqual({ 'tree-compare': false });
  });
});

describe('experimental feature persistence', () => {
  let values: Map<string, string>;
  beforeEach(() => {
    values = new Map();
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key: string) => values.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => values.set(key, value)),
      removeItem: vi.fn((key: string) => values.delete(key)),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  it('round-trips validated settings and removes overrides on reset', () => {
    expect(loadPersistedExperiments()).toEqual({});
    savePersistedExperiments({ 'tree-compare': true, unknown: true } as never);
    expect(values.get(EXPERIMENT_STORAGE_KEY)).toBe('{"tree-compare":true}');
    expect(loadPersistedExperiments()).toEqual({ 'tree-compare': true });
    savePersistedExperiments({ 'tree-compare': false });
    expect(loadPersistedExperiments()).toEqual({ 'tree-compare': false });
    savePersistedExperiments(null);
    expect(values.has(EXPERIMENT_STORAGE_KEY)).toBe(false);
  });
  it.each([
    'invalid',
    'null',
    '[]',
    'true',
    '42',
    '"string"',
    '{"tree-compare":"true","unknown":true}',
  ])('ignores malformed/untrusted stored value %s', (value) => {
    values.set(EXPERIMENT_STORAGE_KEY, value);
    expect(loadPersistedExperiments()).toEqual({});
  });
  it('tolerates unavailable or throwing browser storage', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(loadPersistedExperiments()).toEqual({});
    expect(() => savePersistedExperiments(null)).not.toThrow();
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('Blocked');
      },
      setItem: () => {
        throw new Error('Quota');
      },
      removeItem: () => {
        throw new Error('Blocked');
      },
    });
    expect(loadPersistedExperiments()).toEqual({});
    expect(() => savePersistedExperiments({ 'tree-compare': true })).not.toThrow();
    expect(() => savePersistedExperiments(null)).not.toThrow();
  });
  it('keeps URL opt-in session-only and supports immediate reactive toggles and reset', async () => {
    savePersistedExperiments({ 'tree-compare': false });
    vi.stubGlobal('window', { location: { search: '?exp=tree-compare', hash: '#pob=synthetic' } });
    const { useWebPobStore } = await import('../store/useWebPobStore');
    expect(useWebPobStore.getState().experiments['tree-compare']).toBe(true);
    expect(loadPersistedExperiments()).toEqual({ 'tree-compare': false });
    const listener = vi.fn();
    const unsubscribe = useWebPobStore.subscribe(listener);
    useWebPobStore.getState().setExperimentEnabled('tree-compare', false);
    expect(listener).toHaveBeenCalledOnce();
    expect(loadPersistedExperiments()).toEqual({ 'tree-compare': false });
    useWebPobStore.getState().resetExperiments();
    expect(useWebPobStore.getState().experiments).toEqual({ 'tree-compare': true });
    expect(values.has(EXPERIMENT_STORAGE_KEY)).toBe(false);
    unsubscribe();
  });
  it('clears persisted overrides during store initialization with exp=off', async () => {
    values.set(EXPERIMENT_STORAGE_KEY, '{"tree-compare":true}');
    vi.stubGlobal('window', { location: { search: '?exp=off', hash: '#pob=synthetic' } });
    const { useWebPobStore } = await import('../store/useWebPobStore');
    expect(useWebPobStore.getState().experiments['tree-compare']).toBe(false);
    expect(values.has(EXPERIMENT_STORAGE_KEY)).toBe(false);
  });
});
