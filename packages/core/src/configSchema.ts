import type { BuildConfig, GameId } from './types.js';

type ConfigContext = { game?: GameId; treeVersion?: string };
type NumericField = {
  [K in keyof BuildConfig]-?: BuildConfig[K] extends number | undefined ? K : never
}[keyof BuildConfig];
type NumericInputs = Partial<Record<NumericField, unknown>> & { rawInputs?: Record<string, unknown> };
type NumericResolution = {
  state: 'unsupported' | 'absent' | 'invalid' | 'explicit_zero' | 'valid';
  value: number;
  sourceKey?: string;
};

interface NumericDefinition {
  id: `${GameId}.${string}`;
  game: GameId;
  typedField?: NumericField;
  /** Canonical key first, followed by legacy keys in descending priority. */
  rawAliases: readonly [string, ...string[]];
  min: number;
  max: number;
  defaultValue: number;
  unit: 'stacks' | 'raw_resonance' | 'charges';
  preserveExplicitZeroInXml: boolean;
  labels: { zhCn: string; en: string; zhTw: string };
  supportsTree?: (treeVersion?: string) => boolean;
  /** Charge caps come from the actor. Store overrides losslessly until setup knows the cap. */
  defaultToActorMaximum?: boolean;
  enabledKey?: string;
}

export interface ConfigNumericFieldSpec extends NumericDefinition {
  canonicalRawKey: string;
  isSupported(context?: ConfigContext): boolean;
  parseValue(raw: unknown, maxOverride?: number): number | undefined;
  resolve(cfg: NumericInputs | undefined, context?: ConfigContext & { maxOverride?: number }): NumericResolution;
  /** Explicit override for copying and saving, before actor caps or enable toggles. */
  storedValue(cfg: NumericInputs | undefined, context?: ConfigContext): number | undefined;
  writeEdit(cfg: BuildConfig, nextValue: number | undefined, context?: ConfigContext): Partial<BuildConfig>;
  serializeXmlValue(cfg: Partial<BuildConfig>, context?: ConfigContext):
    { key: string; value: number } | undefined;
}

function numericField<const T extends NumericDefinition>(definition: T): ConfigNumericFieldSpec & T {
  const { game, min, max, rawAliases, typedField, enabledKey, defaultToActorMaximum } = definition;
  const canonicalRawKey = rawAliases[0];
  const storageMax = defaultToActorMaximum ? Number.MAX_SAFE_INTEGER : max;
  const isSupported = (context?: ConfigContext) =>
    (context?.game === undefined || context.game === game) && (definition.supportsTree?.(context?.treeVersion) ?? true);

  function cap(override?: number) {
    return override !== undefined && Number.isFinite(override) ? Math.max(min, Math.trunc(override)) : max;
  }

  function parseValue(raw: unknown, maxOverride?: number) {
    if (typeof raw !== 'number' && (typeof raw !== 'string' || !raw.trim())) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(min, Math.min(cap(maxOverride), Math.trunc(n))) : undefined;
  }

  function read(cfg: NumericInputs | undefined, maxOverride?: number): NumericResolution {
    const fallback = defaultToActorMaximum ? cap(maxOverride) : Math.min(definition.defaultValue, cap(maxOverride));
    const resolved = (sourceKey: string, value: number): NumericResolution =>
      ({ state: value === 0 ? 'explicit_zero' : 'valid', value, sourceKey });

    // A typed override is authoritative even if malformed. Invalid raw aliases may fall through.
    if (typedField && cfg?.[typedField] !== undefined) {
      const value = parseValue(cfg[typedField], maxOverride);
      return value === undefined ? { state: 'invalid', value: fallback, sourceKey: typedField } : resolved(typedField, value);
    }
    let invalidKey: string | undefined;
    for (const key of rawAliases) {
      const raw = cfg?.rawInputs?.[key];
      if (raw === undefined) continue;
      const value = parseValue(raw, maxOverride);
      if (value !== undefined) return resolved(key, value);
      invalidKey ??= key;
    }
    return invalidKey ? { state: 'invalid', value: fallback, sourceKey: invalidKey } : { state: 'absent', value: fallback };
  }

  function storedValue(cfg: NumericInputs | undefined, context?: ConfigContext) {
    if (!isSupported(context)) return undefined;
    const { state, value } = read(cfg, storageMax);
    return state === 'valid' || state === 'explicit_zero' ? value : undefined;
  }

  return {
    ...definition, canonicalRawKey, isSupported, parseValue, storedValue,
    resolve(cfg, context) {
      if (!isSupported(context)) return { state: 'unsupported', value: min };
      if (enabledKey && cfg?.rawInputs?.[enabledKey] === false) {
        return { state: 'explicit_zero', value: 0, sourceKey: enabledKey };
      }
      return read(cfg, context?.maxOverride);
    },
    writeEdit(cfg, nextValue, context) {
      const value = isSupported(context) ? parseValue(nextValue, storageMax) : undefined;
      const patch: Partial<BuildConfig> = {};
      if (typedField) patch[typedField] = value === 0 && !definition.preserveExplicitZeroInXml ? undefined : value;
      if (!typedField || rawAliases.some(key => Object.hasOwn(cfg.rawInputs ?? {}, key))) {
        const rawInputs = { ...cfg.rawInputs };
        for (const key of rawAliases) delete rawInputs[key];
        if (!typedField && value !== undefined) rawInputs[canonicalRawKey] = value;
        patch.rawInputs = rawInputs;
      }
      return patch;
    },
    serializeXmlValue(cfg, context) {
      const value = storedValue(cfg, context);
      if (value === undefined || (value === 0 && !definition.preserveExplicitZeroInXml)) return undefined;
      return { key: canonicalRawKey, value };
    },
  };
}

function normalizeTreeVersion(version = '') {
  return String(version).trim().replace(/^v/i, '').replace(/[.-]/g, '_');
}

export const FESTERING_WOUNDS_CONFIG_SPEC = numericField({
  id: 'poe2.festeringWounds', game: 'poe2', typedField: 'festeringWoundsStacks',
  rawAliases: ['multiplierFesteringWounds', 'multiplierFesteringWoundStackCount', 'multiplierFesteringWoundStack'],
  supportsTree: version => !normalizeTreeVersion(version).startsWith('0_'),
  min: 0, max: 20, defaultValue: 0, unit: 'stacks', preserveExplicitZeroInXml: false,
  labels: { zhCn: '敌人溃烂伤口层数', en: 'Enemy Festering Wounds stacks', zhTw: '敵人潰爛傷口層數' },
});

const trinity = {
  rawAliases: ['configResonanceCount'], min: 0, unit: 'raw_resonance', preserveExplicitZeroInXml: true,
  labels: { zhCn: '共鸣总值', en: 'Resonance', zhTw: '共鳴總值' },
} as const;

export const POE2_TRINITY_RESONANCE_CONFIG_SPEC = numericField({
  ...trinity, id: 'poe2.trinityResonance', game: 'poe2', max: 300, defaultValue: 0,
});

export const POE1_TRINITY_RESONANCE_CONFIG_SPEC = numericField({
  ...trinity, id: 'poe1.trinityResonance', game: 'poe1', max: 50, defaultValue: 50,
});

export function derivePoe2TrinityStacksFromRaw(raw: unknown): number {
  const spec = POE2_TRINITY_RESONANCE_CONFIG_SPEC;
  return Math.floor((spec.parseValue(raw) ?? spec.defaultValue) / 30);
}

export const POE1_BLOOD_CHARGES_CONFIG_SPEC = numericField({
  id: 'poe1.bloodCharges', game: 'poe1', rawAliases: ['overrideBloodCharges', 'multiplierBloodCharges'],
  min: 0, max: 5, defaultValue: 5, unit: 'charges', preserveExplicitZeroInXml: true,
  defaultToActorMaximum: true, enabledKey: 'useBloodCharges',
  labels: { zhCn: '赤炼球数量', en: 'Blood charges', zhTw: '血腥球數量' },
});

export const CONFIG_NUMERIC_FIELDS: readonly ConfigNumericFieldSpec[] = [
  FESTERING_WOUNDS_CONFIG_SPEC, POE2_TRINITY_RESONANCE_CONFIG_SPEC,
  POE1_TRINITY_RESONANCE_CONFIG_SPEC, POE1_BLOOD_CHARGES_CONFIG_SPEC,
];
