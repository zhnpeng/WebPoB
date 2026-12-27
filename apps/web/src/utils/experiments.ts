import type { Locale } from '@webpob/core';

type ExperimentDefinition = {
  defaultEnabled: boolean;
  graduated?: boolean;
  title: Record<Locale, string>;
  description: Record<Locale, string>;
};

export const EXPERIMENT_REGISTRY = {
  'tree-compare': {
    defaultEnabled: true,
    graduated: true,
    title: {
      en: 'Multi-Spec Passive Tree Comparison',
      'zh-CN': '多方案天赋树管理与属性对比',
      'zh-TW': '多方案天賦樹管理與屬性對比',
    },
    description: {
      en: 'Manage passive tree specs and compare changed stats, routes and respec costs.',
      'zh-CN': '管理多套天赋方案，对比属性、路线差异与洗点消耗。',
      'zh-TW': '管理多套天賦方案，對比屬性、路線差異與洗點消耗。',
    },
  },
} as const satisfies Record<string, ExperimentDefinition>;

export type ExperimentId = keyof typeof EXPERIMENT_REGISTRY;
export type Experiments = Record<ExperimentId, boolean>;
export const EXPERIMENT_STORAGE_KEY = 'webpob_experiments_v1';
export const experimentIds = Object.keys(EXPERIMENT_REGISTRY) as ExperimentId[];
export const isExperimentId = (id: string): id is ExperimentId =>
  Object.prototype.hasOwnProperty.call(EXPERIMENT_REGISTRY, id);

export type ExperimentQuery =
  { mode: 'default' } | { mode: 'clear' } | { mode: 'enable'; ids: ExperimentId[] };

export function parseExperimentQuery(search: string): ExperimentQuery {
  const values = new URLSearchParams(search).getAll('exp');
  if (values.length === 0) return { mode: 'default' };
  const tokens = values
    .flatMap((value) => value.split(','))
    .map((value) => value.trim().toLowerCase());
  // The escape hatch wins even over mixed/repeated query parameters.
  if (tokens.some((value) => ['off', 'none', '0'].includes(value))) return { mode: 'clear' };
  return {
    mode: 'enable',
    ids: tokens.includes('all') ? [...experimentIds] : [...new Set(tokens.filter(isExperimentId))],
  };
}

export function defaultExperiments(): Experiments {
  return Object.fromEntries(
    experimentIds.map((id) => [id, EXPERIMENT_REGISTRY[id].defaultEnabled]),
  ) as Experiments;
}

export function loadPersistedExperiments(): Partial<Experiments> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(EXPERIMENT_STORAGE_KEY) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(
      experimentIds.flatMap((id) => {
        const enabled = (value as Record<string, unknown>)[id];
        return typeof enabled === 'boolean' ? [[id, enabled]] : [];
      }),
    );
  } catch {
    return {};
  }
}

/** Passing null removes overrides; failed/blocked storage never breaks the app. */
export function savePersistedExperiments(value: Partial<Experiments> | null): void {
  try {
    if (value === null) localStorage.removeItem(EXPERIMENT_STORAGE_KEY);
    else
      localStorage.setItem(
        EXPERIMENT_STORAGE_KEY,
        JSON.stringify(
          Object.fromEntries(
            experimentIds
              .filter((id) => typeof value[id] === 'boolean')
              .map((id) => [id, value[id]]),
          ),
        ),
      );
  } catch {
    // Private browsing and quota failures fall back to session-only state.
  }
}

/** Pure resolution; the store performs the clear-mode storage side effect. */
export function resolveInitialExperiments(
  search: string,
  persisted: Partial<Experiments>,
): Experiments {
  const query = parseExperimentQuery(search);
  if (query.mode === 'clear') {
    return Object.fromEntries(experimentIds.map((id) => [id, false])) as Experiments;
  }
  const defaults = defaultExperiments();
  for (const id of experimentIds) {
    const enabled = persisted[id];
    if (typeof enabled === 'boolean') defaults[id] = enabled;
  }
  if (query.mode === 'enable') {
    for (const id of query.ids) defaults[id] = true;
  }
  return defaults;
}
