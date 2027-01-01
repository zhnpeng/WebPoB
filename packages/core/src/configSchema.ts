import type { BuildConfig, GameId } from './types.js';

export type ConfigFieldContext = { game: GameId; treeVersion?: string };
type ConfigContext = Partial<ConfigFieldContext>;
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
  /** Control hint. Only a hard limit when storageMax is omitted. */
  max: number;
  storageMax?: number;
  rounding?: 'trunc' | 'floor' | 'round';
  defaultValue: number;
  unit: 'stacks' | 'raw_resonance' | 'charges' | 'seconds' | 'amount';
  preserveExplicitZeroInXml: boolean;
  labels: { zhCn: string; en: string; zhTw: string };
  supportsTree?: (treeVersion?: string) => boolean;
  /** Charge caps come from the actor. Store overrides losslessly until setup knows the cap. */
  defaultToActorMaximum?: boolean;
  enabledKey?: string;
  /** An absent count inherits from a gem or the actor's existing stacks. */
  inherited?: boolean;
}

export interface ConfigNumericFieldSpec extends NumericDefinition {
  canonicalRawKey: string;
  uiMax: number;
  /** HTML number inputs must omit max for unbounded or actor-capped fields. */
  inputMax?: number;
  storageMax: number;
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
  const storageMax = definition.storageMax ?? (defaultToActorMaximum ? Infinity : max);
  const round = Math[definition.rounding ?? 'trunc'];
  const isSupported = (context?: ConfigContext) =>
    (context?.game === undefined || context.game === game) && (definition.supportsTree?.(context?.treeVersion) ?? true);

  function cap(override?: number) {
    if (override !== undefined && Number.isFinite(override)) return Math.min(storageMax, Math.max(min, Math.trunc(override)));
    return storageMax;
  }

  function parseValue(raw: unknown, maxOverride?: number) {
    if (typeof raw !== 'number' && (typeof raw !== 'string' || !raw.trim())) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(min, Math.min(cap(maxOverride), round(n))) : undefined;
  }

  function read(cfg: NumericInputs | undefined, maxOverride?: number): NumericResolution {
    const fallback = defaultToActorMaximum && maxOverride !== undefined
      ? cap(maxOverride) : Math.min(definition.defaultValue, cap(maxOverride));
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
    ...definition, uiMax: max, inputMax: Number.isFinite(storageMax) ? storageMax : undefined, storageMax, canonicalRawKey, isSupported, parseValue, storedValue,
    resolve(cfg, context) {
      if (!isSupported(context)) return { state: 'unsupported', value: min };
      if (enabledKey && cfg?.rawInputs?.[enabledKey] === false) {
        return { state: 'explicit_zero', value: 0, sourceKey: enabledKey };
      }
      return read(cfg, context?.maxOverride ?? (defaultToActorMaximum ? definition.defaultValue : undefined));
    },
    writeEdit(cfg, nextValue, context) {
      if (context?.game && game !== context.game) return {};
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

export const POE2_BLOOD_CHARGES_CONFIG_SPEC = numericField({
  id: 'poe2.bloodCharges', game: 'poe2', rawAliases: ['overrideBloodCharges', 'multiplierBloodCharges'],
  min: 0, max: 5, defaultValue: 0, unit: 'charges', preserveExplicitZeroInXml: true,
  defaultToActorMaximum: true, enabledKey: 'useBloodCharges',
  labels: { zhCn: '赤炼球数量', en: 'Blood charges', zhTw: '血腥球數量' },
});

const count = { min: 0, defaultValue: 0, unit: 'stacks', preserveExplicitZeroInXml: true } as const;
const poe1 = { ...count, game: 'poe1' } as const;
const poe2 = { ...count, game: 'poe2' } as const;

export const POE1_UNHOLY_RESONANCE_CONFIG_SPEC = numericField({
  ...poe1, id: 'poe1.unholyResonance', rawAliases: ['configUnholyResonanceCount'], max: 50, unit: 'raw_resonance',
  labels: { zhCn: '最低邪恶共鸣', en: 'Lowest Unholy Resonance', zhTw: '最低邪惡共鳴' },
});

function commonFields(game: GameId) {
  return {
    lifeSpentRecently: numericField({
      ...count, game, id: `${game}.lifeSpentRecently`, rawAliases: ['multiplierLifeSpentRecently'],
      max: 100000, storageMax: Infinity, unit: 'amount',
      labels: { zhCn: '近期消耗的生命', en: 'Life spent recently', zhTw: '近期消耗的生命' },
    }),
    skillPierceCount: numericField({
      ...count, game, id: `${game}.skillPierceCount`, max: 50, storageMax: Infinity,
      rawAliases: ['skillPierceCount', 'multiplierPiercedCount', 'multiplierEnemyPiercedCount'],
      labels: { zhCn: '已穿透敌人数', en: 'Pierced enemies', zhTw: '已穿透敵人數' },
    }),
    skillChainCount: numericField({
      ...count, game, id: `${game}.skillChainCount`, max: 50, storageMax: Infinity, rawAliases: ['skillChainCount'],
      labels: { zhCn: '已连锁次数', en: 'Times chained', zhTw: '已連鎖次數' },
    }),
    skillForkCount: numericField({
      ...count, game, id: `${game}.skillForkCount`, max: 50, storageMax: Infinity, rawAliases: ['skillForkCount'],
      labels: { zhCn: '已分裂次数', en: 'Times forked', zhTw: '已分裂次數' },
    }),
    enemyPresenceSeconds: numericField({
      ...count, game, id: `${game}.enemyMultiplierEnemyPresenceSeconds`, max: 60, storageMax: Infinity, unit: 'seconds',
      rawAliases: ['enemyMultiplierEnemyPresenceSeconds', 'multiplierEnemyPresenceSeconds'],
      labels: { zhCn: '敌人在场时间（秒）', en: 'Enemy presence (seconds)', zhTw: '敵人在場時間（秒）' },
    }),
    bannerValour: numericField({
      ...count, game, id: `${game}.bannerValour`, max: 50, storageMax: Infinity,
      rawAliases: ['bannerValour', 'multiplierValourStacks'], defaultToActorMaximum: game === 'poe1',
      defaultValue: game === 'poe1' ? 50 : 0,
      labels: { zhCn: '战旗勇武值', en: 'Banner Valour', zhTw: '戰旗勇武值' },
    }),
    witheredStacks: numericField({
      ...count, game, id: `${game}.witheredStacks`, typedField: 'witheredStacks', rawAliases: ['multiplierWitheredStackCount'],
      max: game === 'poe1' ? 15 : 10, rounding: 'round',
      labels: { zhCn: '凋零层数', en: 'Withered stacks', zhTw: '凋零層數' },
    }),
    rage: numericField({
      ...count, game, id: `${game}.rage`, typedField: 'rage', rawAliases: ['multiplierRage', 'rageCount'],
      max: 100, defaultToActorMaximum: true, enabledKey: 'useRage',
      labels: { zhCn: '怒火', en: 'Rage', zhTw: '盛怒' },
    }),
  };
}

export const CONFIG_FIELDS = {
  poe1: {
    ...commonFields('poe1'),
    inventionMineTrapPlacedDuration: numericField({
      ...poe1, id: 'poe1.inventionMineTrapPlacedDuration', rawAliases: ['inventionMineTrapPlacedDuration'], max: 5, storageMax: Infinity, unit: 'seconds',
      labels: { zhCn: '发明辅助的陷阱或地雷放置时间（秒）', en: 'Invention trap or mine placement time (seconds)', zhTw: '發明輔助的陷阱或地雷放置時間（秒）' },
    }),
    MomentumSwiftnessStacks: numericField({
      ...poe1, id: 'poe1.MomentumSwiftnessStacks', rawAliases: ['MomentumSwiftnessStacks'], max: 5, storageMax: Infinity,
      labels: { zhCn: '迅捷消耗的动量层数', en: 'Momentum removed for Swiftness', zhTw: '迅捷移除的氣勢層數' },
    }),
    steelWards: numericField({
      ...poe1, id: 'poe1.steelWards', rawAliases: ['steelWards'], max: 6, storageMax: Infinity,
      labels: { zhCn: '钢铁守护层数', en: 'Steel Wards', zhTw: '鋼鐵守護層數' },
    }),
    multiplierCritRecently: numericField({
      ...poe1, id: 'poe1.multiplierCritRecently', rawAliases: ['multiplierCritRecently'], max: 5, storageMax: Infinity,
      labels: { zhCn: '近期攻击暴击次数', en: 'Recent attack critical strikes', zhTw: '近期攻擊暴擊次數' },
    }),
    aspectOfTheSpiderWebStacks: numericField({
      ...poe1, id: 'poe1.aspectOfTheSpiderWebStacks', rawAliases: ['aspectOfTheSpiderWebStacks'], max: 4, storageMax: Infinity, inherited: true,
      labels: { zhCn: '蛛网层数', en: 'Spider’s Web stacks', zhTw: '蜘蛛網層數' },
    }),
    sacrificedRageCount: numericField({
      ...poe1, id: 'poe1.sacrificedRageCount', rawAliases: ['sacrificedRageCount'], max: 30, storageMax: Infinity,
      labels: { zhCn: '怒火漩涡牺牲的怒火（0 为最大值）', en: 'Rage sacrificed for Ragestorm (0 for maximum)', zhTw: '盛怒漩渦獻祭的盛怒（0 為最大值）' },
    }),
    voltaxicBurstSpellsQueued: numericField({
      ...poe1, id: 'poe1.voltaxicBurstSpellsQueued', rawAliases: ['voltaxicBurstSpellsQueued'], max: 20, storageMax: Infinity,
      labels: { zhCn: '等待爆发的雷电魔爆次数', en: 'Queued Voltaxic Burst casts', zhTw: '等待爆發的魔痕爆發次數' },
    }),
    nearbyNonGolemMinion: numericField({
      ...poe1, id: 'poe1.nearbyNonGolemMinion', rawAliases: ['carrionGolemNearbyMinion'], max: 10, inherited: true,
      labels: { zhCn: '附近非魔像召唤生物数量', en: 'Nearby non-golem minions', zhTw: '附近非魔像召喚物數量' },
    }),
    otherworldlyPressure: numericField({
      ...poe1, id: 'poe1.otherworldlyPressure', rawAliases: ['heraldOfTheHivePressure'], max: 50,
      labels: { zhCn: '异界压力层数', en: 'Otherworldly Pressure stacks', zhTw: '異界壓力層數' },
    }),
    raisedSpider: numericField({
      ...poe1, id: 'poe1.raisedSpider', rawAliases: ['raiseSpidersSpiderCount'], max: 20, storageMax: Infinity,
      labels: { zhCn: '蜘蛛数量', en: 'Raised spiders', zhTw: '蜘蛛數量' },
    }),
    spectralWolfCount: numericField({
      ...poe1, id: 'poe1.spectralWolfCount', rawAliases: ['configSpectralWolfCount'], max: 10, storageMax: Infinity,
      labels: { zhCn: '幽狼数量', en: 'Spectral wolves', zhTw: '幽狼數量' },
    }),
    nearbyEnemies: numericField({
      ...poe1, id: 'poe1.nearbyEnemies', rawAliases: ['multiplierNearbyEnemies'], max: 100, storageMax: Infinity,
      labels: { zhCn: '附近敌人数量', en: 'Nearby enemies', zhTw: '附近敵人數量' },
    }),
    trinityResonance: POE1_TRINITY_RESONANCE_CONFIG_SPEC,
    unholyResonance: POE1_UNHOLY_RESONANCE_CONFIG_SPEC,
    bloodCharges: POE1_BLOOD_CHARGES_CONFIG_SPEC,
    steelShardConsumed: numericField({
      ...poe1, id: 'poe1.steelShardConsumed', rawAliases: ['multiplierSteelShardConsumed', 'shardsConsumed'], max: 12,
      labels: { zhCn: '已消耗钢铁碎片', en: 'Steel shards consumed', zhTw: '已消耗鋼鐵碎片' },
    }),
    intensity: numericField({
      ...poe1, id: 'poe1.intensifyIntensity', rawAliases: ['intensifyIntensity'], max: 3, storageMax: Infinity,
      labels: { zhCn: '强度层数', en: 'Intensity', zhTw: '強度層數' },
    }),
    cruelty: numericField({
      ...poe1, id: 'poe1.overrideCruelty', rawAliases: ['overrideCruelty'], max: 40,
      labels: { zhCn: '残暴效果', en: 'Cruelty effect', zhTw: '殘暴效果' },
    }),
  },
  poe2: {
    ...commonFields('poe2'),
    locustStacks: numericField({
      ...poe2, id: 'poe2.locustStacks', rawAliases: ['multiplierLocustStacks', 'locustStacks'], max: 50,
      labels: { zhCn: '蝗虫层数', en: 'Locust stacks', zhTw: '蝗蟲層數' },
    }),
    festeringWounds: FESTERING_WOUNDS_CONFIG_SPEC,
    trinityResonance: POE2_TRINITY_RESONANCE_CONFIG_SPEC,
    bloodCharges: POE2_BLOOD_CHARGES_CONFIG_SPEC,
    demonFormStacks: numericField({
      ...poe2, id: 'poe2.demonFormStacks', rawAliases: ['demonFormStacks'], max: 99, storageMax: Infinity, defaultValue: 10,
      labels: { zhCn: '走火入魔层数', en: 'Demon Form Stacks', zhTw: '走火入魔層數' },
    }),
    sacrificialFlame: numericField({
      ...poe2, id: 'poe2.sacrificialFlame', rawAliases: ['multiplierSacrificialFlame'], max: 50, storageMax: Infinity, defaultValue: 3,
      labels: { zhCn: '献祭之焰层数', en: '# of Sacrificial Flames', zhTw: '獻祭之焰層數' },
    }),
    leviathanScale: numericField({
      ...poe2, id: 'poe2.leviathanScale', rawAliases: ['multiplierLeviathanScale'], max: 10, storageMax: Infinity, defaultValue: 10,
      labels: { zhCn: '利维坦鳞片层数', en: '# of Leviathan Scales', zhTw: '利維坦鱗片層數' },
    }),
    satiated: numericField({
      ...poe2, id: 'poe2.satiated', rawAliases: ['multiplierSatiated'], max: 10, storageMax: Infinity, rounding: 'floor',
      labels: { zhCn: '饱足层数', en: 'Satiated Stacks', zhTw: '飽足層數' },
    }),
    enemyFrozenPast8s: numericField({
      ...poe2, id: 'poe2.enemyFrozenPast8s', rawAliases: ['multiplierEnemyFrozenPast8s'], max: 50, storageMax: Infinity,
      labels: { zhCn: '过去 8 秒内冰冻敌人数', en: '# of Enemies Frozen in past 8s', zhTw: '過去 8 秒內冰凍敵人數' },
    }),
    windDancerStacks: numericField({
      ...poe2, id: 'poe2.windDancerStacks', inherited: true, max: 6, rounding: 'round',
      rawAliases: ['windDancerStacks', 'multiplierWindDancerStacks', 'multiplierWindDancerStage'],
      labels: { zhCn: '风舞者层数', en: 'Wind Dancer stacks', zhTw: '風魔舞者層數' },
    }),
    scavengedPlatingStacks: numericField({
      ...poe2, id: 'poe2.scavengedPlatingStacks', inherited: true, max: 12, rounding: 'round',
      rawAliases: ['scavengedPlatingStacks', 'multiplierScavengedPlatingStacks', 'multiplierScavengedPlatingStack'],
      labels: { zhCn: '拾荒者护甲层数', en: 'Scavenged Plating stacks', zhTw: '拾荒者護甲層數' },
    }),
    combo: numericField({
      ...poe2, id: 'poe2.combo', rawAliases: ['multiplierCombo', 'multiplierComboCount', 'ComboCount'], max: 50, storageMax: Infinity,
      labels: { zhCn: '连击数', en: 'Combo count', zhTw: '連擊數' },
    }),
    witheredStacksFromYou: numericField({
      ...poe2, id: 'poe2.witheredStacksFromYou', inherited: true, typedField: 'witheredStacksFromYou', rawAliases: ['witheredStacksFromYou'], max: 10,
      labels: { zhCn: '你施加的凋零层数', en: 'Withered stacks from you', zhTw: '你施加的凋零層數' },
    }),
    purpleFlameStacks: numericField({
      ...poe2, id: 'poe2.purpleFlameStacks', rawAliases: ['purpleFlameStacks'], max: 10,
      labels: { zhCn: '紫焰层数', en: 'Purple Flame stacks', zhTw: '紫焰層數' },
    }),
  },
};

export const CONFIG_NUMERIC_FIELDS: readonly ConfigNumericFieldSpec[] = [
  ...Object.values(CONFIG_FIELDS.poe1), ...Object.values(CONFIG_FIELDS.poe2),
];

export function getConfigNumericFieldsForContext(context: ConfigFieldContext) {
  return CONFIG_NUMERIC_FIELDS.filter(spec => spec.isSupported(context));
}

/** Also consume fields explicitly excluded by an older tree. Foreign inputs pass through XML untouched. */
export function getOwnedRawConfigKeys(context: ConfigFieldContext): ReadonlySet<string> {
  return new Set(CONFIG_NUMERIC_FIELDS.filter(spec => spec.game === context.game).flatMap(spec => spec.rawAliases));
}

export type CoreChargeType = 'Power' | 'Frenzy' | 'Endurance';

const CHARGE_TYPED_FIELDS = {
  Power: 'powerCharges',
  Frenzy: 'frenzyCharges',
  Endurance: 'enduranceCharges',
} as const;

/**
 * Records the charge count imported from PoB XML onto `BuildConfig.importedChargeOverrides` so
 * direct mutations to `config.{power,frenzy,endurance}Charges` survive `structuredClone`, Web Worker
 * `postMessage`, and `JSON.stringify`/`JSON.parse` without polluting `rawInputs`.
 */
export function recordImportedChargeOverride(
  config: Pick<BuildConfig, 'importedChargeOverrides'> | undefined,
  charge: CoreChargeType,
  value: number,
): void {
  if (!config || !Number.isFinite(value)) return;
  config.importedChargeOverrides = {
    ...config.importedChargeOverrides,
    [charge]: value,
  };
}

export function getImportedChargeOverride(
  config: Pick<BuildConfig, 'importedChargeOverrides'> | undefined,
  charge: CoreChargeType,
): number | undefined {
  const val = config?.importedChargeOverrides?.[charge];
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

/**
 * Synchronizes `rawInputs.override*Charges` / `*Charges` (and `importedChargeOverrides`) when a UI
 * or store patch edits `powerCharges`, `frenzyCharges`, or `enduranceCharges`, while leaving
 * unrelated `rawInputs` untouched when no prior raw charge override key exists.
 */
export function syncChargeOverridesInConfigPatch(
  curConfig: BuildConfig,
  patch: Partial<BuildConfig>,
): Partial<BuildConfig> {
  const baseRaw = patch.rawInputs ?? curConfig.rawInputs;
  const baseImported = patch.importedChargeOverrides ?? curConfig.importedChargeOverrides;
  if (!baseRaw && !baseImported) return patch;
  let nextRaw: Record<string, string | number | boolean> | undefined;
  let nextImported: Partial<Record<CoreChargeType, number>> | undefined;
  for (const charge of ['Power', 'Frenzy', 'Endurance'] as const) {
    const typedKey = CHARGE_TYPED_FIELDS[charge];
    const nextVal = patch[typedKey];
    if (typeof nextVal !== 'number' || !Number.isFinite(nextVal)) continue;
    const overrideKey = `override${charge}Charges`;
    if (baseRaw) {
      const callerProvidedOverride = patch.rawInputs !== undefined && Object.hasOwn(patch.rawInputs, overrideKey);
      const callerProvidedPlain = patch.rawInputs !== undefined && Object.hasOwn(patch.rawInputs, typedKey);
      if (!callerProvidedOverride && Object.hasOwn(baseRaw, overrideKey) && baseRaw[overrideKey] !== nextVal) {
        nextRaw ??= { ...baseRaw };
        nextRaw[overrideKey] = nextVal;
      }
      if (!callerProvidedPlain && Object.hasOwn(baseRaw, typedKey) && baseRaw[typedKey] !== nextVal) {
        nextRaw ??= { ...baseRaw };
        nextRaw[typedKey] = nextVal;
      }
    }
    const effectiveRaw = nextRaw ?? baseRaw;
    if (effectiveRaw && Object.hasOwn(effectiveRaw, overrideKey)) {
      const syncedOverride = Number(effectiveRaw[overrideKey]);
      if (Number.isFinite(syncedOverride) && baseImported?.[charge] !== syncedOverride) {
        nextImported ??= { ...baseImported };
        nextImported[charge] = syncedOverride;
      }
    }
  }
  if (!nextRaw && !nextImported) return patch;
  return {
    ...patch,
    ...(nextRaw ? { rawInputs: nextRaw } : {}),
    ...(nextImported ? { importedChargeOverrides: nextImported } : {}),
  };
}
