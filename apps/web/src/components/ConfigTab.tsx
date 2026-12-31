import { useMemo, useState } from 'react';
import { Filter, Search, X } from 'lucide-react';
import {
  applyEnemyHitFieldEdit,
  buildEnemyHitConfigPatchFromPreset,
  clearEnemyHitPresetOnEnemyTypeChange,
  ENEMY_HIT_RAW_INPUT_KEYS,
  FESTERING_WOUNDS_CONFIG_SPEC as wounds,
  POE2_TRINITY_RESONANCE_CONFIG_SPEC as trinity,
  findBossSkillPreset,
  getBossSkillPresetsForGame,
  reconcileBossPresetRawInputs,
  resolveActiveDesktopPoe1BossSkill,
  resolveDesktopBossSkillDisplayDamage,
  resolveEffectivePoe1DesktopEnemyLevel,
  resolveNativeBossPresetDisplayDamage,
  type BossSkillPresetDataSource,
  type Build,
  type BuildConfig,
  type Locale,
} from '@webpob/core';
import { isPoe2Pre1Tree, resolveDefaultEnemyDefences } from '@webpob/data';
import { localizeText, t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { getPoe2MartyrPassivePoints } from '../utils/poe2/poe2PassivePoints';
import {
  applyGenericSpiritSkillToggle,
  applyRawConfigInput,
  buildSpiritSkillRows,
  getDemandedSpirit,
  martialArtistControls,
  spiritAndChargeControls,
  spiritSkillStatus,
} from '../utils/combatControls';
import {
  analyzeConfigRelevance,
  clampPoe2ArmourBreakAmount,
  clampPoe2CriticalWeaknessStacks,
  configOptions,
  configOptionKeywords,
  isPoe2EnemyArmourBrokenChecked,
  matchesConfigSearchQuery,
  poe2ConfigCounts,
  readConfigCount,
} from '../utils/configRelevance';
import {
  getEffectivePoe1AnimateGuardianState,
  getEffectivePoe1SpectreBuffStates,
  hasAnimateGuardianGem,
  hasRaiseSpectreGem,
} from '../utils/skillsDpsAndSpectre';
import { Poe1SpectreBuffsPanel } from './Poe1SpectreBuffsPanel';
import { Poe1AnimateGuardianPanel } from './Poe1AnimateGuardianPanel';
import {
  localizeCleanText,
  resetAllyInPresenceToAutoInBuild,
  resolveAllyPresenceUiState,
  setNearbyAlliesCountInBuild,
  toggleAllyInPresenceInBuild,
  toggleCompanionInPresenceInBuild,
} from '../utils/alliesWorkspace';

const poe2StanceLabel = ['stance', '战斗姿态', 'Combat Stance', '戰鬥姿態'] as const;
const poe2StateControls = [
  ['conditionSurrounded', '被包围', 'Surrounded', '被包圍'],
  ['conditionInStealth', '处于潜行', 'In Stealth', '處於潛行'],
] as const;
const poe2ResourceControls = [
  ['valour', '勇武层数', 'Valour', '勇武層數'],
  ['glory', '荣耀层数', 'Glory', '榮耀層數'],
  ['darkness', '黑暗值', 'Darkness', '黑暗值'],
] as const;
const poe2RawStateControls = [
  ['conditionOpeningBlow', '先手一击', 'Opening Blow', '先手一擊'],
  ['conditionReadied', '已处于备战状态', 'Readied', '已處於備戰狀態'],
  ['conditionStealthBrokenRecently', '近期解除潜行', 'Stealth Broken Recently', '近期解除潛行'],
  ['conditionUsedSkillFromReadyStanceRecently', '近期从备战姿态使用技能', 'Used Skill from Ready Stance Recently', '近期從備戰姿態使用技能'],
  ['conditionUsingLifeFlask', '生命药剂生效 / 近期使用', 'Life Flask Active / Used Recently', '生命藥劑生效／近期使用'],
  ['conditionUsingManaFlask', '魔力药剂生效 / 近期使用', 'Mana Flask Active / Used Recently', '魔力藥劑生效／近期使用'],
] as const;
const poe2BuriedBladesLabel = ['multiplierBuriedBladesInPresence', '存在范围内埋藏之刃数量', 'Buried Blades in Presence', '存在範圍內埋藏之刃數量'] as const;

function nonNegativeInteger(input: unknown): number {
  const value = Number(input);
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

const hitTypes = [
  ['Physical', '物理', '物理', 'text-zinc-200'],
  ['Fire', '火焰', '火焰', 'text-orange-300'],
  ['Cold', '冰冷', '冰冷', 'text-sky-300'],
  ['Lightning', '闪电', '閃電', 'text-amber-300'],
  ['Chaos', '混沌', '混沌', 'text-fuchsia-300'],
] as const;

const hitCategories = [
  ['Average', '平均', 'Average', '平均'],
  ['Melee', '近战攻击', 'Melee Attack', '近戰攻擊'],
  ['Projectile', '投射物攻击', 'Projectile Attack', '投射物攻擊'],
  ['Spell', '法术', 'Spell', '法術'],
  ['SpellProjectile', '法术投射物', 'Spell Projectile', '法術投射物'],
] as const;

function EnemyHitSection({ build, locale, updateConfig }: {
  build: Build;
  locale: Locale;
  updateConfig: (patch: Partial<BuildConfig>) => void;
}) {
  const raw = reconcileBossPresetRawInputs(build.game, build.config.rawInputs, {
    enemyLevel: build.config.enemyLevel,
  }) ?? {};
  const hasNumbers = ENEMY_HIT_RAW_INPUT_KEYS.some(key =>
    key !== 'bossSkillPreset' && key !== 'enemyDamageType' && raw[key] != null && raw[key] !== '');
  const imported = build.game === 'poe1' && typeof raw.presetBossSkills === 'string' && raw.presetBossSkills !== 'None'
    ? raw.presetBossSkills : undefined;
  const nativePreset = findBossSkillPreset(build.game, String(raw.bossSkillPreset ?? ''));
  const desktopSkill = resolveActiveDesktopPoe1BossSkill(build.game, build.config, build.level);
  const activeSource: BossSkillPresetDataSource | undefined = nativePreset?.dataSource ?? (desktopSkill ? 'pob-upstream' : undefined);
  const mode = raw.enemyHitRollMode === 'Min' || raw.enemyHitRollMode === 'Max' ? raw.enemyHitRollMode : 'Average';
  const effectiveEnemyLevel = build.game === 'poe1'
    ? resolveEffectivePoe1DesktopEnemyLevel(
        build.config.enemyLevel,
        nativePreset?.isUber || ((raw.enemyIsBoss === 'Uber' || raw.__enemyIsUber === true) && build.config.enemyIsBoss === 'Pinnacle')
          ? 'Uber'
          : nativePreset?.enemyIsBoss ?? build.config.enemyIsBoss,
        build.level,
      )
    : build.config.enemyLevel;
  const activeNativeDamage = nativePreset
    ? resolveNativeBossPresetDisplayDamage(nativePreset, raw, mode, true, effectiveEnemyLevel)
    : undefined;
  const desktopDamage = desktopSkill ? resolveDesktopBossSkillDisplayDamage(desktopSkill, raw, mode) : undefined;
  const activeCategory = desktopSkill?.damageType ?? String(raw.enemyDamageType ?? 'Average');
  const active = !!imported || ENEMY_HIT_RAW_INPUT_KEYS.some(key =>
    raw[key] != null && raw[key] !== '' && raw[key] !== 'default',
  );
  const [expanded, setExpanded] = useState(active);
  const reset = () =>
    updateConfig(
      buildEnemyHitConfigPatchFromPreset(raw, null, {
        enemyLevel: build.config.enemyLevel,
        enemyIsBoss: build.config.enemyIsBoss,
      }),
    );
  const edit = (key: typeof ENEMY_HIT_RAW_INPUT_KEYS[number], value: string | number) => {
    updateConfig({
      rawInputs: applyEnemyHitFieldEdit(raw, key, value, {
        game: build.game,
        rolledDamage: activeNativeDamage,
        effectiveEnemyLevel,
      }),
    });
  };

  return (
    <details
      data-testid="config-enemy-hit-section"
      open={expanded}
      onToggle={event => setExpanded(event.currentTarget.open)}
      className="min-w-0 rounded-md border border-[#303852] bg-[#101420] p-2"
    >
      <summary className="cursor-pointer font-medium text-amber-200">
        {uiText(locale, '受击伤害与首领技能模拟', 'Incoming Hit & Boss Skill Simulation', '受擊傷害與首領技能模擬')}
        {active && (
          <span className="ml-1.5 inline-block rounded bg-emerald-400/10 px-1 text-[10px] text-emerald-300">
            {uiText(locale, '已启用', 'Active', '已啟用')}
          </span>
        )}
      </summary>
      <div className="mt-2 space-y-2 text-zinc-300">
        <label className="block">
          <span className="flex flex-wrap items-center justify-between gap-1">
            <span>{uiText(locale, '首领技能预设', 'Boss Skill Preset', '首領技能預設')}</span>
            {activeSource && (
              <span
                data-testid="config-boss-preset-source"
                className={`inline-block rounded border px-1 py-0.5 text-[10px] leading-none ${
                  activeSource === 'pob-upstream'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-zinc-600/80 bg-zinc-800/80 text-zinc-300'
                }`}
              >
                {activeSource === 'pob-upstream'
                  ? uiText(locale, '上游校准', 'Verified', '上游校準')
                  : uiText(locale, '参考压测', 'Reference', '參考壓測')}
              </span>
            )}
          </span>
          <select
            data-testid="config-boss-skill-preset"
            className="pob-input mt-1 block w-full min-w-0 rounded px-1 py-1"
            value={desktopSkill ? `desktop:${desktopSkill.upstreamName}` : (nativePreset?.id ?? (active ? 'custom' : 'default'))}
            onChange={event => {
              if (event.target.value.startsWith('desktop:')) return;
              const next = findBossSkillPreset(build.game, event.target.value);
              updateConfig(
                buildEnemyHitConfigPatchFromPreset(raw, next ?? null, {
                  enemyLevel: build.config.enemyLevel,
                  enemyIsBoss: build.config.enemyIsBoss,
                }),
              );
            }}
          >
            <option value="default">
              {uiText(locale, '默认敌人 (按等级与首领阶层)', 'Default Enemy (by level & boss tier)', '預設敵人 (按等級與首領階層)')}
            </option>
            {desktopSkill && desktopDamage && (() => {
              const activeHits = hitTypes.filter(([type]) => desktopDamage[type] > 0);
              const detail = desktopSkill.damageType === 'DamageOverTime'
                ? uiText(locale, '持续伤害', 'Damage Over Time', '持續傷害')
                : activeHits.length > 0
                  ? activeHits
                      .map(([type, cn, tw]) => `${uiText(locale, cn, type, tw)} ${desktopDamage[type].toLocaleString('en-US', { maximumFractionDigits: 0 })}`)
                      .join(' + ')
                  : uiText(locale, '0 伤害', '0 Damage', '0 傷害');
              const overrideSuffix = hasNumbers
                ? uiText(locale, '（自定义覆盖）', ' (Custom Override)', '（自訂覆寫）')
                : '';
              return (
                <option value={`desktop:${desktopSkill.upstreamName}`}>
                  {localizeText(desktopSkill.displayName, locale)}{overrideSuffix} · {detail}
                </option>
              );
            })()}
            {getBossSkillPresetsForGame(build.game).map(skill => {
              const scaled = resolveNativeBossPresetDisplayDamage(
                skill,
                raw,
                mode,
                skill.id === nativePreset?.id,
                effectiveEnemyLevel,
              );
              const damage = hitTypes.filter(([type]) => scaled[type] > 0);
              const total = damage.reduce((sum, [type]) => sum + scaled[type], 0);
              const hint = damage.length === 1 && damage[0]
                ? uiText(locale, damage[0][1], damage[0][0], damage[0][2])
                : uiText(locale, '混合', 'Mixed', '混合');
              return (
                <option key={skill.id} value={skill.id}>
                  {localizeText(skill.name, locale)} · {total.toLocaleString(locale)} {hint}
                </option>
              );
            })}
            {active && !nativePreset && !desktopSkill && (
              <option value="custom">{uiText(locale, '自定义来伤', 'Custom Hit', '自訂來傷')}</option>
            )}
          </select>
        </label>
        {nativePreset?.dataSource === 'reference-profile' && (
          <p
            data-testid="config-reference-preset-notice"
            className="rounded border border-[#303852] bg-[#161c2c] px-2 py-1 text-[11px] leading-relaxed text-zinc-300"
          >
            {uiText(
              locale,
              '参考压测模板（非上游数据表内置技能），默认不附加抗性穿透或物理碾压；可在下方手动输入自定义穿透。',
              'Reference stress-test profile (outside the upstream boss skill table). Default penetration and overwhelm are 0%; enter custom values below if needed.',
              '參考壓測範本（非上游資料表內建技能），預設不附加抗性穿透或物理壓制；可在下方手動輸入自訂穿透。',
            )}
          </p>
        )}
        <label className="flex min-w-0 flex-wrap items-center justify-between gap-1">
          {uiText(locale, '受击类型', 'Hit Category', '受擊類型')}
          <select
            data-testid="config-enemy-damage-type"
            className="pob-input min-w-0 max-w-full rounded px-1 py-1 disabled:opacity-70"
            value={activeCategory}
            disabled={Boolean(desktopSkill)}
            onChange={event => edit('enemyDamageType', event.target.value)}
          >
            {hitCategories.map(([value, cn, en, tw]) => (
              <option key={value} value={value}>{uiText(locale, cn, en, tw)}</option>
            ))}
            {activeCategory === 'DamageOverTime' && (
              <option value="DamageOverTime">{uiText(locale, '持续伤害', 'Damage Over Time', '持續傷害')}</option>
            )}
          </select>
        </label>
        {(['hit', 'pen'] as const).map(group => (
          <fieldset key={group} className="min-w-0">
            <legend className="mb-1">
              {group === 'hit'
                ? uiText(locale, '单次受击伤害', 'Incoming Hit Damage', '單次受擊傷害')
                : uiText(locale, '物理压制与抗性穿透 (%)', 'Physical Overwhelm & Resistance Penetration (%)', '物理壓制與抗性穿透 (%)')}
            </legend>
            <div className="grid grid-cols-5 gap-1">
              {hitTypes.map(([type, cn, tw, color]) => {
                const overwhelm = group === 'pen' && type === 'Physical';
                const key = group === 'hit' ? `enemy${type}Damage` as const
                  : type === 'Physical' ? 'enemyPhysicalOverwhelm' : `enemy${type}Pen` as const;
                return (
                  <label key={key} className={`min-w-0 text-center text-[10px] ${color}`}>
                    {uiText(locale, cn, type, tw)}
                    <input
                      data-testid={`config-enemy-${group}-${overwhelm ? 'overwhelm' : type.toLowerCase()}`}
                      type="number"
                      min={0}
                      step="any"
                      placeholder={uiText(locale, '默认', 'Auto', '預設')}
                      value={String(group === 'hit' && activeNativeDamage ? activeNativeDamage[type] : raw[key] ?? '')}
                      onChange={event => edit(key, event.target.value === '' ? '' : Math.max(0, event.target.valueAsNumber))}
                      className="pob-input block w-full min-w-0 rounded py-1 text-center font-mono text-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                    />
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}
        {active && (
          <button type="button" data-testid="config-enemy-hit-reset" onClick={reset}
            className="cursor-pointer rounded border border-[#303852] px-2 py-1 hover:text-amber-200">
            {uiText(locale, '重置受击设置', 'Reset Incoming Hit', '重設受擊設定')}
          </button>
        )}
      </div>
    </details>
  );
}

export function ConfigTab() {
  const { locale, build, calc, updateConfig, setBuildMeta, transformBuild } = useWebPobStore();
  const [relevantOnly, setRelevantOnly] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  const cfg = build.config;
  const raw = cfg.rawInputs ?? {};
  const stationarySeconds = typeof raw.multiplierStationarySeconds === 'number' && Number.isFinite(raw.multiplierStationarySeconds)
    ? raw.multiplierStationarySeconds
    : (raw.conditionStationary ? 1 : 0);
  const hasPoe2V1Resources = build.game === 'poe2' && (
    Number.parseInt(build.tree.treeVersion, 10) >= 1 ||
    cfg.stance !== undefined || cfg.conditionSurrounded !== undefined ||
    cfg.conditionInStealth !== undefined || cfg.valour !== undefined ||
    cfg.glory !== undefined || cfg.darkness !== undefined
  );
  const poe2Controls = build.game === 'poe2' ? [
    ...(hasPoe2V1Resources ? [poe2StanceLabel, ...poe2StateControls, ...poe2ResourceControls] : []),
    ...poe2RawStateControls,
    poe2BuriedBladesLabel,
  ] : [];
  const visiblePoe2Controls = new Set(poe2Controls
    .filter(labels => matchesConfigSearchQuery([...labels, ...configOptionKeywords(labels[0])], searchQuery))
    .map(([key]) => key));
  const showPoe2V1Controls = visiblePoe2Controls.size > 0;
  const martialArtist = martialArtistControls(build);
  const spirit = spiritAndChargeControls(build);
  const spiritRows = useMemo(() => buildSpiritSkillRows(build, calc), [build, calc]);
  const relevance = useMemo(
    () => analyzeConfigRelevance(build, calc, { relevantOnly, searchQuery, spiritRows }),
    [build, calc, relevantOnly, searchQuery, spiritRows],
  );

  const isVisible = (id: string) => Boolean(relevance.byId[id]?.visible);
  const renderOptions = (id: keyof typeof configOptions) =>
    configOptions[id].map(([value, cn, en, tw]) => (
      <option key={value} value={value}>{uiText(locale, cn, en, tw)}</option>
    ));
  const controlLabel = (id: string) => {
    const control = relevance.byId[id]!;
    return uiText(locale, control.labelZhCn, control.labelEn, control.labelZhTw);
  };
  const criticalWeakness = relevance.byId.enemyCriticalWeakness;
  const criticalWeaknessLabel = criticalWeakness
    ? uiText(locale, criticalWeakness.labelZhCn, criticalWeakness.labelEn, criticalWeakness.labelZhTw)
    : '';
  const setRawBool = (key: string, value: boolean) => {
    transformBuild((cur) => applyRawConfigInput(cur, key, value));
  };
  const setRawNum = (key: string, value: number) => {
    transformBuild((cur) => applyRawConfigInput(cur, key, value));
  };
  const setRawCount = (key: keyof typeof poe2ConfigCounts, value: number | undefined) => {
    if (value !== undefined) {
      setRawNum(key, value);
      return;
    }
    transformBuild((cur) => {
      const rawInputs = { ...cur.config.rawInputs };
      delete rawInputs[key];
      return { ...cur, config: { ...cur.config, rawInputs } };
    });
  };
  const setRawFlag = (key: 'parryActive' | 'conditionHitMeleeRecently', checked: boolean) => {
    const rawInputs = { ...raw };
    if (checked) rawInputs[key] = true;
    else delete rawInputs[key];
    updateConfig({ rawInputs });
  };

  const spiritMax = calc?.defence?.spirit ?? 0;
  const spiritReserved = getDemandedSpirit(calc, spiritRows);
  const spiritFree = calc?.defence?.spiritUnreserved ?? spiritMax - spiritReserved;
  const spiritOver = spiritFree < 0;
  const spiritPct =
    spiritMax > 0
      ? Math.min(100, Math.max(0, (spiritReserved / spiritMax) * 100))
      : spiritReserved > 0
        ? 100
        : 0;

  const configContext = { game: build.game, treeVersion: build.tree?.treeVersion };
  const setResonance = (value: number | undefined) => updateConfig(trinity.writeEdit(cfg, value, configContext));
  const spiritInputs = {
    trinity: {
      key: trinity.canonicalRawKey,
      min: trinity.min,
      max: trinity.max,
      step: 1,
      fallback: trinity.defaultValue,
      label: [trinity.labels.zhCn, trinity.labels.en, trinity.labels.zhTw],
    },
    winddancer: {
      key: 'windDancerStacks',
      min: 0,
      max: 6,
      step: 1,
      fallback: 0,
      label: ['层数', 'Stages', '層數'],
    },
    scavengedplating: {
      key: 'scavengedPlatingStacks',
      min: 0,
      max: 12,
      step: 1,
      fallback: 0,
      label: ['层数', 'Stacks', '層數'],
    },
    demonform: {
      key: 'demonFormStacks',
      min: 0,
      max: 99,
      step: 1,
      fallback: poe2ConfigCounts.demonFormStacks.fallback,
      label: ['层数', 'Stacks', '層數'],
    },
  } as const;

  const visibleSpiritRows = spiritRows.filter((row) =>
    isVisible(`spirit:${row.groupId}:${row.instanceId}`),
  );
  const showSpiritSection =
    build.game === 'poe2' &&
    (spirit.visible || spiritRows.length > 0) &&
    (visibleSpiritRows.length > 0 || (!searchQuery.trim() && spirit.visible));

  const showMartialSection =
    martialArtist.visible &&
    (isVisible('haveMountainsTeachings') ||
      isVisible('hollowFormChannelDps') ||
      isVisible('hollowBellsTriggerDps'));

  const allyPresenceState = useMemo(
    () => resolveAllyPresenceUiState(build, calc),
    [build, calc],
  );
  const showCombatSection = relevance.sections.combat.visible;
  const showEnemyHit = matchesConfigSearchQuery([
    'enemy incoming hit damage boss skill preset simulation penetration overwhelm shaper sirus maven',
    '敌人 受击 来伤 伤害 首领技能模拟 预设 穿透 压制 塑界者 希鲁斯 释界',
    ...ENEMY_HIT_RAW_INPUT_KEYS,
    ...hitCategories.flat(),
    ...hitTypes.flatMap(([type, cn, tw]) => [type, cn, tw]),
    ...getBossSkillPresetsForGame(build.game).flatMap(({ name }) => [name.en, name.zh, name.zhTw ?? '']),
  ], searchQuery);
  const showEnemySection = relevance.sections.enemy.visible || showEnemyHit;
  const showBuffsSection = relevance.sections.buffsAndAilments.visible;
  const showCustomSection = relevance.sections.custom.visible;

  const poe1SpectrePresence = useMemo(() => hasRaiseSpectreGem(build), [build]);
  const poe1SpectreStates = useMemo(() => getEffectivePoe1SpectreBuffStates(build), [build]);
  const showPoe1SpectreBuffsSection = useMemo(() => {
    if (build.game !== 'poe1') return false;
    const isRelevant =
      poe1SpectrePresence.hasAny ||
      poe1SpectreStates.enabledIds.length > 0 ||
      poe1SpectreStates.mutedIds.length > 0 ||
      !poe1SpectreStates.masterEnabled;
    if (searchQuery.trim()) {
      return matchesConfigSearchQuery(
        [
          'Raise Spectre',
          'Support Spectre Buffs',
          'Perfect Naval Officer',
          'Perfect Warlord',
          'Precision',
          'Vitality',
          'Determination',
          'Grace',
          'Haste',
          'Wrath',
          'Zealotry',
          'Discipline',
          'Onslaught',
          '灵体',
          '召唤灵体',
          '幽魂',
          '完美海军军官',
          '完美督军',
          '光环',
          '精准',
          '活力',
        ],
        searchQuery,
      );
    }
    return !relevantOnly || isRelevant;
  }, [build.game, poe1SpectrePresence.hasAny, poe1SpectreStates, relevantOnly, searchQuery]);

  const poe1AgPresence = useMemo(() => hasAnimateGuardianGem(build), [build]);
  const poe1AgState = useMemo(() => getEffectivePoe1AnimateGuardianState(build), [build]);
  const showPoe1AnimateGuardianSection = useMemo(() => {
    if (build.game !== 'poe1') return false;
    const isRelevant =
      poe1AgPresence.hasAny ||
      poe1AgState.activePresetIds.length > 0 ||
      Boolean(poe1AgState.boundItemSetId) ||
      !poe1AgState.masterEnabled;
    if (searchQuery.trim()) {
      return matchesConfigSearchQuery(
        [
          'Animate Guardian',
          'AG',
          'Kingmaker',
          'Crown of the Tyrant',
          'Garb of the Ephemeral',
          'Dying Breath',
          'Leer Cast',
          'Legacy of Fury',
          'Sign of the Sin Eater',
          'Asenath',
          'Windscream',
          'Fortification',
          'Culling Strike',
          'Scorch',
          'Intimidate',
          'Unnerve',
          'Exposure',
          '幻化守卫',
          '幻化守衛',
          '王者之刃',
          '暴君王冠',
          '无常法袍',
          '无常法衣',
          '幽魂之息',
          '垂死之息',
          '共鸣之面',
          '邪眼之冠',
          '愤恨遗产',
          '狂怒遗产',
          '威吓',
          '惊恐',
          '曝露',
        ],
        searchQuery,
      );
    }
    return !relevantOnly || isRelevant;
  }, [build.game, poe1AgPresence.hasAny, poe1AgState, relevantOnly, searchQuery]);

  const visiblePanels = Number(showPoe1SpectreBuffsSection) + Number(showPoe1AnimateGuardianSection) + Number(showEnemyHit);
  const visibleCount = relevance.visibleCount + visiblePoe2Controls.size + visiblePanels;
  const relevantCount = relevance.relevantCount + poe2Controls.length + visiblePanels;
  const totalCount = relevance.totalCount + poe2Controls.length + (build.game === 'poe1' ? 2 : 0) + 1;
  const countSummaryText = searchQuery.trim()
    ? uiText(
        locale,
        `显示 ${visibleCount} / ${totalCount} 项配置`,
        `Showing ${visibleCount} / ${totalCount} controls`,
        `顯示 ${visibleCount} / ${totalCount} 項設定`,
      )
    : relevantOnly
      ? uiText(
          locale,
          `显示 ${relevantCount} / ${totalCount} 项相关配置`,
          `Showing ${relevantCount} / ${totalCount} relevant`,
          `顯示 ${relevantCount} / ${totalCount} 項相關設定`,
        )
      : uiText(
          locale,
          `显示全部 ${totalCount} 项配置`,
          `Showing all ${totalCount} controls`,
          `顯示全部 ${totalCount} 項設定`,
        );

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden p-3 sm:p-5 space-y-4 max-w-5xl">
      <h2 className="text-base font-bold text-amber-200">{t(locale, 'config.title')}</h2>

      {/* Smart Filter & Trilingual Quick Search Toolbar */}
      <div
        data-testid="config-filter-toolbar"
        className="rounded-lg border border-[#2a3147] bg-[#0e121d] px-3 py-2.5 shadow-sm"
      >
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label={uiText(locale, '配置筛选模式', 'Config filter mode', '設定篩選模式')}
              className="inline-flex max-w-full flex-wrap items-center rounded-md border border-[#303852] bg-[#141928] p-0.5 text-xs"
            >
              <button
                type="button"
                data-testid="config-relevant-toggle"
                aria-pressed={relevantOnly}
                onClick={() => setRelevantOnly(true)}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  relevantOnly
                    ? 'bg-amber-500/25 text-amber-200 border border-amber-400/50'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                <Filter className="h-3 w-3 shrink-0" aria-hidden="true" />
                {uiText(locale, '仅显示相关', 'Relevant Only', '僅顯示相關')}
              </button>
              <button
                type="button"
                data-testid="config-show-all-toggle"
                aria-pressed={!relevantOnly}
                onClick={() => setRelevantOnly(false)}
                className={`rounded px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  !relevantOnly
                    ? 'bg-sky-500/20 text-sky-200 border border-sky-400/50'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                {uiText(locale, '显示全部', 'Show All', '顯示全部')}
              </button>
            </div>

            <span
              data-testid="config-relevant-count"
              data-visible-count={visibleCount}
              data-relevant-count={relevantCount}
              data-total-count={totalCount}
              className="rounded border border-amber-500/25 bg-amber-950/20 px-2 py-0.5 text-[11px] font-mono text-amber-200/90"
            >
              {countSummaryText}
            </span>
          </div>

          <div className="relative min-w-0 flex-1 basis-52 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
              aria-hidden="true"
            />
            <input
              type="text"
              data-testid="config-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label={uiText(locale, '搜索配置项', 'Search config', '搜尋設定項')}
              placeholder={uiText(
                locale,
                '搜索配置项 (支持简繁中 / EN)...',
                'Search config (EN / 中文)...',
                '搜尋設定項 (支援繁簡中 / EN)...',
              )}
              className="pob-input w-full min-w-0 max-w-full rounded py-1.5 pl-8 pr-7 text-xs"
            />
            {searchQuery && (
              <button
                type="button"
                data-testid="config-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label={uiText(locale, '清空搜索', 'Clear search', '清除搜尋')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      {visibleCount === 0 && (
        <div
          data-testid="config-empty-state"
          className="pob-panel rounded-lg p-6 text-center text-xs text-zinc-400 space-y-2"
        >
          <p>
            {uiText(
              locale,
              '未找到匹配当前筛选条件的配置项。',
              'No configuration controls match the current filter.',
              '找不到符合目前篩選條件的設定項。',
            )}
          </p>
          {relevantOnly && (
            <button
              type="button"
              onClick={() => setRelevantOnly(false)}
              className="rounded border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-amber-200 hover:bg-amber-500/25 cursor-pointer"
            >
              {uiText(locale, '切换为显示全部配置', 'Show All Controls', '切換為顯示全部設定')}
            </button>
          )}
        </div>
      )}

      {showSpiritSection && (
        <section
          className="pob-panel min-w-0 max-w-full rounded-lg p-4 space-y-3 text-xs"
          aria-label={uiText(
            locale,
            '精魂与充能技能配置',
            'Spirit & Charge Skill Mechanics',
            '精魂與充能技能設定',
          )}
        >
          <h3 className="break-words font-bold text-amber-300 border-b border-[#242a3c] pb-1.5">
            {uiText(
              locale,
              '精魂与充能技能配置',
              'Spirit & Charge Skill Mechanics',
              '精魂與充能技能設定',
            )}
          </h3>
          <div
            className={`min-w-0 space-y-2 rounded border p-3 ${
              spiritOver
                ? 'border-rose-500/40 bg-rose-950/20 text-rose-200'
                : 'border-amber-500/30 bg-amber-950/10 text-amber-200'
            }`}
            data-spirit-budget=""
          >
            <div className="flex min-w-0 flex-wrap justify-between gap-2 font-mono">
              <span>
                {uiText(locale, '精魂保留', 'Spirit Reserved', '精魂保留')} {spiritReserved} / {spiritMax}
              </span>
              <span>
                {uiText(locale, '可用', 'Free', '可用')} {spiritFree}
              </span>
            </div>
            <div
              role="meter"
              aria-label={uiText(locale, '精魂保留比例', 'Spirit reservation', '精魂保留比例')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={spiritPct}
              aria-valuetext={`${spiritReserved} / ${spiritMax}`}
              className="h-2 w-full overflow-hidden rounded-full bg-[#0a0c12]"
            >
              <div
                className={`h-full ${spiritOver ? 'bg-rose-500' : 'bg-amber-500'}`}
                style={{ width: `${spiritPct}%` }}
              />
            </div>
          </div>
          {spiritOver && (
            <p
              role="status"
              className="min-w-0 break-words rounded border border-rose-500/40 bg-rose-950/20 p-3 leading-relaxed text-rose-200"
            >
              {uiText(
                locale,
                `已保留 ${spiritReserved} 精魂，超过上限 ${spiritMax}，还需 ${Math.abs(spiritFree)} 精魂。角色导入默认开启所有已插槽技能；请在下方取消勾选实际未使用的精魂增益。`,
                `Reserved Spirit (${spiritReserved}) exceeds maximum Spirit (${spiritMax}) by ${Math.abs(spiritFree)}. Character imports enable all socketed skills by default; uncheck unused Spirit buffs below.`,
                `已保留 ${spiritReserved} 精魂，超過上限 ${spiritMax}，還需 ${Math.abs(spiritFree)} 精魂。角色匯入預設開啟所有已插槽技能；請在下方取消勾選實際未使用的精魂增益。`,
              )}
            </p>
          )}
          {visibleSpiritRows.map((row) => {
            const key = row.specialKey;
            const input =
              key && key in spiritInputs ? spiritInputs[key as keyof typeof spiritInputs] : undefined;
            const inputValue = key === 'trinity' ? trinity.resolve(cfg, configContext).value
              : input?.key === 'demonFormStacks' ? readConfigCount(raw.demonFormStacks) ?? ''
              : input && Number(raw[input.key] ?? input.fallback);
            return (
              <div
                key={`${row.groupId}:${row.instanceId}`}
                className="min-w-0 max-w-full space-y-2"
                data-spirit-skill={row.instanceId}
              >
                <label className="flex min-w-0 flex-wrap items-start gap-2 leading-relaxed">
                  <input
                    type="checkbox"
                    checked={row.active}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      transformBuild((cur) =>
                        applyGenericSpiritSkillToggle(cur, row.groupId, row.instanceId, enabled),
                      );
                    }}
                    className="mt-1 shrink-0"
                  />
                  <span className="min-w-0 flex-1 basis-40 break-words">
                    {key ? controlLabel(`spirit:${row.groupId}:${row.instanceId}`) : localizeText(row.skillName, locale)}
                    {row.count > 1 && <span className="ml-1 font-mono">×{row.count}</span>}
                    {row.supportSpirit > 0 && (
                      <span className="ml-1 text-[10px] text-zinc-400">
                        {uiText(
                          locale,
                          `辅助 +${row.supportSpirit} 精魂`,
                          `Supports +${row.supportSpirit} Spirit`,
                          `輔助 +${row.supportSpirit} 精魂`,
                        )}
                      </span>
                    )}
                  </span>
                  <span
                    className={`ml-auto max-w-full break-words rounded border border-current/20 px-1.5 py-0.5 text-[10px] font-mono ${
                      row.active && row.activeInWeaponSet && !row.inactiveReason
                        ? 'text-amber-200'
                        : 'text-zinc-400'
                    }`}
                  >
                    {spiritSkillStatus(row, locale)}
                  </span>
                </label>
                {input && (
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <label className="flex min-w-0 flex-wrap items-center gap-2">
                      <span>{uiText(locale, input.label[0], input.label[1], input.label[2])}</span>
                      <input
                        type="number"
                        data-testid={`config-${input.key}`}
                        className="w-20 min-w-0 max-w-full rounded border border-[#343b54] bg-[#121725] px-2 py-1"
                        min={input.min}
                        max={input.max}
                        step={input.step}
                        placeholder={input.key === 'demonFormStacks' ? String(input.fallback) : undefined}
                        value={inputValue}
                        onChange={(e) => {
                          if (key === 'trinity') {
                            setResonance(trinity.parseValue(e.target.value));
                            return;
                          }
                          if (input.key === 'demonFormStacks' && e.target.value === '') {
                            setRawCount(input.key, undefined);
                            return;
                          }
                          const value = Math.min(
                            input.max,
                            Math.max(input.min, Math.round(Number(e.target.value) || input.min)),
                          );
                          setRawNum(input.key, value);
                        }}
                      />
                    </label>
                    {key === 'trinity' && (
                      <div className="flex flex-wrap gap-1">
                        {[trinity.min, 250, trinity.max].map(value => (
                          <button key={value} type="button" data-testid={`config-resonance-preset-${value}`}
                            aria-pressed={inputValue === value} onClick={() => setResonance(value)}
                            className="pob-input rounded px-2 py-1 font-mono tabular-nums hover:text-amber-200 aria-pressed:border-amber-400/60 aria-pressed:text-amber-200">
                            {value}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {key === 'trinity' && row.active && inputValue === 0 && (
                  <p className="text-[11px] text-zinc-400">
                    {uiText(locale, '选择 300 可设为满共鸣。', 'Select 300 for maximum Resonance.', '選擇 300 可設為滿共鳴。')}
                  </p>
                )}
                {key === 'elementalconflux' && (
                  <label className="flex min-w-0 flex-wrap items-center gap-2">
                    <span>{uiText(locale, '汇流元素', 'Conflux Element', '匯流元素')}</span>
                    <select
                      className="min-w-0 max-w-full rounded border border-[#343b54] bg-[#121725] px-2 py-1"
                      value={Number(cfg.rawInputs?.elementalConfluxElement ?? 1)}
                      onChange={(e) => {
                        const value = Number(e.target.value);
                        transformBuild((cur) => applyRawConfigInput(cur, 'elementalConfluxElement', value));
                      }}
                    >
                      {renderOptions('elementalconflux')}
                    </select>
                  </label>
                )}
              </div>
            );
          })}
        </section>
      )}

      {showMartialSection && (
        <section className="pob-panel min-w-0 rounded-lg p-4 space-y-3 text-xs">
          <h3 className="font-bold text-amber-300 border-b border-[#242a3c] pb-1.5">
            {uiText(
              locale,
              '武圣实战机制',
              'Martial Artist Combat Mechanics',
              '武聖實戰機制',
            )}
          </h3>
          {martialArtist.mountain && isVisible('haveMountainsTeachings') && (
            <label
              className={`flex min-w-0 flex-wrap items-start gap-2 leading-relaxed ${
                martialArtist.mountainReady ? '' : 'opacity-60 cursor-not-allowed'
              }`}
            >
              <input
                type="checkbox"
                checked={martialArtist.mountainReady && Boolean(cfg.haveMountainsTeachings)}
                disabled={!martialArtist.mountainReady}
                onChange={(e) => updateConfig({ haveMountainsTeachings: e.target.checked })}
                className="accent-amber-500 shrink-0 mt-0.5"
              />
              <span className="min-w-0 flex-1 basis-48 break-words">
                {uiText(
                  locale,
                  '山之教诲生效（攻击 +15% 总增 / 眩晕门槛 +50% 总增）',
                  "Have Mountain's Teachings (+15% more Attack Dmg, +50% more Stun Threshold)",
                  '山之教誨生效（攻擊 +15% 更多 / 暈眩門檻 +50% 更多）',
                )}
              </span>
              {!martialArtist.mountainReady && (
                <span className="max-w-full rounded border border-amber-500/30 bg-zinc-800 px-2 py-0.5 text-amber-300 break-words">
                  {uiText(
                    locale,
                    '需先点出升华【高山之道】',
                    'Requires Way of the Mountain',
                    '需先點出昇華【高山之道】',
                  )}
                </span>
              )}
            </label>
          )}
          {martialArtist.form && isVisible('hollowFormChannelDps') && (
            <label
              className={`flex min-w-0 flex-wrap items-start gap-2 leading-relaxed ${
                martialArtist.formReady ? '' : 'opacity-60 cursor-not-allowed'
              }`}
            >
              <input
                type="checkbox"
                checked={martialArtist.formReady && Boolean(cfg.hollowFormChannelDps)}
                disabled={!martialArtist.formReady}
                onChange={(e) => updateConfig({ hollowFormChannelDps: e.target.checked })}
                className="accent-amber-500 shrink-0 mt-0.5"
              />
              <span className="min-w-0 flex-1 basis-48 break-words">
                {controlLabel('hollowFormChannelDps')}
              </span>
              {!martialArtist.formReady && (
                <span className="max-w-full rounded border border-amber-500/30 bg-zinc-800 px-2 py-0.5 text-amber-300 break-words">
                  {uiText(
                    locale,
                    '需启用技能【虚空魅影】',
                    'Requires Hollow Form skill',
                    '需啟用技能【空無型態】',
                  )}
                </span>
              )}
            </label>
          )}
          {martialArtist.bells && isVisible('hollowBellsTriggerDps') && (
            <label
              className={`flex min-w-0 flex-wrap items-start gap-2 leading-relaxed ${
                martialArtist.bellsReady ? '' : 'opacity-60 cursor-not-allowed'
              }`}
            >
              <input
                type="checkbox"
                checked={martialArtist.bellsReady && Boolean(cfg.hollowBellsTriggerDps)}
                disabled={!martialArtist.bellsReady}
                onChange={(e) => updateConfig({ hollowBellsTriggerDps: e.target.checked })}
                className="accent-amber-500 shrink-0 mt-0.5"
              />
              <span className="min-w-0 flex-1 basis-48 break-words">
                {uiText(
                  locale,
                  '虚空钟灵 / 虚空和鸣：按产钟间隔与 0.5s 暴击冷却计算持续触发 DPS',
                  'Hollow Focus & Resonance: Sustained Bell Spawn & 0.5s Crit Trigger DPS',
                  '空無專注 / 空無共鳴：按產鐘間隔與 0.5 秒暴擊冷卻計算持續觸發 DPS',
                )}
              </span>
              {!martialArtist.bellsReady && (
                <span className="max-w-full rounded border border-amber-500/30 bg-zinc-800 px-2 py-0.5 text-amber-300 break-words">
                  {uiText(
                    locale,
                    '需启用【虚空钟灵 / 虚空和鸣】',
                    'Requires Hollow Focus / Resonance',
                    '需啟用【空無專注 / 空無共鳴】',
                  )}
                </span>
              )}
            </label>
          )}
          <p className="text-zinc-400 leading-relaxed">
            {uiText(
              locale,
              '保持未勾选时，对齐桌面 PoB 2 的单段基准。启用后可模拟幻影并行施放与钟灵持续触发；配合技能段数设置计算完整多段连击。',
              "Leave unchecked to match desktop PoB 2's single-hit baseline. Enable to model sustained illusion casts and bell triggers; set skill Hits for the full multi-strike sequence.",
              '保持未勾選時，對齊桌面 PoB 2 的單段基準。啟用後可模擬空無型態的幻影並行施放與空無專注 / 空無共鳴持續觸發；配合技能段數設定計算迴旋擊的完整多段連擊。',
            )}
          </p>
        </section>
      )}

      {(showPoe2V1Controls || isVisible('guardAmount') || isVisible('reservedNightguard')) && (
        <section className="pob-panel min-w-0 rounded-lg p-4 space-y-3 text-xs" data-testid="config-poe2-stances-resources">
          <h3 className="font-bold text-amber-300 border-b border-[#242a3c] pb-1.5 break-words">
            {uiText(locale, '姿态与战斗资源', 'Stance & Combat Resources', '姿態與戰鬥資源')}
          </h3>
          <div className="grid min-w-0 grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-3">
            {isVisible('guardAmount') && (
              <label className="flex min-w-0 items-center justify-between gap-2" title={uiText(locale,
                '护卫在能量护盾与生命之前吸收击中伤害；填入当前护卫数值（上限为最大生命或能量护盾的 200%）。',
                'Guard absorbs damage from Hits before your Energy Shield and Life. Enter the amount of your current Guard buff.',
                '防衛在能量護盾與生命之前吸收擊中傷害；填入當前防衛數值（上限為最大生命或能量護盾的 200%）。')}>
                <span className="min-w-0 break-words">{uiText(locale, '护卫', 'Guard', '防衛')}</span>
                <input type="number" min={0} step={1} data-testid="config-guardAmount"
                  value={cfg.guardAmount ?? (typeof raw.guardAmount === 'number' ? raw.guardAmount : 0)}
                  onChange={e => {
                    const next = nonNegativeInteger(e.target.value);
                    const rawInputs = { ...raw };
                    if (next > 0) rawInputs.guardAmount = next;
                    else delete rawInputs.guardAmount;
                    updateConfig({ guardAmount: next > 0 ? next : undefined, rawInputs });
                  }}
                  className="pob-input w-20 min-w-0 shrink-0 rounded px-2 py-1 text-center font-mono" />
              </label>
            )}
            {isVisible('reservedNightguard') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{uiText(locale, '已预留夜卫', 'Reserved Nightguard', '已預留夜衛')}</span>
                <input type="number" min={0} step={1} data-testid="config-reserved-nightguard"
                  value={cfg.reservedNightguard ?? (typeof raw.reservedNightguard === 'number' ? raw.reservedNightguard : typeof raw.reservedDarkness === 'number' ? raw.reservedDarkness : 0)}
                  onChange={e => {
                    const next = nonNegativeInteger(e.target.value);
                    const rawInputs = { ...raw };
                    delete rawInputs.reservedNightguard;
                    delete rawInputs.reservedDarkness;
                    updateConfig({ reservedNightguard: next, rawInputs });
                  }}
                  className="pob-input w-20 min-w-0 shrink-0 rounded px-2 py-1 text-center font-mono" />
              </label>
            )}
            {visiblePoe2Controls.has('stance') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{uiText(locale, poe2StanceLabel[1], poe2StanceLabel[2], poe2StanceLabel[3])}</span>
                <select
                  data-testid="config-stance"
                  value={cfg.stance ?? 'None'}
                  onChange={e => updateConfig({ stance: e.target.value as NonNullable<BuildConfig['stance']> })}
                  className="pob-input min-w-0 max-w-[60%] rounded px-2 py-1 text-xs"
                >
                  {renderOptions('stance')}
                </select>
              </label>
            )}
            {poe2StateControls.filter(([key]) => visiblePoe2Controls.has(key)).map(([key, zh, en, zhTw]) => (
              <label key={key} className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input type="checkbox" data-testid={`config-${key}`} checked={Boolean(cfg[key])}
                  onChange={e => updateConfig({ [key]: e.target.checked })}
                  className="accent-amber-400 shrink-0" />
                <span className="min-w-0 break-words">{uiText(locale, zh, en, zhTw)}</span>
              </label>
            ))}
            {poe2RawStateControls.filter(([key]) => visiblePoe2Controls.has(key)).map(([key, zh, en, zhTw]) => (
              <label key={key} className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input type="checkbox" data-testid={`config-${key}`} checked={Boolean(raw[key])}
                  onChange={e => updateConfig({ rawInputs: { ...(cfg.rawInputs ?? {}), [key]: e.target.checked } })}
                  className="accent-amber-400 shrink-0" />
                <span className="min-w-0 break-words">{uiText(locale, zh, en, zhTw)}</span>
              </label>
            ))}
            {visiblePoe2Controls.has('multiplierBuriedBladesInPresence') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{uiText(locale, poe2BuriedBladesLabel[1], poe2BuriedBladesLabel[2], poe2BuriedBladesLabel[3])}</span>
                <input type="number" min={0} step={1} data-testid="config-multiplierBuriedBladesInPresence"
                  value={nonNegativeInteger(raw.multiplierBuriedBladesInPresence ?? 0)}
                  onChange={e => updateConfig({ rawInputs: { ...(cfg.rawInputs ?? {}), multiplierBuriedBladesInPresence: nonNegativeInteger(e.target.value) } })}
                  className="pob-input w-20 min-w-0 shrink-0 rounded px-2 py-1 text-center font-mono" />
              </label>
            )}
            {poe2ResourceControls.filter(([key]) => visiblePoe2Controls.has(key)).map(([key, zh, en, zhTw]) => (
              <label key={key} className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{uiText(locale, zh, en, zhTw)}</span>
                <input type="number" min={0} step={1} data-testid={`config-${key}`}
                  value={cfg[key] ?? 0}
                  onChange={e => {
                    const value = Number(e.target.value);
                    updateConfig({ [key]: Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0 });
                  }}
                  className="pob-input w-20 min-w-0 shrink-0 rounded px-2 py-1 text-center font-mono" />
              </label>
            ))}
          </div>
        </section>
      )}

      {(showCombatSection || showEnemySection) && (
        <div className="grid min-w-0 grid-cols-1 md:grid-cols-2 gap-4">
          {/* Combat & Charges */}
          {showCombatSection && (
            <div className="pob-panel min-w-0 rounded-lg p-4 space-y-3 text-xs">
              <h3 className="font-bold text-amber-300 border-b border-[#242a3c] pb-1.5">
                {t(locale, 'config.combat')}
              </h3>

              {isVisible('conditionHitMeleeRecently') && (
                <label className="flex min-w-0 items-start gap-2 cursor-pointer">
                  <input type="checkbox" data-testid="config-conditionHitMeleeRecently"
                    checked={raw.conditionHitMeleeRecently === true}
                    onChange={e => setRawFlag('conditionHitMeleeRecently', e.target.checked)}
                    className="mt-0.5 shrink-0 accent-amber-500" />
                  <span className="min-w-0 break-words">{controlLabel('conditionHitMeleeRecently')}</span>
                </label>
              )}

              {isVisible('powerCharges') && (
                <label className="flex min-w-0 items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={cfg.usePowerCharges}
                      onChange={(e) => updateConfig({ usePowerCharges: e.target.checked })}
                      className="accent-amber-500 shrink-0"
                    />
                    <span className="min-w-0 break-words">{t(locale, 'config.powerCharges')}</span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={15}
                    value={cfg.powerCharges}
                    onChange={(e) => updateConfig({ powerCharges: Number(e.target.value) || 0 })}
                    className="pob-input rounded w-16 shrink-0 px-2 py-1 text-center font-mono"
                  />
                </label>
              )}

              {isVisible('frenzyCharges') && (
                <label className="flex min-w-0 items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={cfg.useFrenzyCharges}
                      onChange={(e) => updateConfig({ useFrenzyCharges: e.target.checked })}
                      className="accent-amber-500 shrink-0"
                    />
                    <span className="min-w-0 break-words">{t(locale, 'config.frenzyCharges')}</span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={15}
                    value={cfg.frenzyCharges}
                    onChange={(e) => updateConfig({ frenzyCharges: Number(e.target.value) || 0 })}
                    className="pob-input rounded w-16 shrink-0 px-2 py-1 text-center font-mono"
                  />
                </label>
              )}

              {isVisible('enduranceCharges') && (
                <label className="flex min-w-0 items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={cfg.useEnduranceCharges}
                      onChange={(e) => updateConfig({ useEnduranceCharges: e.target.checked })}
                      className="accent-amber-500 shrink-0"
                    />
                    <span className="min-w-0 break-words">{t(locale, 'config.enduranceCharges')}</span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={15}
                    value={cfg.enduranceCharges}
                    onChange={(e) => updateConfig({ enduranceCharges: Number(e.target.value) || 0 })}
                    className="pob-input rounded w-16 shrink-0 px-2 py-1 text-center font-mono"
                  />
                </label>
              )}

              {isVisible('onslaught') && (
                <label className="flex min-w-0 items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    checked={cfg.onslaught}
                    onChange={(e) => updateConfig({ onslaught: e.target.checked })}
                    className="accent-amber-500 shrink-0"
                  />
                  <span className="min-w-0 break-words">{t(locale, 'config.onslaught')}</span>
                </label>
              )}

              {isVisible('enemyShocked') && (
                <label className="flex min-w-0 items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={cfg.enemyShocked}
                      onChange={(e) => updateConfig({ enemyShocked: e.target.checked })}
                      className="accent-amber-500 shrink-0"
                    />
                    <span className="min-w-0 break-words">{t(locale, 'config.enemyShocked')}</span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={cfg.shockValue}
                    onChange={(e) => updateConfig({ shockValue: Number(e.target.value) || 0 })}
                    className="pob-input rounded w-16 shrink-0 px-2 py-1 text-center font-mono"
                  />
                </label>
              )}

              {isVisible('rage') && (
                <label className="flex min-w-0 items-center justify-between gap-2 pt-1">
                  <span className="min-w-0 break-words text-orange-300">
                    {uiText(
                      locale,
                      '怒火层数（每层 +1% 攻击总增）',
                      'Rage Stacks (1% more Attack Dmg each)',
                      '盛怒層數（每層 +1% 更多攻擊傷害）',
                    )}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={cfg.rage ?? 0}
                    onChange={(e) =>
                      updateConfig({ rage: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })
                    }
                    className="pob-input rounded w-16 shrink-0 px-2 py-1 text-center font-mono"
                  />
                </label>
              )}

              {isVisible('fortified') && (
                <label className="flex min-w-0 items-center justify-between gap-2 pt-1">
                  <span className="flex min-w-0 items-center gap-2 text-amber-200">
                    <input
                      type="checkbox"
                      checked={Boolean(cfg.fortified)}
                      onChange={(e) =>
                        updateConfig({
                          fortified: e.target.checked,
                          fortificationStacks: cfg.fortificationStacks ?? 20,
                        })
                      }
                      className="accent-amber-500 shrink-0"
                    />
                    <span className="min-w-0 break-words">
                      {uiText(
                        locale,
                        '护体层数（每层 -1% 击中承伤）',
                        'Fortified (1% less Hit Dmg Taken / stack)',
                        '護體層數（每層 -1% 承受擊中傷害）',
                      )}
                    </span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={40}
                    value={cfg.fortificationStacks ?? 20}
                    onChange={(e) =>
                      updateConfig({
                        fortificationStacks: Math.max(0, Math.min(40, Number(e.target.value) || 0)),
                      })
                    }
                    className="pob-input rounded w-16 shrink-0 px-2 py-1 text-center font-mono"
                  />
                </label>
              )}

              {isVisible('allyInPresence') && (
                <div className="pt-2 border-t border-[#242a3c] space-y-1.5 min-w-0">
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <label className="flex min-w-0 items-center gap-2 cursor-pointer text-emerald-200">
                      <input
                        type="checkbox"
                        data-testid="config-ally-in-presence"
                        checked={allyPresenceState.checked}
                        onChange={(e) =>
                          transformBuild((cur) =>
                            toggleAllyInPresenceInBuild(cur, calc, e.target.checked),
                          )
                        }
                        className="accent-emerald-500 shrink-0"
                      />
                      <span className="min-w-0 break-words">
                        {uiText(
                          locale,
                          '友军在场（存在范围内有友军）',
                          'Ally in your Presence (Nearby Allies)',
                          '友軍在場（存在範圍內有友軍）',
                        )}
                      </span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 shrink-0 text-[11px] text-zinc-400">
                      <span className="whitespace-nowrap">
                        {uiText(locale, '在场友军数量', 'Nearby Allies', '在場友軍數量')}
                      </span>
                      <input
                        type="number"
                        data-testid="config-nearby-allies-count"
                        aria-label={uiText(locale, '在场友军数量', 'Nearby Allies', '在場友軍數量')}
                        min={0}
                        max={100}
                        step={1}
                        value={allyPresenceState.effectiveCount}
                        onChange={(e) =>
                          transformBuild((cur) => setNearbyAlliesCountInBuild(cur, e.target.value))
                        }
                        className="pob-input rounded w-16 shrink-0 px-2 py-1 text-center font-mono text-zinc-100"
                      />
                    </label>
                  </div>
                  {(allyPresenceState.isAutoActive ||
                    calc.allyPresence?.isAutoDefault ||
                    allyPresenceState.canResetToAuto) && (
                    <div className="pl-5 flex flex-wrap items-center gap-1.5 text-[11px]">
                      {(allyPresenceState.isAutoActive || calc.allyPresence?.isAutoDefault) && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                          {uiText(locale, '自动已开启', 'Auto ON', '自動已開啟')}
                          {allyPresenceState.autoSources.length > 0 && (
                            <span className="text-emerald-300/85 font-normal">
                              ·{' '}
                              {allyPresenceState.autoSources
                                .slice(0, 3)
                                .map((src) => localizeCleanText(src, locale))
                                .filter(Boolean)
                                .join(' / ')}
                            </span>
                          )}
                        </span>
                      )}
                      {allyPresenceState.canResetToAuto && (
                        <button
                          type="button"
                          data-testid="config-ally-reset-auto"
                          onClick={() =>
                            transformBuild((cur) => resetAllyInPresenceToAutoInBuild(cur))
                          }
                          className="rounded border border-sky-400/40 bg-sky-500/15 hover:bg-sky-500/25 px-2 py-0.5 text-[10px] font-semibold text-sky-200 cursor-pointer transition"
                        >
                          {uiText(locale, '恢复自动', 'Auto', '恢復自動')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {build.game === 'poe2' && isVisible('companionInPresence') && (
                <div className="pt-1.5 flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <label className="flex min-w-0 items-center gap-2 cursor-pointer text-cyan-200">
                    <input
                      type="checkbox"
                      data-testid="config-companion-in-presence"
                      checked={allyPresenceState.companionChecked}
                      onChange={(e) =>
                        transformBuild((cur) =>
                          toggleCompanionInPresenceInBuild(cur, e.target.checked),
                        )
                      }
                      className="accent-cyan-500 shrink-0"
                    />
                    <span className="min-w-0 break-words">
                      {uiText(
                        locale,
                        '伙伴在场（存在范围内有伙伴）',
                        'Companion in your Presence',
                        '夥伴在場（存在範圍內有夥伴／盟友）',
                      )}
                    </span>
                  </label>
                  {allyPresenceState.isCompanionAutoDefault && (
                    <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200 shrink-0">
                      {uiText(locale, '自动已开启', 'Auto ON', '自動已開啟')}
                    </span>
                  )}
                </div>
              )}

              {build.game === 'poe1' && isVisible('activeGuardSkill') && (
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#242a3c]">
                  <span className="text-sky-300">
                    {uiText(locale, '防卫技能', 'Active Guard Skill', '防衛技能')}
                  </span>
                  <select
                    value={cfg.activeGuardSkill ?? 'None'}
                    onChange={(e) =>
                      updateConfig({
                        activeGuardSkill: e.target.value as NonNullable<BuildConfig['activeGuardSkill']>,
                      })
                    }
                    className="pob-input min-w-0 max-w-full rounded px-2 py-1 text-xs"
                  >
                    {renderOptions('activeGuardSkill')}
                  </select>
                </div>
              )}

              {build.game === 'poe2' && !isPoe2Pre1Tree(build.tree.treeVersion) && isVisible('poe2MartyrPassivePoint') && (
                <div className="pt-2 border-t border-[#242a3c] space-y-1">
                  <label className="flex items-center gap-2 text-zinc-200 cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid="config-poe2MartyrPassivePoint"
                      checked={getPoe2MartyrPassivePoints(build) > 0}
                      onChange={(e) => updateConfig({ poe2MartyrPassivePoint: e.target.checked })}
                      className="accent-amber-500"
                    />
                    <span>
                      {uiText(
                        locale,
                        '第一法令的殉道者（+1 额外普通天赋点）',
                        'Martyr of the First Edict (+1 Passive Skill Point)',
                        '第一法令的殉道者（+1 額外共用天賦點）',
                      )}
                    </span>
                  </label>
                  <p className="pl-5 text-[11px] text-zinc-500">
                    {uiText(
                      locale,
                      'PoE 2 1.0 终局角色（Lv.65+）默认启用；仅增加普通天赋预算，不增加武器组天赋上限。',
                      'Enabled by default at Lv.65+ in PoE 2 1.0; adds +1 normal passive point only (Weapon Set cap unchanged).',
                      'PoE 2 1.0 終局角色（Lv.65+）預設啟用；僅增加共用天賦預算，不增加武器組天賦上限。',
                    )}
                  </p>
                </div>
              )}

              {build.game === 'poe1' && isVisible('bandit') && (
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#242a3c]">
                  <span className="text-zinc-300">{controlLabel('bandit')}</span>
                  <select
                    value={build.bandit ?? 'None'}
                    onChange={(e) => setBuildMeta({ bandit: e.target.value as Build['bandit'] })}
                    className="pob-input min-w-0 max-w-full rounded px-2 py-1 text-xs"
                  >
                    {renderOptions('bandit')}
                  </select>
                </div>
              )}

              {build.game === 'poe1' && (isVisible('pantheonMajor') || isVisible('pantheonMinor')) && (
                <div className="space-y-2 pt-2 border-t border-[#242a3c]">
                  {isVisible('pantheonMajor') && (
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                      <span className="text-amber-200/90">
                        {uiText(locale, '众神殿·主神', 'Pantheon Major', '眾神殿·主神')}
                      </span>
                      <select
                        value={cfg.pantheonMajor ?? 'None'}
                        onChange={(e) =>
                          updateConfig({
                            pantheonMajor: e.target.value as NonNullable<BuildConfig['pantheonMajor']>,
                          })
                        }
                        className="pob-input min-w-0 max-w-full rounded px-2 py-1 text-xs"
                      >
                        {renderOptions('pantheonMajor')}
                      </select>
                    </div>
                  )}
                  {isVisible('pantheonMinor') && (
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                      <span className="text-amber-200/90">
                        {uiText(locale, '众神殿·次神', 'Pantheon Minor', '眾神殿·次神')}
                      </span>
                      <select
                        value={cfg.pantheonMinor ?? 'None'}
                        onChange={(e) =>
                          updateConfig({
                            pantheonMinor: e.target.value as NonNullable<BuildConfig['pantheonMinor']>,
                          })
                        }
                        className="pob-input min-w-0 max-w-full rounded px-2 py-1 text-xs"
                      >
                        {renderOptions('pantheonMinor')}
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Enemy Parameters */}
          {showEnemySection && (
            <div className="pob-panel min-w-0 rounded-lg p-4 space-y-3 text-xs">
              <h3 className="font-bold text-amber-300 border-b border-[#242a3c] pb-1.5">
                {t(locale, 'config.enemy')}
              </h3>

              {isVisible('enemyIsBoss') && (
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <span className="text-zinc-300">{t(locale, 'config.enemyType')}</span>
                  <select
                    data-testid="config-enemy-type"
                    value={cfg.enemyIsBoss}
                    onChange={(e) => {
                      const nextBoss = e.target.value as BuildConfig['enemyIsBoss'];
                      const preset = resolveDefaultEnemyDefences(
                        build.game,
                        nextBoss,
                        cfg.enemyLevel,
                      );
                      const nextRawInputs = clearEnemyHitPresetOnEnemyTypeChange(build.game, cfg.rawInputs);
                      updateConfig({
                        enemyIsBoss: nextBoss,
                        ...preset,
                        ...(cfg.rawInputs ? { rawInputs: nextRawInputs } : {}),
                      });
                    }}
                    className="pob-input min-w-0 max-w-full rounded px-2 py-1 text-xs"
                  >
                    {renderOptions('enemyIsBoss')}
                  </select>
                </div>
              )}

              {isVisible('enemyLevel') && (
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <span className="text-zinc-300">{t(locale, 'config.enemyLevel')}</span>
                  <input
                    type="number"
                    min={1}
                    max={build.game === 'poe1' ? 85 : 100}
                    value={cfg.enemyLevel}
                    onChange={(e) => {
                      const nextLevel = Math.max(
                        1,
                        Math.min(build.game === 'poe1' ? 85 : 100, Number(e.target.value) || (build.game === 'poe2' ? 82 : 84)),
                      );
                      const isUber = Boolean(cfg.rawInputs?.__enemyIsUber);
                      const prevDefaults = resolveDefaultEnemyDefences(
                        build.game,
                        cfg.enemyIsBoss,
                        cfg.enemyLevel,
                        { isUber },
                      );
                      const nextDefaults = resolveDefaultEnemyDefences(
                        build.game,
                        cfg.enemyIsBoss,
                        nextLevel,
                        { isUber },
                      );
                      updateConfig({
                        enemyLevel: nextLevel,
                        ...(cfg.enemyArmour === prevDefaults.enemyArmour
                          ? { enemyArmour: nextDefaults.enemyArmour }
                          : {}),
                        ...(cfg.enemyEvasion === prevDefaults.enemyEvasion
                          ? { enemyEvasion: nextDefaults.enemyEvasion }
                          : {}),
                      });
                    }}
                    className="pob-input rounded w-20 shrink-0 px-2 py-1 text-center font-mono"
                  />
                </div>
              )}

              {showEnemyHit && (
                <EnemyHitSection key={build.id} build={build} locale={locale} updateConfig={updateConfig} />
              )}

              {(isVisible('enemyFireResist') ||
                isVisible('enemyColdResist') ||
                isVisible('enemyLightningResist') ||
                isVisible('enemyChaosResist')) && (
                <div className="grid min-w-0 grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  {(
                    [
                      ['enemyFireResist', uiText(locale, '火抗 %', 'Fire Res %', '火抗 %')],
                      ['enemyColdResist', uiText(locale, '冰抗 %', 'Cold Res %', '冰抗 %')],
                      ['enemyLightningResist', uiText(locale, '电抗 %', 'Ltng. Res %', '電抗 %')],
                      ['enemyChaosResist', uiText(locale, '混抗 %', 'Chaos Res %', '混抗 %')],
                    ] as const
                  )
                    .filter(([field]) => isVisible(field))
                    .map(([field, label]) => (
                      <div key={field} className="flex min-w-0 items-center justify-between gap-2">
                        <span className="text-zinc-400 truncate">{label}</span>
                        <input
                          type="number"
                          value={cfg[field]}
                          onChange={(e) => updateConfig({ [field]: Number(e.target.value) || 0 })}
                          className="pob-input rounded w-16 shrink-0 px-2 py-1 text-center font-mono"
                        />
                      </div>
                    ))}
                </div>
              )}

              {(isVisible('enemyArmour') || isVisible('enemyEvasion')) && (
                <div className="grid min-w-0 grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-[#1e2436]">
                  {isVisible('enemyArmour') && (
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <span className="text-zinc-400 truncate">
                        {uiText(locale, '敌人护甲', 'Enemy Armour', '敵人護甲')}
                      </span>
                      <input
                        type="number"
                        min={0}
                        data-testid="config-enemy-armour-input"
                        value={cfg.enemyArmour}
                        onChange={(e) =>
                          updateConfig({ enemyArmour: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="pob-input rounded w-24 shrink-0 px-2 py-1 text-center font-mono"
                      />
                    </div>
                  )}
                  {isVisible('enemyEvasion') && (
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <span className="text-zinc-400 truncate">
                        {uiText(locale, '敌人闪避', 'Enemy Evasion', '敵人閃避')}
                      </span>
                      <input
                        type="number"
                        min={0}
                        data-testid="config-enemy-evasion-input"
                        value={cfg.enemyEvasion}
                        onChange={(e) =>
                          updateConfig({ enemyEvasion: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="pob-input rounded w-24 shrink-0 px-2 py-1 text-center font-mono"
                      />
                    </div>
                  )}
                </div>
              )}

              {(() => {
                const presetDef = resolveDefaultEnemyDefences(
                  build.game,
                  cfg.enemyIsBoss,
                  cfg.enemyLevel,
                  { isUber: Boolean(raw.__enemyIsUber) },
                );
                const defMismatch =
                  cfg.enemyArmour !== presetDef.enemyArmour ||
                  cfg.enemyEvasion !== presetDef.enemyEvasion;
                if (!defMismatch || (!isVisible('enemyArmour') && !isVisible('enemyEvasion'))) {
                  return null;
                }
                const bossLabel =
                  cfg.enemyIsBoss === 'Pinnacle'
                    ? t(locale, 'config.enemyPinnacle')
                    : cfg.enemyIsBoss === 'Guardian'
                      ? t(locale, 'config.enemyGuardian')
                      : t(locale, 'config.enemyNormal');
                return (
                  <div
                    data-testid="enemy-defence-preset-mismatch"
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/35 bg-amber-950/20 px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="text-amber-200/90 min-w-0 break-words">
                      {uiText(
                        locale,
                        `当前护甲/闪避与「${bossLabel} Lv.${cfg.enemyLevel}」预设 (${presetDef.enemyArmour.toLocaleString()} / ${presetDef.enemyEvasion.toLocaleString()}) 不一致`,
                        `Armour/Evasion differs from "${bossLabel} Lv.${cfg.enemyLevel}" preset (${presetDef.enemyArmour.toLocaleString()} / ${presetDef.enemyEvasion.toLocaleString()})`,
                        `目前護甲/閃避與「${bossLabel} Lv.${cfg.enemyLevel}」預設 (${presetDef.enemyArmour.toLocaleString()} / ${presetDef.enemyEvasion.toLocaleString()}) 不一致`,
                      )}
                    </span>
                    <button
                      type="button"
                      data-testid="reset-enemy-defences-btn"
                      onClick={() =>
                        updateConfig({
                          enemyArmour: presetDef.enemyArmour,
                          enemyEvasion: presetDef.enemyEvasion,
                        })
                      }
                      className="rounded border border-amber-400/50 bg-amber-500/20 hover:bg-amber-500/30 px-2 py-0.5 text-[10px] font-semibold text-amber-100 shrink-0 cursor-pointer"
                    >
                      {uiText(locale, '同步为预设默认值', 'Reset to Preset', '同步為預設值')}
                    </button>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* PoE 1 Support Spectre Buffs & Independent Toggles */}
      {showPoe1SpectreBuffsSection && (
        <Poe1SpectreBuffsPanel
          build={build}
          locale={locale}
          onTransformBuild={transformBuild}
        />
      )}

      {/* PoE 1 Animate Guardian Gear & Buffs */}
      {showPoe1AnimateGuardianSection && (
        <Poe1AnimateGuardianPanel
          build={build}
          locale={locale}
          onTransformBuild={transformBuild}
        />
      )}

      {/* Endgame Buffs, Debuffs, Ailments & Combat Conditions */}
      {showBuffsSection && (
        <div className="pob-panel min-w-0 rounded-lg p-4 space-y-3 text-xs">
          <h3 className="font-bold text-amber-300 border-b border-[#242a3c] pb-1.5">
            {uiText(
              locale,
              '终局战斗增益 / 敌人减益与异常状态',
              'Endgame Buffs, Debuffs & Ailments',
              '終局戰鬥增益 / 敵人減益與異常狀態',
            )}
          </h3>
          <div className="grid min-w-0 grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-2.5">
            {isVisible('parryActive') && (
              <label className="flex min-w-0 items-start gap-2 cursor-pointer">
                <input type="checkbox" data-testid="config-parryActive" checked={raw.parryActive === true}
                  onChange={e => setRawFlag('parryActive', e.target.checked)}
                  className="mt-0.5 shrink-0 accent-amber-500" />
                <span className="min-w-0 break-words">{controlLabel('parryActive')}</span>
              </label>
            )}
            {build.game === 'poe2' && isVisible('conditionBoosted') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="config-conditionBoosted"
                  checked={Boolean(cfg.rawInputs?.conditionBoosted)}
                  onChange={(e) => updateConfig({
                    rawInputs: { ...(cfg.rawInputs ?? {}), conditionBoosted: e.target.checked },
                  })}
                  className="accent-amber-400 shrink-0"
                />
                <span className="min-w-0 break-words text-amber-200">
                  {uiText(
                    locale,
                    '技能处于加持状态（同时视为强化技能）',
                    'Skill is Boosted (counts as Empowered)',
                    '技能處於加持狀態（同時視為強化技能）',
                  )}
                </span>
              </label>
            )}

            {build.game === 'poe2' && isVisible('conditionEmpowered') && (
              <label
                className={`flex min-w-0 flex-wrap items-center gap-2 ${
                  cfg.rawInputs?.conditionBoosted ? 'cursor-not-allowed' : 'cursor-pointer'
                }`}
              >
                <input
                  type="checkbox"
                  data-testid="config-conditionEmpowered"
                  checked={Boolean(cfg.rawInputs?.conditionEmpowered || cfg.rawInputs?.conditionBoosted)}
                  disabled={Boolean(cfg.rawInputs?.conditionBoosted)}
                  onChange={(e) => updateConfig({
                    rawInputs: { ...(cfg.rawInputs ?? {}), conditionEmpowered: e.target.checked },
                  })}
                  className="accent-amber-400 shrink-0"
                />
                <span className="min-w-0 break-words text-amber-100">
                  {uiText(
                    locale,
                    '技能处于强化状态',
                    'Skill is Empowered',
                    '技能處於強化狀態',
                  )}
                </span>
                {Boolean(cfg.rawInputs?.conditionBoosted) && (
                  <span
                    data-testid="config-conditionEmpowered-boosted-badge"
                    className="rounded border border-amber-500/35 bg-amber-950/30 px-1.5 py-0.5 text-[10px] text-amber-200/90"
                  >
                    {uiText(locale, '(由加持自动激活)', '(auto via Boosted)', '(由加持自動啟用)')}
                  </span>
                )}
              </label>
            )}

            {build.game === 'poe2' && isVisible('conditionHitByEnemyOnLowLifeInPast8Seconds') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="config-conditionHitByEnemyOnLowLifeInPast8Seconds"
                  checked={Boolean(cfg.rawInputs?.conditionHitByEnemyOnLowLifeInPast8Seconds)}
                  onChange={(e) => updateConfig({
                    rawInputs: { ...(cfg.rawInputs ?? {}), conditionHitByEnemyOnLowLifeInPast8Seconds: e.target.checked },
                  })}
                  className="accent-rose-500 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {controlLabel('conditionHitByEnemyOnLowLifeInPast8Seconds')}
                </span>
              </label>
            )}

            {isVisible('conditionLowLife') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.conditionLowLife)}
                  onChange={(e) => updateConfig({ conditionLowLife: e.target.checked })}
                  className="accent-rose-500 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {controlLabel('conditionLowLife')}
                  {build.game === 'poe1' && (
                    <span className="ml-1 text-zinc-400">
                      {uiText(locale, '（苦痛灵曲提供 30% 更多法术伤害）', '(Pain Attunement grants 30% more Spell Damage)', '（苦痛靈曲提供 30% 更多法術傷害）')}
                    </span>
                  )}
                </span>
              </label>
            )}

            {isVisible('conditionFullLife') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.conditionFullLife)}
                  onChange={(e) => updateConfig({ conditionFullLife: e.target.checked })}
                  className="accent-emerald-500 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(locale, '处于满血状态', 'Are you on Full Life?', '處於滿血狀態')}
                </span>
              </label>
            )}

            {isVisible('conditionFullMana') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="config-conditionFullMana"
                  checked={Boolean(cfg.rawInputs?.conditionFullMana)}
                  onChange={(e) => updateConfig({
                    rawInputs: { ...(cfg.rawInputs ?? {}), conditionFullMana: e.target.checked },
                  })}
                  className="accent-sky-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '处于满魔力状态 (>90% 魔力 · 触发天顶等)',
                    'Are you on Full Mana? (>90% Mana, e.g. Zenith)',
                    '處於滿魔力狀態 (>90% 魔力・觸發極盛等)',
                  )}
                </span>
              </label>
            )}

            {isVisible('conditionMoving') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="config-conditionMoving"
                  checked={Boolean(raw.conditionMoving)}
                  onChange={e => setRawBool('conditionMoving', e.target.checked)}
                  className="accent-sky-400 shrink-0"
                />
                <span className="min-w-0 break-words">{controlLabel('conditionMoving')}</span>
              </label>
            )}

            {isVisible('conditionStationary') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{controlLabel('conditionStationary')}</span>
                <input type="number" min={0} step="any" data-testid="config-conditionStationary"
                  value={stationarySeconds}
                  onChange={e => {
                    const value = Number(e.target.value);
                    const seconds = Number.isFinite(value) ? Math.max(0, value) : 0;
                    updateConfig({
                      rawInputs: { ...raw, multiplierStationarySeconds: seconds, conditionStationary: seconds > 0 },
                    });
                  }}
                  className="pob-input rounded w-20 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}

            {isVisible('buffArcaneSurge') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.buffArcaneSurge)}
                  onChange={(e) => updateConfig({ buffArcaneSurge: e.target.checked })}
                  className="accent-sky-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '秘术增强 (+20% 施法速度 / +30% 魔力回复)',
                    'Arcane Surge (+20% Cast Speed / +30% Mana Regen)',
                    '秘術增強 (+20% 施放速度 / +30% 魔力回復)',
                  )}
                </span>
              </label>
            )}

            {build.game === 'poe1' && isVisible('buffTailwind') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.buffTailwind)}
                  onChange={(e) => updateConfig({ buffTailwind: e.target.checked })}
                  className="accent-emerald-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '顺风 (+8% 行动速度 / 攻速施速移速更多)',
                    'Tailwind (+8% Action Speed)',
                    '順風 (+8% 行動速度)',
                  )}
                </span>
              </label>
            )}

            {build.game === 'poe2' && isVisible('multiplierTailwind') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words text-emerald-300">
                  {controlLabel('multiplierTailwind')}
                </span>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={Number(raw.multiplierTailwind ?? 0)}
                  onChange={(e) =>
                    setRawNum('multiplierTailwind', Math.max(0, Math.min(10, Number(e.target.value) || 0)))
                  }
                  className="pob-input rounded w-16 shrink-0 px-2 py-1 text-center font-mono"
                />
              </label>
            )}

            {build.game === 'poe2' && isVisible('multiplierCombo') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words text-amber-200">
                  {controlLabel('multiplierCombo')}
                </span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={Number(raw.multiplierCombo ?? 0)}
                  onChange={(e) =>
                    setRawNum('multiplierCombo', Math.max(0, Math.min(50, Number(e.target.value) || 0)))
                  }
                  className="pob-input rounded w-16 shrink-0 px-2 py-1 text-center font-mono"
                />
              </label>
            )}

            {isVisible('enemyIntimidated') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.enemyIntimidated)}
                  onChange={(e) => updateConfig({ enemyIntimidated: e.target.checked })}
                  className="accent-orange-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '敌人被恐吓 (+10% 承受攻击伤害)',
                    'Enemy Intimidated (+10% Attack Dmg Taken)',
                    '敵人被恐嚇 (+10% 承受攻擊傷害)',
                  )}
                </span>
              </label>
            )}

            {build.game === 'poe2' && isVisible('conditionEnemyAlwaysDecayed') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input type="checkbox" data-testid="config-conditionEnemyAlwaysDecayed"
                  checked={Boolean(cfg.conditionEnemyAlwaysDecayed ?? raw.conditionEnemyAlwaysDecayed ?? raw.conditionEnemyHasDecay)}
                  onChange={e => updateConfig({ conditionEnemyAlwaysDecayed: e.target.checked })}
                  className="accent-purple-400 shrink-0" />
                <span className="min-w-0 break-words">{uiText(locale, '敌人始终处于腐朽状态', 'Enemy always has Decay', '敵人始終處於腐朽狀態')}</span>
              </label>
            )}
            {build.game === 'poe2' && isVisible('Unbound') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input type="checkbox" data-testid="config-Unbound" checked={Boolean(raw.Unbound)}
                  onChange={e => setRawBool('Unbound', e.target.checked)} className="accent-purple-400 shrink-0" />
                <span className="min-w-0 break-words">{controlLabel('Unbound')}</span>
              </label>
            )}
            {build.game === 'poe2' && isVisible('multiplierPoisonsConverted') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{controlLabel('multiplierPoisonsConverted')}</span>
                <input type="number" min={0} step={1} data-testid="config-multiplierPoisonsConverted"
                  value={nonNegativeInteger(raw.multiplierPoisonsConverted ?? 0)}
                  onChange={e => setRawNum('multiplierPoisonsConverted', nonNegativeInteger(e.target.value))}
                  className="pob-input rounded w-20 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}
            {build.game === 'poe2' && isVisible('adhesiveGrenadesStationary') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{uiText(locale, '榴弹停留秒数', '# of seconds stationary', '擲彈停留秒數')}</span>
                <input type="number" min={0} step={0.5} data-testid="config-adhesiveGrenadesStationary"
                  value={cfg.adhesiveGrenadesStationary ?? Number(raw.adhesiveGrenadesStationary ?? 0)}
                  onChange={e => updateConfig({ adhesiveGrenadesStationary: Math.max(0, Number(e.target.value) || 0) })}
                  className="pob-input rounded w-20 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}
            {build.game === 'poe2' && isVisible('multiplierLifeSpentRecently') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{controlLabel('multiplierLifeSpentRecently')}</span>
                <input type="number" min={0} max={100000} step={1} data-testid="config-poe2-life-spent-recently"
                  value={nonNegativeInteger(raw.multiplierLifeSpentRecently ?? 0)}
                  onChange={e => setRawNum('multiplierLifeSpentRecently', Math.min(100000, nonNegativeInteger(e.target.value)))}
                  className="pob-input rounded w-20 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}
            {build.game === 'poe2' && isVisible('multiplierPiercedCount') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{controlLabel('multiplierPiercedCount')}</span>
                <input type="number" min={0} max={50} step={1} data-testid="config-poe2-pierced-count"
                  value={nonNegativeInteger(raw.skillPierceCount ?? raw.multiplierPiercedCount ?? raw.multiplierEnemyPiercedCount ?? 0)}
                  onChange={e => {
                    const next = Math.min(50, nonNegativeInteger(e.target.value));
                    transformBuild(cur => {
                      const nextRaw: NonNullable<BuildConfig['rawInputs']> = {
                        ...cur.config.rawInputs,
                        skillPierceCount: next,
                      };
                      delete nextRaw.multiplierPiercedCount;
                      delete nextRaw.multiplierEnemyPiercedCount;
                      return { ...cur, config: { ...cur.config, rawInputs: nextRaw } };
                    });
                  }}
                  className="pob-input rounded w-20 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}
            {build.game === 'poe2' && isVisible('decayInflictedPerSecond') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{uiText(locale, '额外每秒施加腐朽', 'Additional Decay inflicted /s', '額外每秒施加腐朽')}</span>
                <input type="number" min={0} step="any" data-testid="config-decayInflictedPerSecond"
                  value={cfg.decayInflictedPerSecond ?? Number(raw.decayInflictedPerSecond ?? 0)}
                  onChange={e => updateConfig({ decayInflictedPerSecond: Math.max(0, Number(e.target.value) || 0) })}
                  className="pob-input rounded w-20 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}
            {build.game === 'poe2' && isVisible('cycloneElement') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{uiText(locale, '旋风斩元素地面', 'Cyclone Elemental Ground', '旋風斬元素地面')}</span>
                <select
                  data-testid="config-cycloneElement"
                  value={typeof raw.cycloneElement === 'string' ? raw.cycloneElement : 'NONE'}
                  onChange={e => updateConfig({ rawInputs: { ...raw, cycloneElement: e.target.value } })}
                  className="pob-input rounded w-28 min-w-0 shrink-0 px-2 py-1 text-xs font-mono"
                >
                  {renderOptions('cycloneElement')}
                </select>
              </label>
            )}
            {build.game === 'poe2' && isVisible('multiplierCurrentLifePercentage') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{uiText(locale, '当前生命百分比 (%)', 'Current Life %', '當前生命百分比 (%)')}</span>
                <input type="number" min={0} max={100} step={1} data-testid="config-multiplierCurrentLifePercentage"
                  value={raw.multiplierCurrentLifePercentage !== undefined ? Math.min(100, nonNegativeInteger(raw.multiplierCurrentLifePercentage)) : 100}
                  onChange={e => setRawNum('multiplierCurrentLifePercentage', Math.min(100, nonNegativeInteger(e.target.value)))}
                  className="pob-input rounded w-20 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}
            {build.game === 'poe2' && isVisible('conditionHighMana') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input type="checkbox" data-testid="config-conditionHighMana"
                  checked={Boolean(raw.conditionHighMana)}
                  onChange={e => updateConfig({ rawInputs: { ...raw, conditionHighMana: e.target.checked } })}
                  className="accent-sky-400 shrink-0" />
                <span className="min-w-0 break-words">{controlLabel('conditionHighMana')}</span>
              </label>
            )}
            {build.game === 'poe2' && isVisible('monsterPower') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{uiText(locale, '怪物强度', 'Monster Power', '怪物強度')}</span>
                <input type="number" min={1} max={100} step={1} data-testid="config-monsterPower"
                  placeholder="20"
                  value={raw.monsterPower !== undefined && Number(raw.monsterPower) > 0 ? nonNegativeInteger(raw.monsterPower) : ''}
                  onChange={e => {
                    const next = { ...raw };
                    const parsed = nonNegativeInteger(e.target.value);
                    if (e.target.value === '' || parsed <= 0) delete next.monsterPower;
                    else next.monsterPower = parsed;
                    updateConfig({ rawInputs: next });
                  }}
                  className="pob-input rounded w-20 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}
            {([
              ['multiplierSacrificialFlame', 50],
              ['multiplierSatiated', 10],
              ['multiplierEnemyFrozenPast8s', 50],
            ] as const).filter(([key]) => isVisible(key)).map(([key, max]) => (
              <label key={key} className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{controlLabel(key)}</span>
                <input type="number" min={0} max={max} step={1} data-testid={`config-${key}`}
                  placeholder={String(poe2ConfigCounts[key].fallback)}
                  value={readConfigCount(raw[key]) ?? ''}
                  onChange={e => {
                    const count = readConfigCount(e.target.value);
                    setRawCount(key, count === undefined ? undefined : Math.min(max, Math.trunc(count)));
                  }}
                  className="pob-input rounded w-20 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            ))}
            {build.game === 'poe2' && isVisible('multiplierLeviathanScale') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{uiText(locale, '利维坦鳞片层数', '# of Leviathan Scales', '利維坦鱗片層數')}</span>
                <input type="number" min={0} max={10} step={1} data-testid="config-multiplierLeviathanScale"
                  placeholder="10"
                  value={raw.multiplierLeviathanScale !== undefined ? Math.min(10, nonNegativeInteger(raw.multiplierLeviathanScale)) : ''}
                  onChange={e => {
                    const next = { ...raw };
                    if (e.target.value === '') delete next.multiplierLeviathanScale;
                    else next.multiplierLeviathanScale = Math.min(10, nonNegativeInteger(e.target.value));
                    updateConfig({ rawInputs: next });
                  }}
                  className="pob-input rounded w-20 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}
            {build.game === 'poe2' && isVisible('multiplierDarkWhisper') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{uiText(locale, '暗影低语层数', '# of Dark Whispers', '暗影低語層數')}</span>
                <input type="number" min={0} max={10} step={1} data-testid="config-multiplierDarkWhisper"
                  placeholder="10"
                  value={raw.multiplierDarkWhisper !== undefined ? Math.min(10, nonNegativeInteger(raw.multiplierDarkWhisper)) : ''}
                  onChange={e => {
                    const next = { ...raw };
                    if (e.target.value === '') delete next.multiplierDarkWhisper;
                    else next.multiplierDarkWhisper = Math.min(10, nonNegativeInteger(e.target.value));
                    updateConfig({ rawInputs: next });
                  }}
                  className="pob-input rounded w-20 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}
            {build.game === 'poe2' && isVisible('conditionUsedLifeFlaskInPast8Sec') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input type="checkbox" data-testid="config-conditionUsedLifeFlaskInPast8Sec"
                  checked={Boolean(raw.conditionUsedLifeFlaskInPast8Sec)}
                  onChange={e => updateConfig({ rawInputs: { ...raw, conditionUsedLifeFlaskInPast8Sec: e.target.checked } })}
                  className="accent-rose-400 shrink-0" />
                <span className="min-w-0 break-words">{uiText(locale, '过去 8 秒内使用过生命药剂', 'Used Life Flask in past 8s', '過去 8 秒內使用過生命藥劑')}</span>
              </label>
            )}
            {build.game === 'poe2' && isVisible('conditionUsedManaFlaskInPast8Sec') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input type="checkbox" data-testid="config-conditionUsedManaFlaskInPast8Sec"
                  checked={Boolean(raw.conditionUsedManaFlaskInPast8Sec)}
                  onChange={e => updateConfig({ rawInputs: { ...raw, conditionUsedManaFlaskInPast8Sec: e.target.checked } })}
                  className="accent-blue-400 shrink-0" />
                <span className="min-w-0 break-words">{uiText(locale, '过去 8 秒内使用过魔力药剂', 'Used Mana Flask in past 8s', '過去 8 秒內使用過魔力藥劑')}</span>
              </label>
            )}
            {build.game === 'poe2' && isVisible('bloodwellChargesConsumed') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{uiText(locale, '血井消耗的药剂充能数', 'Flask charges consumed for Bloodwell', '鮮血之井消耗的藥劑充能數')}</span>
                <input type="number" min={0} step={1} data-testid="config-bloodwellChargesConsumed"
                  placeholder={uiText(locale, '满充能', 'max', '滿充能')}
                  value={raw.bloodwellChargesConsumed !== undefined && raw.bloodwellChargesConsumed !== '' ? nonNegativeInteger(raw.bloodwellChargesConsumed) : ''}
                  onChange={e => {
                    const next = { ...raw };
                    if (e.target.value === '') delete next.bloodwellChargesConsumed;
                    else next.bloodwellChargesConsumed = nonNegativeInteger(e.target.value);
                    updateConfig({ rawInputs: next });
                  }}
                  className="pob-input rounded w-20 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}
            {build.game === 'poe2' && isVisible('multiplierBoltsReloadedPer4Seconds') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{uiText(locale, '过去 4 秒重装弩矢数（覆写）', '# Bolts reloaded past 4s', '過去 4 秒裝填弩箭數（覆寫）')}</span>
                <input type="number" min={0} step={1} data-testid="config-multiplierBoltsReloadedPer4Seconds"
                  placeholder={uiText(locale, '自动', 'auto', '自動')}
                  value={raw.multiplierBoltsReloadedPer4Seconds !== undefined ? nonNegativeInteger(raw.multiplierBoltsReloadedPer4Seconds) : ''}
                  onChange={e => {
                    const next = { ...raw };
                    if (e.target.value === '') delete next.multiplierBoltsReloadedPer4Seconds;
                    else next.multiplierBoltsReloadedPer4Seconds = nonNegativeInteger(e.target.value);
                    updateConfig({ rawInputs: next });
                  }}
                  className="pob-input rounded w-20 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}
            {build.game === 'poe2' && isVisible('multiplierBoltsReloadedPer8Seconds') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">{uiText(locale, '过去 8 秒重装弩矢数（覆写）', '# Bolts reloaded past 8s', '過去 8 秒裝填弩箭數（覆寫）')}</span>
                <input type="number" min={0} step={1} data-testid="config-multiplierBoltsReloadedPer8Seconds"
                  placeholder={uiText(locale, '自动', 'auto', '自動')}
                  value={raw.multiplierBoltsReloadedPer8Seconds !== undefined ? nonNegativeInteger(raw.multiplierBoltsReloadedPer8Seconds) : ''}
                  onChange={e => {
                    const next = { ...raw };
                    if (e.target.value === '') delete next.multiplierBoltsReloadedPer8Seconds;
                    else next.multiplierBoltsReloadedPer8Seconds = nonNegativeInteger(e.target.value);
                    updateConfig({ rawInputs: next });
                  }}
                  className="pob-input rounded w-20 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}

            {build.game === 'poe2' && isVisible('multiplierHazardsTriggeredPast8s') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">
                  {uiText(locale, '过去 8 秒内触发的危害数', '# of Hazards triggered in past 8s', '過去 8 秒內觸發的危害數')}
                </span>
                <input type="number" min={0} max={100} step={1}
                  data-testid="config-multiplierHazardsTriggeredPast8s"
                  value={Math.min(100, nonNegativeInteger(raw.multiplierHazardsTriggeredPast8s ?? 0))}
                  onChange={e => setRawNum('multiplierHazardsTriggeredPast8s', Math.min(100, nonNegativeInteger(e.target.value)))}
                  className="pob-input rounded w-16 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}

            {isVisible('enemyUnnerved') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.enemyUnnerved)}
                  onChange={(e) => updateConfig({ enemyUnnerved: e.target.checked })}
                  className="accent-purple-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '敌人被胆怯 (+10% 承受法术伤害)',
                    'Enemy Unnerved (+10% Spell Dmg Taken)',
                    '敵人被膽怯 (+10% 承受法術傷害)',
                  )}
                </span>
              </label>
            )}

            {isVisible('witheredStacks') && (
              <label className="flex min-w-0 items-center justify-between gap-2"
                title={build.game === 'poe2' ? uiText(locale, '每层凋零使敌人承受的持续伤害提高 5%，最多 10 层。', 'Each Withered stack increases Damage over Time Taken by 5%, up to 10 stacks.', '每層凋零使敵人承受的持續傷害提高 5%，最多 10 層。') : undefined}>
                <span className="min-w-0 break-words text-purple-200">
                  {controlLabel('witheredStacks')}
                </span>
                <input
                  type="number"
                  min={0}
                  max={build.game === 'poe2' ? 10 : 15}
                  value={cfg.witheredStacks ?? 0}
                  onChange={(e) =>
                    updateConfig({
                      witheredStacks: Math.max(
                        0,
                        Math.min(build.game === 'poe2' ? 10 : 15, Number(e.target.value) || 0),
                      ),
                    })
                  }
                  className="pob-input rounded w-16 shrink-0 px-2 py-1 text-center font-mono"
                />
              </label>
            )}

            {build.game === 'poe2' && isVisible('witheredStacksFromYou') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words text-purple-200">
                  {uiText(locale, '由你施加的凋零层数', 'Withered stacks from you', '由你施加的凋零層數')}
                </span>
                <input type="number" min={0} max={10} step={1}
                  data-testid="config-witheredStacksFromYou"
                  placeholder={uiText(locale, '全部', 'All', '全部')}
                  value={cfg.witheredStacksFromYou === undefined ? '' : Math.min(10, nonNegativeInteger(cfg.witheredStacksFromYou))}
                  onChange={e => updateConfig({ witheredStacksFromYou: e.target.value === ''
                    ? undefined : Math.min(10, nonNegativeInteger(e.target.value)) })}
                  className="pob-input rounded w-16 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}

            {wounds.isSupported(configContext) && isVisible(wounds.typedField) && (
              <label className="flex min-w-0 items-center justify-between gap-2" title={uiText(
                locale,
                '从中毒目标提取穿刺时施加溃烂伤口；目标每层溃烂伤口使其中毒效果总增 2%，最多 20 层（最高总增 40%）。',
                'Extracting Impale from a Poisoned target inflicts Festering Wounds; Poison has 2% more Effect on targets per Festering Wound, up to 20 stacks (40% more).',
                '從中毒目標提取穿刺時施加潰爛傷口；目標每層潰爛傷口使其中毒效果更多 2%，最多 20 層（最高更多 40%）。',
              )}>
                <span className="min-w-0 break-words text-purple-200">
                  {controlLabel('festeringWoundsStacks')}
                </span>
                <input type="number" min={wounds.min} max={wounds.max} step={1}
                  data-testid="config-festeringWoundsStacks"
                  value={wounds.resolve(cfg, configContext).value}
                  onChange={e => updateConfig(wounds.writeEdit(cfg, wounds.parseValue(e.target.value), configContext))}
                  className="pob-input rounded w-16 min-w-0 shrink-0 px-2 py-1 text-center font-mono" />
              </label>
            )}

            {isVisible('enemyFireExposure') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.enemyFireExposure)}
                  onChange={(e) => updateConfig({ enemyFireExposure: e.target.checked })}
                  className="accent-orange-500 shrink-0"
                />
                <span className="min-w-0 break-words text-orange-300">
                  {controlLabel('enemyFireExposure')}
                </span>
              </label>
            )}

            {isVisible('enemyColdExposure') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.enemyColdExposure)}
                  onChange={(e) => updateConfig({ enemyColdExposure: e.target.checked })}
                  className="accent-sky-400 shrink-0"
                />
                <span className="min-w-0 break-words text-sky-300">
                  {controlLabel('enemyColdExposure')}
                </span>
              </label>
            )}

            {isVisible('enemyLightningExposure') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.enemyLightningExposure)}
                  onChange={(e) => updateConfig({ enemyLightningExposure: e.target.checked })}
                  className="accent-yellow-400 shrink-0"
                />
                <span className="min-w-0 break-words text-yellow-300">
                  {controlLabel('enemyLightningExposure')}
                </span>
              </label>
            )}

            {isVisible('enemyBlinded') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.enemyBlinded)}
                  onChange={(e) => updateConfig({ enemyBlinded: e.target.checked })}
                  className="accent-cyan-400 shrink-0"
                />
                <span className="min-w-0 break-words text-cyan-200">
                  {uiText(
                    locale,
                    '敌人被致盲 (-20% 敌人命中, 提升闪避率)',
                    'Enemy Blinded (-20% Enemy Accuracy)',
                    '敵人被致盲 (-20% 敵人命中, 提升閃避率)',
                  )}
                </span>
              </label>
            )}

            {isVisible('enemyTaunted') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.enemyTaunted)}
                  onChange={(e) => updateConfig({ enemyTaunted: e.target.checked })}
                  className="accent-amber-400 shrink-0"
                />
                <span className="min-w-0 break-words text-amber-200">
                  {uiText(
                    locale,
                    '敌人被嘲讽（触发冠军值得敬畏的对手等增伤/必中）',
                    'Enemy Taunted (Worthy Foe)',
                    '敵人被嘲諷（觸發冠軍可敬的對手等增傷/必中）',
                  )}
                </span>
              </label>
            )}

            {isVisible('playerChilled') && (
              <div className="flex flex-col gap-1.5 min-w-0 rounded border border-cyan-500/25 bg-cyan-500/5 px-2.5 py-2">
                <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="config-player-chilled"
                    checked={Boolean(raw.conditionChilled)}
                    onChange={(e) => setRawBool('conditionChilled', e.target.checked)}
                    className="accent-cyan-400 shrink-0"
                  />
                  <span className="min-w-0 break-words text-cyan-200">
                    {controlLabel('playerChilled')}
                  </span>
                </label>
                {Boolean(raw.conditionChilled) && (
                  <div className="pl-5 flex flex-wrap items-center gap-3 text-xs">
                    <label className="flex items-center gap-1.5 text-zinc-300">
                      <span>
                        {uiText(
                          locale,
                          '自身冰缓幅度 (%)',
                          'Effect of Chill on you (%)',
                          '自身冰緩幅度 (%)',
                        )}
                      </span>
                      <input
                        type="number"
                        data-testid="config-player-chill-effect"
                        min={0}
                        max={build.game === 'poe2' ? 50 : 30}
                        placeholder={build.game === 'poe2' ? '30' : '10'}
                        value={
                          typeof raw.conditionChilledEffect === 'number' && raw.conditionChilledEffect > 0
                            ? raw.conditionChilledEffect
                            : ''
                        }
                        onChange={(e) => {
                          const rawVal = e.target.value.trim();
                          const cap = build.game === 'poe2' ? 50 : 30;
                          const num = rawVal === '' ? 0 : Math.max(0, Math.min(cap, Math.round(Number(rawVal) || 0)));
                          setRawNum('conditionChilledEffect', num);
                        }}
                        className="pob-input rounded w-16 px-1.5 py-0.5 text-center font-mono text-xs text-cyan-200"
                      />
                      <span className="text-[10px] text-zinc-400">
                        {build.game === 'poe2'
                          ? uiText(locale, '(默认 30 / 上限 50)', '(default 30 / max 50)', '(預設 30 / 上限 50)')
                          : uiText(locale, '(默认 10 / 上限 30)', '(default 10 / max 30)', '(預設 10 / 上限 30)')}
                      </span>
                    </label>
                    {build.game === 'poe2' && (
                      <label className="flex items-center gap-1.5 cursor-pointer text-cyan-100">
                        <input
                          type="checkbox"
                          data-testid="config-player-self-chill"
                          checked={Boolean(raw.conditionSelfChill)}
                          onChange={(e) => setRawBool('conditionSelfChill', e.target.checked)}
                          className="accent-cyan-400 shrink-0"
                        />
                        <span>
                          {uiText(
                            locale,
                            '由自身施加冰缓 (叠加你的冰缓幅度词缀)',
                            'Did you Chill yourself? (adds Chill Magnitude)',
                            '由自身施加冰緩 (疊加你的冰緩幅度詞綴)',
                          )}
                        </span>
                      </label>
                    )}
                  </div>
                )}
              </div>
            )}

            {isVisible('enemyChilled') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.enemyChilled)}
                  onChange={(e) => updateConfig({ enemyChilled: e.target.checked })}
                  className="accent-sky-300 shrink-0"
                />
                <span className="min-w-0 break-words text-sky-200">{controlLabel('enemyChilled')}</span>
              </label>
            )}

            {isVisible('enemyFrozen') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionEnemyFrozen)}
                  onChange={(e) => setRawBool('conditionEnemyFrozen', e.target.checked)}
                  className="accent-cyan-300 shrink-0"
                />
                <span className="min-w-0 break-words text-cyan-100">
                  {uiText(locale, '敌人处于冰冻状态', 'Enemy Frozen', '敵人處於冰凍狀態')}
                </span>
              </label>
            )}

            {isVisible('enemyIgnited') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionEnemyIgnited)}
                  onChange={(e) => setRawBool('conditionEnemyIgnited', e.target.checked)}
                  className="accent-orange-500 shrink-0"
                />
                <span className="min-w-0 break-words text-orange-200">
                  {uiText(
                    locale,
                    '敌人处于点燃 / 燃烧状态',
                    'Enemy Ignited / Burning',
                    '敵人處於點燃 / 燃燒狀態',
                  )}
                </span>
              </label>
            )}

            {isVisible('enemyBleeding') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionEnemyBleeding)}
                  onChange={(e) => setRawBool('conditionEnemyBleeding', e.target.checked)}
                  className="accent-rose-500 shrink-0"
                />
                <span className="min-w-0 break-words text-rose-200">
                  {uiText(locale, '敌人处于流血状态', 'Enemy Bleeding', '敵人處於流血狀態')}
                </span>
              </label>
            )}

            {isVisible('enemyPoisoned') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionEnemyPoisoned)}
                  onChange={(e) => setRawBool('conditionEnemyPoisoned', e.target.checked)}
                  className="accent-emerald-500 shrink-0"
                />
                <span className="min-w-0 break-words text-emerald-200">
                  {uiText(locale, '敌人处于中毒状态', 'Enemy Poisoned', '敵人處於中毒狀態')}
                </span>
              </label>
            )}

            {isVisible('enemyCursed') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionEnemyCursed)}
                  onChange={(e) => setRawBool('conditionEnemyCursed', e.target.checked)}
                  className="accent-purple-400 shrink-0"
                />
                <span className="min-w-0 break-words text-purple-200">
                  {uiText(
                    locale,
                    '敌人处于被诅咒 / 印记状态',
                    'Enemy Cursed / Marked',
                    '敵人處於被詛咒 / 印記狀態',
                  )}
                </span>
              </label>
            )}

            {isVisible('enemyMaimed') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionEnemyMaimed)}
                  onChange={(e) => setRawBool('conditionEnemyMaimed', e.target.checked)}
                  className="accent-rose-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(locale, '敌人处于瘫痪状态', 'Enemy Maimed', '敵人處於癱瘓狀態')}
                </span>
              </label>
            )}

            {isVisible('enemyCrushed') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionEnemyCrushed)}
                  onChange={(e) => setRawBool('conditionEnemyCrushed', e.target.checked)}
                  className="accent-amber-500 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {controlLabel('enemyCrushed')}
                </span>
              </label>
            )}

            {isVisible('enemyCoveredInAsh') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionEnemyCoveredInAsh)}
                  onChange={(e) => setRawBool('conditionEnemyCoveredInAsh', e.target.checked)}
                  className="accent-orange-400 shrink-0"
                />
                <span className="min-w-0 break-words text-orange-200">
                  {controlLabel('enemyCoveredInAsh')}
                </span>
              </label>
            )}

            {isVisible('enemyCoveredInFrost') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionEnemyCoveredInFrost)}
                  onChange={(e) => setRawBool('conditionEnemyCoveredInFrost', e.target.checked)}
                  className="accent-sky-300 shrink-0"
                />
                <span className="min-w-0 break-words text-sky-200">
                  {uiText(
                    locale,
                    '敌人被寒霜缠身 (+20% 冰霜承伤)',
                    'Covered in Frost (+20% Cold Dmg Taken)',
                    '敵人覆蓋寒霜 (+20% 承受冰冷傷害)',
                  )}
                </span>
              </label>
            )}

            {build.game === 'poe1' && isVisible('enemyScorched') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionEnemyScorched)}
                  onChange={(e) => setRawBool('conditionEnemyScorched', e.target.checked)}
                  className="accent-orange-500 shrink-0"
                />
                <span className="min-w-0 break-words text-orange-300">
                  {controlLabel('enemyScorched')}
                </span>
              </label>
            )}

            {build.game === 'poe1' && isVisible('enemyBrittle') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionEnemyBrittle)}
                  onChange={(e) => setRawBool('conditionEnemyBrittle', e.target.checked)}
                  className="accent-cyan-400 shrink-0"
                />
                <span className="min-w-0 break-words text-cyan-200">
                  {controlLabel('enemyBrittle')}
                </span>
              </label>
            )}

            {build.game === 'poe2' && isVisible('enemyPinned') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input type="checkbox" data-testid="config-poe2-enemy-pinned"
                  checked={Boolean(raw.conditionEnemyPinned)}
                  onChange={e => setRawBool('conditionEnemyPinned', e.target.checked)}
                  className="accent-amber-500 shrink-0" />
                <span className="min-w-0 break-words text-amber-200">{controlLabel('enemyPinned')}</span>
              </label>
            )}
            {build.game === 'poe2' && isVisible('enemyDazed') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input type="checkbox" data-testid="config-poe2-enemy-dazed"
                  checked={Boolean(raw.conditionEnemyDazed)}
                  onChange={e => setRawBool('conditionEnemyDazed', e.target.checked)}
                  className="accent-amber-500 shrink-0" />
                <span className="min-w-0 break-words text-amber-200">{controlLabel('enemyDazed')}</span>
              </label>
            )}
            {build.game === 'poe2' && isVisible('enemyHeavyStunned') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionEnemyHeavyStunned)}
                  onChange={(e) => setRawBool('conditionEnemyHeavyStunned', e.target.checked)}
                  className="accent-amber-500 shrink-0"
                />
                <span className="min-w-0 break-words text-amber-200">
                  {controlLabel('enemyHeavyStunned')}
                </span>
              </label>
            )}

            {build.game === 'poe2' && isVisible('enemyElectrocuted') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionEnemyElectrocuted)}
                  onChange={(e) => setRawBool('conditionEnemyElectrocuted', e.target.checked)}
                  className="accent-yellow-400 shrink-0"
                />
                <span className="min-w-0 break-words text-yellow-200">
                  {uiText(
                    locale,
                    '敌人处于触电麻痹状态',
                    'Enemy Electrocuted',
                    '敵人處於觸電麻痺狀態',
                  )}
                </span>
              </label>
            )}

            {build.game === 'poe2' && isVisible('enemyArmourBroken') && (
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                  <input
                    data-testid="config-poe2-enemy-armour-broken"
                    type="checkbox"
                    checked={isPoe2EnemyArmourBrokenChecked(raw)}
                    onChange={(e) => setRawBool('conditionEnemyArmourBroken', e.target.checked)}
                    className="accent-purple-400 shrink-0"
                  />
                  <span className="min-w-0 break-words text-purple-200">
                    {uiText(locale,
                      '敌人护甲完全破损（护甲归零，物理击中承伤 +25%）',
                      'Enemy Armour is Fully Broken (0 Armour, +25% Phys Hit Damage Taken)',
                      '敵人護甲完全破損（護甲歸零，物理擊中承受傷害 +25%）',
                    )}
                  </span>
                </label>
                {isPoe2EnemyArmourBrokenChecked(raw) && (
                  <label className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="min-w-0 break-words text-xs text-gray-400">
                      {uiText(locale,
                        '破甲值：0=完全破损，>0=部分破甲',
                        'Broken Armour: 0=Fully Broken, >0=Partial',
                        '破甲值：0=完全破損，>0=部分破甲',
                      )}
                    </span>
                    <input
                      data-testid="config-poe2-armour-break-amount"
                      type="number"
                      min={0}
                      step={1}
                      placeholder={uiText(locale, '0=完全破损', '0=Full', '0=完全破損')}
                      value={raw.multiplierArmourBreak !== undefined && Number(raw.multiplierArmourBreak) > 0 ? clampPoe2ArmourBreakAmount(raw.multiplierArmourBreak) : ''}
                      onChange={(e) => setRawNum('multiplierArmourBreak', clampPoe2ArmourBreakAmount(e.target.value))}
                      className="pob-input rounded w-28 max-w-full min-w-0 px-2 py-1 text-center font-mono"
                    />
                  </label>
                )}
              </div>
            )}

            {build.game === 'poe2' && isVisible('enemyCriticalWeakness') && (
              <div className="flex min-w-0 items-center justify-between gap-2" title={criticalWeaknessLabel}>
                <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(raw.conditionEnemyCriticalWeakness)}
                    onChange={(e) => setRawBool('conditionEnemyCriticalWeakness', e.target.checked)}
                    className="accent-purple-400 shrink-0"
                  />
                  <span className="min-w-0 break-words text-purple-200">{criticalWeaknessLabel}</span>
                </label>
                <input
                  type="number"
                  aria-label={uiText(locale, '暴击弱点层数', 'Critical Weakness Stacks', '暴擊弱點層數')}
                  min={0}
                  max={10}
                  step={1}
                  placeholder="10"
                  value={clampPoe2CriticalWeaknessStacks(raw.enemyCriticalWeaknessStacks)}
                  onChange={(e) => setRawNum('enemyCriticalWeaknessStacks', clampPoe2CriticalWeaknessStacks(e.target.value))}
                  className="pob-input rounded w-16 shrink-0 px-2 py-1 text-center font-mono"
                />
              </div>
            )}

            {isVisible('onConsecratedGround') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionOnConsecratedGround)}
                  onChange={(e) => setRawBool('conditionOnConsecratedGround', e.target.checked)}
                  className="accent-amber-300 shrink-0"
                />
                <span className="min-w-0 break-words text-amber-100">
                  {uiText(
                    locale,
                    '处于奉献地面上',
                    'On Consecrated Ground',
                    '處於奉獻地面上',
                  )}
                </span>
              </label>
            )}

            {isVisible('buffUnholyMight') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.buffUnholyMight)}
                  onChange={(e) => setRawBool('buffUnholyMight', e.target.checked)}
                  className="accent-purple-500 shrink-0"
                />
                <span className="min-w-0 break-words text-purple-200">
                  {controlLabel('buffUnholyMight')}
                </span>
              </label>
            )}

            {isVisible('buffAdrenaline') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.buffAdrenaline)}
                  onChange={(e) => setRawBool('buffAdrenaline', e.target.checked)}
                  className="accent-rose-500 shrink-0"
                />
                <span className="min-w-0 break-words text-rose-200">
                  {controlLabel('buffAdrenaline')}
                </span>
              </label>
            )}

            {build.game === 'poe1' && isVisible('buffElusive') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.buffElusive)}
                  onChange={(e) => setRawBool('buffElusive', e.target.checked)}
                  className="accent-emerald-400 shrink-0"
                />
                <span className="min-w-0 break-words text-emerald-200">
                  {uiText(
                    locale,
                    '灵巧状态生效（夜刃 / 刺客）',
                    'Elusive Active (Nightblade / Assassin)',
                    '靈巧狀態生效（夜刃 / 刺客）',
                  )}
                </span>
              </label>
            )}

            {isVisible('sigilOfPowerStages') && (
              <div
                data-testid="config-sigil-of-power-stages"
                className="sm:col-span-2 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded border border-violet-500/35 bg-violet-950/20 px-2.5 py-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-medium text-violet-200 break-words">
                    {uiText(
                      locale,
                      '威能法印层数',
                      'Sigil of Power Stages',
                      '威能法印層數',
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    {uiText(
                      locale,
                      '0 = 关闭增益 · 1 = 默认单层 · 4 = 满层法术总增',
                      '0 = Disabled · 1 = Default (1 stage) · 4 = Max spell damage stages',
                      '0 = 關閉增益 · 1 = 預設單層 · 4 = 滿層法術更多傷害',
                    )}
                  </div>
                </div>
                <div className="inline-flex items-center gap-1 shrink-0" role="group" aria-label={uiText(locale, '威能法印层数', 'Sigil of Power stages', '威能法印層數')}>
                  {[0, 1, 2, 3, 4].map((stage) => {
                    const rawStage = raw.sigilOfPowerStages;
                    const currentStage =
                      rawStage === undefined || rawStage === null || rawStage === ''
                        ? 1
                        : Math.min(4, Math.max(0, Math.round(Number(rawStage))));
                    const active = currentStage === stage;
                    return (
                      <button
                        key={stage}
                        type="button"
                        data-testid={`sigil-stage-btn-${stage}`}
                        aria-pressed={active}
                        onClick={() => setRawNum('sigilOfPowerStages', stage)}
                        className={`min-w-[2rem] px-2 py-1 rounded text-xs font-mono font-semibold border transition cursor-pointer ${
                          active
                            ? 'bg-violet-500/30 border-violet-400 text-violet-100'
                            : 'bg-[#121624] border-[#2a3147] text-zinc-400 hover:text-zinc-200 hover:border-violet-500/40'
                        }`}
                      >
                        {stage === 0 ? uiText(locale, '0 关', '0 Off', '0 關') : `${stage}`}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {isVisible('usingFlask') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionUsingFlask)}
                  onChange={(e) => setRawBool('conditionUsingFlask', e.target.checked)}
                  className="accent-teal-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '处于药剂效果期间',
                    'During any Flask Effect',
                    '處於藥劑效果期間',
                  )}
                </span>
              </label>
            )}

            {isVisible('leechedRecently') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionLeechedRecently)}
                  onChange={(e) => setRawBool('conditionLeechedRecently', e.target.checked)}
                  className="accent-rose-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '近期进行过偷取',
                    'Leeched Recently',
                    '近期曾進行偷取',
                  )}
                </span>
              </label>
            )}

            {isVisible('killedRecently') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionKilledRecently)}
                  onChange={(e) => setRawBool('conditionKilledRecently', e.target.checked)}
                  className="accent-amber-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '近期击败过敌人',
                    'Killed Recently',
                    '近期曾擊殺敵人',
                  )}
                </span>
              </label>
            )}

            {isVisible('conditionBlazingCritical') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="config-conditionBlazingCritical"
                  checked={Boolean(cfg.conditionBlazingCritical ?? raw.conditionBlazingCritical)}
                  onChange={e => updateConfig({ conditionBlazingCritical: e.target.checked })}
                  className="accent-sky-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(locale, '炽烈绝杀', 'Blazing Critical', '燃焰暴擊')}
                </span>
              </label>
            )}

            {isVisible('critRecently') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionCritRecently)}
                  onChange={(e) => setRawBool('conditionCritRecently', e.target.checked)}
                  className="accent-sky-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '近期造成过暴击',
                    'Dealt a Critical Strike Recently',
                    '近期曾造成暴擊',
                  )}
                </span>
              </label>
            )}

            {isVisible('usedWarcryRecently') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionUsedWarcryRecently)}
                  onChange={(e) => setRawBool('conditionUsedWarcryRecently', e.target.checked)}
                  className="accent-orange-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '近期使用过战吼',
                    'Used a Warcry Recently',
                    '近期曾使用戰吼',
                  )}
                </span>
              </label>
            )}

            {isVisible('haveTotem') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionHaveTotem)}
                  onChange={(e) => setRawBool('conditionHaveTotem', e.target.checked)}
                  className="accent-amber-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '拥有激活的图腾',
                    'Have an Active Totem',
                    '擁有啟用的圖騰',
                  )}
                </span>
              </label>
            )}

            {isVisible('channelling') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.conditionChannelling)}
                  onChange={(e) => setRawBool('conditionChannelling', e.target.checked)}
                  className="accent-indigo-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '正在引导施放',
                    'Are you Channelling?',
                    '正在引導施放',
                  )}
                </span>
              </label>
            )}

            {build.game === 'poe1' && isVisible('brandAttachedToEnemy') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.brandAttachedToEnemy)}
                  onChange={(e) => setRawBool('brandAttachedToEnemy', e.target.checked)}
                  className="accent-sky-400 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '烙印附着于敌人',
                    'Brand Attached to Enemy',
                    '烙印附著於敵人',
                  )}
                </span>
              </label>
            )}

            {isVisible('bannerPlanted') && (
              <label className="flex min-w-0 items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(raw.bannerPlanted)}
                  onChange={(e) => setRawBool('bannerPlanted', e.target.checked)}
                  className="accent-amber-500 shrink-0"
                />
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '战旗已插下',
                    build.game === 'poe2' ? 'Banner Planted' : 'Banner Planted (Max Valour)',
                    '戰旗已插下',
                  )}
                </span>
              </label>
            )}

            {build.game === 'poe2' && isVisible('conditionUsedGlorySkillInPast20Sec') && (
              <label className="flex min-w-0 items-start gap-2 cursor-pointer">
                <input
                  data-testid="poe2-used-glory-skill"
                  type="checkbox"
                  checked={Boolean(cfg.conditionUsedGlorySkillInPast20Sec || raw.conditionUsedGlorySkillInPast20Sec)}
                  onChange={e => {
                    const rawInputs = { ...raw };
                    delete rawInputs.conditionUsedGlorySkillInPast20Sec;
                    updateConfig({ conditionUsedGlorySkillInPast20Sec: e.target.checked, rawInputs });
                  }}
                  className="mt-0.5 accent-amber-500 shrink-0"
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {controlLabel('conditionUsedGlorySkillInPast20Sec')}
                  <span className="block text-[11px] text-zinc-400">{uiText(locale,
                    '主技能消耗/获取荣耀或战旗已插下时会自动生效；也可手动勾选强制开启。',
                    'Auto-enabled when main skill uses Glory or Banner is planted; toggle to force.',
                    '主技能消耗/獲取榮耀或戰旗已插下時會自動生效；也可手動勾選強制開啟。',
                  )}</span>
                </span>
              </label>
            )}

            {isVisible('enemyDistance') && (
              <label className="flex min-w-0 items-center justify-between gap-2"
                title={build.game === 'poe2' ? uiText(
                  locale,
                  '攻击命中率在 20–90 单位（2–9 米）的距离内下降，召唤生物的攻击也受此影响。',
                  'Attack accuracy falls off over 20–90 units (2–9 m). This also applies to minion attacks.',
                  '攻擊命中率在 20–90 單位（2–9 公尺）的距離內下降，召喚物的攻擊也受此影響。',
                ) : undefined}>
                <span className="min-w-0 break-words">
                  {uiText(
                    locale,
                    '投射物 / 敌人距离',
                    'Projectile / Enemy Distance',
                    '投射物 / 敵人距離',
                  )}
                </span>
                <input
                  type="number"
                  min={0}
                  max={150}
                  value={Number(raw.enemyDistance ?? 20)}
                  onChange={(e) =>
                    setRawNum('enemyDistance', Math.max(0, Math.min(150, Number(e.target.value) || 0)))
                  }
                  className="pob-input rounded w-16 shrink-0 px-2 py-1 text-center font-mono"
                />
              </label>
            )}

            {isVisible('summonedMinions') && (
              <label className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 break-words">
                  {uiText(locale, '当前召唤物数量', 'Summoned Minions', '目前召喚物數量')}
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={Number(raw.multiplierSummonedMinion ?? 0)}
                  onChange={(e) =>
                    setRawNum(
                      'multiplierSummonedMinion',
                      Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                    )
                  }
                  className="pob-input rounded w-16 shrink-0 px-2 py-1 text-center font-mono"
                />
              </label>
            )}
          </div>
        </div>
      )}

      {/* Custom Modifiers (Supports EN & ZH!) */}
      {showCustomSection && (
        <div className="pob-panel min-w-0 rounded-lg p-4 space-y-2" data-testid="config-custom-mods-section">
          <h3 className="text-xs font-bold text-amber-300">{t(locale, 'config.customMods')}</h3>
          <p className="text-[11px] text-zinc-400">{t(locale, 'config.customModsHint')}</p>
          <textarea
            rows={6}
            value={cfg.customMods}
            onChange={(e) => updateConfig({ customMods: e.target.value })}
            placeholder={uiText(
              locale,
              '最大生命 +100\n闪电伤害提高 30%\n+25% 全域暴击伤害加成',
              '+100 to maximum Life\n30% increased Lightning Damage\n+25% to Global Critical Strike Multiplier',
              '最大生命 +100\n增加 30% 閃電傷害\n+25% 全域暴擊加成',
            )}
            className="pob-input w-full min-w-0 max-w-full rounded p-3 text-xs font-mono"
          />
        </div>
      )}
    </div>
  );
}
