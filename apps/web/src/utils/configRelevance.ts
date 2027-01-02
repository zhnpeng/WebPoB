import {
  CONFIG_FIELDS, type ConfigNumericFieldSpec,
  FESTERING_WOUNDS_CONFIG_SPEC, POE2_TRINITY_RESONANCE_CONFIG_SPEC,
  getAllWeaponSetNodeIds, getWeaponSetForSlot, getWeaponSetNodeIds,
} from '@webpob/core';
import {
  KeywordFlag,
  ModFlag,
  type Build,
  type CalcOutput,
  type DamageType,
  type GameId,
} from '@webpob/core';
import {
  getGemsForGame,
  getPoe2RunesData,
  getSelectedPassiveVariantEffect,
  getTreeForGame,
  isPoe2Pre1Tree,
  resolveDefaultEnemyDefences,
  resolvePassiveNodeForClass,
} from '@webpob/data';
import { collectAllocatedAnointNodes, hasPoe2AdditionalWeaponSet } from '@webpob/calc';
import { t, toSimplifiedZh, toTraditionalZh } from '@webpob/i18n';
import { buildTimelessNodeAnnotations } from './timelessNodeTooltip';
import { POE2_MARTYR_MIN_LEVEL } from './poe2/poe2PassivePoints';
import { resolvePoe2RuneEffectForItem } from './poe2/poe2RuneEditor';
import {
  buildSpiritSkillRows,
  martialArtistControls,
  type SpiritBuffKey,
  type SpiritSkillRow,
} from './combatControls';

export type ConfigSectionId =
  | 'spirit'
  | 'martialArtist'
  | 'combat'
  | 'enemy'
  | 'buffsAndAilments'
  | 'custom';

export interface ConfigControlDescriptor {
  id: string;
  section: ConfigSectionId;
  game?: GameId;
  labelEn: string;
  labelZhCn: string;
  labelZhTw: string;
  keywords: readonly string[];
  /** True when the control's underlying build mechanic is active/usable, independent of saved customization. */
  mechanicallyRelevant: boolean;
  /** True when surfaced in Relevant-Only view (`mechanicallyRelevant || isCustomized`). */
  relevant: boolean;
  isCustomized: boolean;
  matchesSearch: boolean;
  visible: boolean;
}

export interface ConfigSectionSummary {
  relevantCount: number;
  visibleCount: number;
  totalCount: number;
  visible: boolean;
}

export interface ConfigRelevanceResult {
  controls: ConfigControlDescriptor[];
  byId: Record<string, ConfigControlDescriptor>;
  sections: Record<ConfigSectionId, ConfigSectionSummary>;
  totalCount: number;
  relevantCount: number;
  customizedCount: number;
  visibleCount: number;
}

export interface AnalyzeConfigRelevanceOptions {
  relevantOnly?: boolean;
  searchQuery?: string;
  spiritRows?: readonly SpiritSkillRow[];
}

const poe2 = CONFIG_FIELDS.poe2;

function countControl(spec: ConfigNumericFieldSpec) {
  const { zhCn, en, zhTw } = spec.labels;
  return { spec, fallback: spec.defaultValue, label: [zhCn, en, zhTw] as const };
}

export const poe2ConfigCounts = {
  demonFormStacks: countControl(poe2.demonFormStacks),
  multiplierSacrificialFlame: countControl(poe2.sacrificialFlame),
  multiplierSatiated: countControl(poe2.satiated),
  multiplierEnemyFrozenPast8s: countControl(poe2.enemyFrozenPast8s),
} as const;

export const poe1SkillToggles = [
  ['bloodSacramentReservationEHP', /blood sacrament|赤色誓言/i],
  ['Disgorged', /gluttony|暴食/i],
  ['conditionEnemyInFrostGlobe', /frost shield|冰霜护盾|寒霜護盾/i],
  ['enemyHitMistyReflection', /misty reflection|迷雾倒影|迷霧倒影/i],
] as const;

export function additionalNumericControls(game: GameId): readonly (readonly [ConfigNumericFieldSpec, RegExp])[] {
  const shared = CONFIG_FIELDS[game];
  const first = CONFIG_FIELDS.poe1;
  return [
    [shared.bloodCharges, /blood charge|vaal reap|赤炼球|血腥球|收割/],
    [shared.bannerValour, /banner|valour|[战戰]旗|[勇英]武/],
    [shared.skillChainCount, /chain(?:ing|ed)?\b|[连連][锁鎖]/],
    [shared.skillForkCount, /fork|分裂/],
    [shared.enemyPresenceSeconds, /in your presence|presence seconds|在[场場]|存在[范範][围圍]/],
    ...game === 'poe1' ? [
      [first.inventionMineTrapPlacedDuration, /invention|[发發]明/i],
      [first.MomentumSwiftnessStacks, /momentum|动量|氣勢/i],
      [first.steelWards, /shattering steel of ammunition|steel ward|备弹之破碎铁刃|鋼之碎擊．彈藥/i],
      [first.multiplierCritRecently, /exemplar|英勇典范|典範輔助/i],
      [first.aspectOfTheSpiderWebStacks, /aspect of the spider|蛛之势|蜘蛛祝福/i],
      [first.sacrificedRageCount, /rage vortex|怒火漩涡|盛怒漩渦/i],
      [first.voltaxicBurstSpellsQueued, /voltaxic burst|雷电魔爆|魔痕爆發/i],
      [first.trinityResonance, /trinity|三位一[体體]/],
      [first.unholyResonance, /unholy trinity|邪[恶惡]共[鸣鳴]/],
      [first.steelShardConsumed, /steel shard|[钢鋼][铁鐵]碎片/],
      [first.intensity, /intensify|intensity|crackling lance|[强強]度/],
      [first.cruelty, /cruelty|[残殘]暴/],
    ] as const : [[poe2.purpleFlameStacks, /purple flame|紫焰/]] as const,
  ];
}

export const poe2StealthControl = ['conditionInStealth', '是否处于隐匿状态', 'Are you in Stealth?', '是否處於隱匿狀態'] as const;

export const configOptions = {
  elementalconflux: [
    ['1', '平均轮转 (1/3 三元素)', 'Average (1/3 All)', '平均輪轉 (1/3 三元素)'],
    ['2', '闪电汇流 (满额雷伤)', 'Lightning Conflux', '閃電匯流 (滿額電傷)'],
    ['3', '冰霜汇流 (满额冰伤)', 'Cold Conflux', '冰霜匯流 (滿額冰傷)'],
    ['4', '火焰汇流 (满额火伤)', 'Fire Conflux', '火焰匯流 (滿額火傷)'],
  ],
  stance: [
    ['None', '无', 'None', '無'],
    ['Ready', '备战', 'Ready', '備戰'],
    ['Blood', '鲜血', 'Blood', '鮮血'],
    ['Sand', '沙砾', 'Sand', '沙礫'],
  ],
  activeGuardSkill: [
    ['None', '无', 'None', '無'],
    ['MoltenShell', '熔岩护盾 (Lv.20)', 'Molten Shell (Lv.20)', '熔岩護盾 (Lv.20)'],
    ['Steelskin', '钢铁之肤 (Lv.20)', 'Steelskin (Lv.20)', '鋼筋鐵骨 (Lv.20)'],
    ['ArcaneCloak', '奥术斗篷 (Lv.20)', 'Arcane Cloak (Lv.20)', '秘能披風 (Lv.20)'],
  ],
  bandit: [
    ['None', '全杀 (+1 天赋点)', 'Kill All (+1 Skill Point)', '全殺 (+1 天賦點)'],
    ['Alira', '阿莉亚 (+15% 全元素抗性)', 'Alira (+15% All Res)', '阿莉亞 (+15% 全元素抗性)'],
    ['Oak', '欧克 (+40 最大生命)', 'Oak (+40 Life)', '歐克 (+40 最大生命)'],
    ['Kraityn', '克雷顿 (+8% 移动速度)', 'Kraityn (+8% Move Speed)', '克雷頓 (+8% 移動速度)'],
  ],
  pantheonMajor: [
    ['None', '无', 'None', '無'],
    ['BrineKing', '惊海之王', 'Soul of the Brine King', '驚海之王'],
    ['Lunaris', '月影女神 (+1% 物减)', 'Soul of Lunaris (+1% PDR)', '月影女神 (+1% 物減)'],
    ['Solaris', '日耀女神 (+6% 物减)', 'Soul of Solaris (+6% PDR)', '日耀女神 (+6% 物減)'],
    ['Arakaali', '暗影女皇', 'Soul of Arakaali', '暗影女皇'],
  ],
  pantheonMinor: [
    ['None', '无', 'None', '無'],
    ['Abberath', '艾贝拉斯', 'Soul of Abberath', '艾貝拉斯'],
    ['Gruthkul', '格鲁斯寇 (受击最高 +5% 物减)', 'Soul of Gruthkul (up to +5% PDR on Hit)', '格魯斯寇 (受擊最高 +5% 物減)'],
    ['Ralakesh', '芮勒盖许', 'Soul of Ralakesh', '芮勒蓋許'],
    ['Shakari', '沙卡丽 (+5% 混沌减伤)', 'Soul of Shakari (+5% Chaos DR)', '沙卡麗 (+5% 混沌減傷)'],
    ['Tukohama', '图克哈玛 (静止 +2% 回复 / +9% 物减)', 'Soul of Tukohama (Stationary +2% Regen / up to +9% PDR)', '圖克哈瑪 (靜止 +2% 回復 / +9% 物減)'],
    ['Garukhan', '绝望之母 (-60% 感电 / 免致盲瘫痪)', 'Soul of Garukhan (-60% Shock / Blind & Maim Immune)', '絕望之母 (-60% 感電 / 免致盲癱瘓)'],
    ['Yugul', '伊果 (-30% 诅咒 / -50% 反伤)', 'Soul of Yugul (-30% Curse / -50% Reflect)', '伊果 (-30% 詛咒 / -50% 反傷)'],
    ['Ryslatha', '瑞斯拉萨 (低血 +60% 药水回复)', 'Soul of Ryslatha (+60% Low Life Flask Recovery)', '瑞斯拉薩 (低血 +60% 藥水回復)'],
  ],
  enemyIsBoss: [
    ['None', t('zh-CN', 'config.enemyNormal'), t('en', 'config.enemyNormal'), t('zh-TW', 'config.enemyNormal')],
    ['Guardian', t('zh-CN', 'config.enemyGuardian'), t('en', 'config.enemyGuardian'), t('zh-TW', 'config.enemyGuardian')],
    ['Pinnacle', t('zh-CN', 'config.enemyPinnacle'), t('en', 'config.enemyPinnacle'), t('zh-TW', 'config.enemyPinnacle')],
  ],
  cycloneElement: [
    ['NONE', '无', 'None', '無'],
    ['Cold', '冰霜', 'Cold', '冰冷'],
    ['Fire', '火焰', 'Fire', '火焰'],
    ['Lightning', '闪电', 'Lightning', '閃電'],
  ],
} as const;

export function configOptionKeywords(key: string): string[] {
  const options = configOptions[key as keyof typeof configOptions];
  return options?.flatMap(([, cn, en, tw]) => [cn, en, tw]) ?? [];
}

const SPIRIT_LABELS_TRILINGUAL: Record<SpiritBuffKey, readonly [string, string, string]> = {
  trinity: [
    '三位一体 / 三相生效（每 30 共鸣总增元素伤，≥250 触发品质加速）',
    'Trinity Active (More Ele Dmg per 30 Resonance, ≥250 Quality Speed)',
    '三相生效（每 30 共鳴更多元素傷害，≥250 觸發品質加速）',
  ],
  elementalconflux: ['元素汇流生效', 'Elemental Conflux Active', '元素匯流生效'],
  fallingthunder: [
    '霹雳闪 / 崩雷鸣：按消耗暴击球的闪电投射物阶段计算（联动启用暴击球加成）',
    'Falling Thunder: Charged Projectiles Mode (scales with Power Charges)',
    '崩雷鳴：按消耗暴擊球的閃電投射物階段計算（連動啟用暴擊球加成）',
  ],
  chargedstaff: ['充能杖生效', 'Charged Staff Active', '充能長杖生效'],
  chargeregulation: ['能量球调节生效', 'Charge Regulation Active', '能量球調節生效'],
  winddancer: ['风舞者生效', 'Wind Dancer Active', '風舞者生效'],
  scavengedplating: ['装甲回收生效', 'Scavenged Plating Active', '裝甲回收生效'],
  demonform: ['走火入魔生效', 'Demon Form Active', '走火入魔生效'],
};
/**
 * Matches a multi-word search query against EN, zh-CN, and zh-TW text candidates.
 * Normalizes query & haystack so Simplified/Traditional/case differences match seamlessly.
 */
export function matchesConfigSearchQuery(texts: readonly string[], query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return true;
  const normalize = (value: string) => value.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();
  const rawJoined = normalize(texts.filter(Boolean).join(' '));
  const haystack = `${rawJoined} ${toSimplifiedZh(rawJoined)} ${toTraditionalZh(rawJoined)}`.toLowerCase();
  const tokens = normalize(trimmed).split(/\s+/).filter(Boolean);
  return tokens.every(
    (tok) =>
      haystack.includes(tok) ||
      haystack.includes(toSimplifiedZh(tok)) ||
      haystack.includes(toTraditionalZh(tok)),
  );
}

/** PoE 2 1.0 Critical Weakness uses whole stacks, up to +10% total critical chance. */
export function clampPoe2CriticalWeaknessStacks(value: unknown): number {
  if (typeof value !== 'number' && typeof value !== 'string') return 10;
  return Math.max(0, Math.min(10, Math.trunc(Number(value) || 0)));
}

/** Zero means Fully Broken; positive whole values specify partial broken armour. */
export function clampPoe2ArmourBreakAmount(value: unknown): number {
  if (typeof value !== 'number' && typeof value !== 'string') return 0;
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)) : 0;
}

export function isPoe2EnemyArmourBrokenChecked(raw: Record<string, unknown> | undefined): boolean {
  const rawEnabled =
    raw?.conditionEnemyArmourBroken ??
    raw?.enemyIsArmourBroken ??
    raw?.conditionEnemyArmourFullyBroken;
  return Boolean(rawEnabled);
}

interface BuildMechanicsSignals {
  game: GameId;
  corpus: string;
  corpusNodeIds: ReadonlySet<number>;
  isAttack: boolean;
  isSpell: boolean;
  isMelee: boolean;
  isProjectile: boolean;
  hasAnyAttackSkill: boolean;
  hasAnySpellSkill: boolean;
  hasAnyProjectileSkill: boolean;
  isChannelling: boolean;
  hasTotem: boolean;
  hasMinionOrCompanion: boolean;
  hasCurseOrMark: boolean;
  hasWarcry: boolean;
  hasBrand: boolean;
  hasBanner: boolean;
  hasGuardSkill: boolean;
  hasSigilOfPower: boolean;
  hasActiveFlask: boolean;
  hasSilverFlask: boolean;
  hasConsecratedGroundFlask: boolean;
  hasCritInvestment: boolean;
  hasEvasionInvestment: boolean;
  hasPainAttunement: boolean;
  hasLowLifeSetup: boolean;
  hasFullManaCondition: boolean;
  dealsDamage: Record<DamageType, boolean>;
  anySkillDealsDamage: Record<DamageType, boolean>;
  hasIgnite: boolean;
  hasBleed: boolean;
  hasPoison: boolean;
  hasImpale: boolean;
}

const STANDARD_CHAOS_PRESETS = new Set([0, 15, 25, 30]);

function extractBuildSignals(build: Build, calc?: CalcOutput | null): BuildMechanicsSignals {
  const game = build.game;
  const tree = getTreeForGame(game, build.tree.treeVersion);
  const timelessAnnotations = buildTimelessNodeAnnotations(build, tree);
  const gemDefs = getGemsForGame(game);
  const gemById = new Map(gemDefs.map((g) => [g.id, g]));
  const gemByAlt = new Map(
    gemDefs.flatMap((g) => (g.altIds ?? []).map((alt) => [alt.toLowerCase(), g] as const)),
  );

  const activeNodeIds = new Set<number>([
    ...build.tree.allocatedNodeIds,
    ...(game === 'poe2'
      ? getWeaponSetNodeIds(build.tree, build.activeWeaponSet)
      : []),
  ]);
  const corpusNodeIds = new Set<number>([
    ...activeNodeIds,
    ...(game === 'poe2' ? getAllWeaponSetNodeIds(build.tree) : []),
  ]);

  const anointNodes = collectAllocatedAnointNodes(build, tree, activeNodeIds);
  const allocatedNodes = [
    ...[...corpusNodeIds].map((id) => tree.nodes[id]).filter((n): n is NonNullable<typeof n> => Boolean(n)),
    ...anointNodes,
  ];

  const corpusParts: string[] = [
    build.classId,
    build.ascendancyId,
    build.config.customMods,
  ];

  let hasResoluteTechnique = false;
  let hasPainAttunement = false;
  for (const baseNode of allocatedNodes) {
    const node = resolvePassiveNodeForClass(baseNode, game, build.classId, build.ascendancyId);
    const ann = timelessAnnotations.get(baseNode.id);
    if (activeNodeIds.has(node.id)) {
      const enLower = (ann?.mode === 'replace' ? ann.newNameEn ?? '' : node.name.en).trim().toLowerCase();
      if (enLower === 'resolute technique') hasResoluteTechnique = true;
      if (enLower === 'pain attunement') hasPainAttunement = true;
    }
    if (ann?.mode === 'replace' || ann?.mode === 'add') {
      corpusParts.push(
        ann.newNameEn ?? '',
        ann.newNameZh ?? '',
        ann.newNameZhTw ?? '',
        ...ann.stats,
        ...(ann.statsZh ?? []),
        ...(ann.statsZhTw ?? []),
      );
      if (ann.mode === 'replace') continue;
    }
    corpusParts.push(node.name.en, node.name.zh, node.name.zhTw ?? '');
    const override = build.tree.nodeOverrides?.[node.id];
    if (override) {
      if (override.name) corpusParts.push(override.name);
      corpusParts.push(...override.stats);
    } else {
      corpusParts.push(...node.stats, ...(node.statsZh ?? []), ...(node.statsZhTw ?? []));
    }
    if (node.variantEffects?.length) {
      const selectedVariant = getSelectedPassiveVariantEffect(node, build.tree.masteryEffects?.[node.id]);
      const variants = selectedVariant ? [selectedVariant] : node.variantEffects;
      for (const variant of variants) {
        corpusParts.push(
          variant.name.en,
          variant.name.zh,
          variant.name.zhTw ?? '',
          ...variant.stats,
          ...(variant.statsZh ?? []),
          ...(variant.statsZhTw ?? []),
        );
      }
    }
  }

  for (const masteryText of Object.values(build.tree.masteryEffects ?? {})) {
    if (masteryText) corpusParts.push(masteryText);
  }

  let hasActiveFlask = false;
  let hasSilverFlask = false;
  let hasConsecratedGroundFlask = false;
  const poe2RunesDataset = game === 'poe2' ? getPoe2RunesData() : null;

  for (const [slot, itemId] of Object.entries(build.equipped)) {
    if (!itemId) continue;
    const item = build.items[itemId];
    if (!item) continue;
    if (slot.startsWith('Flask ') || slot.startsWith('Charm ')) {
      if (build.activeFlaskSlots?.[slot as keyof typeof build.equipped]) {
        hasActiveFlask = true;
      }
      if (/silver flask|真银药剂/i.test(item.baseName) || /onslaught/i.test(item.explicits.join(' '))) {
        hasSilverFlask = true;
      }
      if (/sulphur flask|bottled faith|硫磺药剂|瓶中信仰/i.test(`${item.name} ${item.baseName}`)) {
        hasConsecratedGroundFlask = true;
      }
    }
    corpusParts.push(item.name, item.nameZh ?? '', item.nameZhTw ?? '', item.baseName, ...item.implicits, ...item.explicits);
    if (game === 'poe2' && item.runes?.length) {
      for (const runeName of item.runes) {
        if (!runeName) continue;
        corpusParts.push(runeName);
        const resolvedRune = resolvePoe2RuneEffectForItem(runeName, slot, item, poe2RunesDataset);
        if (resolvedRune) {
          corpusParts.push(...resolvedRune.lines, ...resolvedRune.bonded);
        }
      }
    }
  }

  for (const [sockIdStr, itemId] of Object.entries(build.tree.socketedJewels ?? {})) {
    const sockId = Number(sockIdStr);
    if (!corpusNodeIds.has(sockId) && sockId < 65536) continue;
    const jewel = itemId ? build.items[itemId] : undefined;
    if (!jewel) continue;
    corpusParts.push(jewel.name, jewel.nameZh ?? '', jewel.nameZhTw ?? '', jewel.baseName, ...jewel.implicits, ...jewel.explicits);
  }

  let isAttack = calc?.offence?.skillType === 'Attack';
  let isSpell = calc?.offence?.skillType === 'Spell';
  let isMelee = false;
  let isProjectile = false;
  let hasAnyAttackSkill = false;
  let hasAnySpellSkill = false;
  let hasAnyProjectileSkill = false;
  let isChannelling = false;
  let hasTotem = false;
  let hasMinionOrCompanion = false;
  let hasCurseOrMark = false;
  let hasWarcry = false;
  let hasBrand = false;
  let hasBanner = false;
  let hasGuardSkill = false;
  let hasSigilOfPower = false;
  let hasFullManaCondition = false;

  const dmgByType = calc?.offence?.damageByType;
  const dealsDamage: Record<DamageType, boolean> = {
    Physical: (dmgByType?.Physical?.average ?? 0) > 0,
    Fire: (dmgByType?.Fire?.average ?? 0) > 0,
    Cold: (dmgByType?.Cold?.average ?? 0) > 0,
    Lightning: (dmgByType?.Lightning?.average ?? 0) > 0,
    Chaos: (dmgByType?.Chaos?.average ?? 0) > 0,
  };
  const anySkillDealsDamage: Record<DamageType, boolean> = {
    Physical: false, Fire: false, Cold: false, Lightning: false, Chaos: false,
  };

  for (const grp of build.skills) {
    if (!grp.enabled) continue;
    const isMainGroup = grp.id === build.mainSkillGroupId;
    for (const gm of grp.gems) {
      if (!gm.enabled) continue;
      const def =
        gemById.get(gm.gemId) ??
        gemByAlt.get(gm.gemId.toLowerCase()) ??
        (gm.nameSpec ? gemDefs.find((d) => d.name.en === gm.nameSpec) : undefined);
      corpusParts.push(gm.nameSpec ?? '', gm.gemId);
      if (
        gm.gemId === 'poe2_sigilofpower' ||
        gm.gemId === 'poe1_sigilofpower' ||
        /sigil\s*of\s*power|威能法印|咒符之力/i.test(gm.nameSpec ?? '')
      ) {
        hasSigilOfPower = true;
      }
      if (!def) continue;
      if ([def.skillData, ...Object.values(def.levelScaling ?? {}).map(level => level.skillData),
          ...def.parts?.flatMap(part => [part.skillData, ...Object.values(part.levels ?? {}).map(level => level.skillData)]) ?? []]
        .some(data => data?.decayPerSecond || data?.decayRemovedPerSecond)) corpusParts.push('decay');
      corpusParts.push(def.name.en, def.name.zh, def.name.zhTw ?? '', ...def.stats);
      if ((def.skillTypes ?? []).some((st) => /empowersother/i.test(st))) {
        corpusParts.push('empowersother');
      }
      const modGroups = [
        def.compiledMods,
        ...Object.values(def.levelScaling ?? {}).map((level) => level.compiledMods),
        ...(def.parts ?? []).flatMap((part) => [
          part.compiledMods,
          ...Object.values(part.levels ?? {}).map((level) => level.compiledMods),
        ]),
      ];
      for (const mods of modGroups) {
        for (const mod of mods ?? []) {
          // Compiled gem modifiers inherit the gem as their source. Runtime
          // rows carrying an explicit source field must identify a source.
          if (!mod || ('source' in mod && (typeof mod.source !== 'string' || !mod.source.trim()))) continue;
          if (mod.name === 'WitheredAppliesToChaosHits' && mod.value) corpusParts.push(mod.name);
          for (const tag of mod.tags ?? []) {
            if (tag.type === 'Multiplier' && tag.var === 'HazardsTriggeredPast8s') corpusParts.push(tag.var);
            if (tag.type === 'Condition' && tag.var === 'FullMana' && !tag.neg) hasFullManaCondition = true;
          }
        }
      }
      const tagsLower = new Set([
        ...def.tags.map((t) => t.toLowerCase()),
        ...(def.skillTypes ?? []).map((t) => t.toLowerCase()),
      ]);
      const nameLower = def.name.en.toLowerCase();

      const projectile = (def.modFlags & ModFlag.Projectile) !== 0 || tagsLower.has('projectile');
      if (def.category === 'active') {
        const attack = (def.modFlags & ModFlag.Attack) !== 0 || tagsLower.has('attack');
        const spell = (def.modFlags & ModFlag.Spell) !== 0 || tagsLower.has('spell');
        hasAnyAttackSkill ||= attack;
        hasAnySpellSkill ||= spell;
        hasAnyProjectileSkill ||= projectile;
        if (isMainGroup) {
          isAttack ||= attack;
          isSpell ||= spell;
          isMelee ||= (def.modFlags & ModFlag.Melee) !== 0 || tagsLower.has('melee');
          isChannelling ||= tagsLower.has('channelling') || tagsLower.has('channel');
        }
      }
      if (isMainGroup) isProjectile ||= projectile;
      if (
        (def.keywordFlags & KeywordFlag.Totem) !== 0 ||
        tagsLower.has('totem') ||
        tagsLower.has('summonstotem') ||
        tagsLower.has('summonsattacktotem') ||
        nameLower.includes('totem') ||
        nameLower.includes('ballista')
      ) {
        hasTotem = true;
      }
      if (
        (def.keywordFlags & KeywordFlag.Minion) !== 0 ||
        Boolean(def.minionBase) ||
        tagsLower.has('minion') ||
        tagsLower.has('companion') ||
        tagsLower.has('createsminion') ||
        tagsLower.has('createscompanion')
      ) {
        hasMinionOrCompanion = true;
      }
      if (
        (def.keywordFlags & KeywordFlag.Curse) !== 0 ||
        tagsLower.has('curse') ||
        tagsLower.has('hex') ||
        tagsLower.has('mark') ||
        tagsLower.has('appliescurse')
      ) {
        hasCurseOrMark = true;
      }
      if ((def.keywordFlags & KeywordFlag.Warcry) !== 0 || tagsLower.has('warcry') || nameLower.includes('cry')) {
        hasWarcry = true;
      }
      if (tagsLower.has('brand') || nameLower.includes('brand')) {
        hasBrand = true;
      }
      if (tagsLower.has('banner') || nameLower.includes('banner')) {
        const canUseBannerGroup =
          build.game !== 'poe2' ||
          (() => {
            const thirdSetUnlocked = build.activeWeaponSet === 3 || hasPoe2AdditionalWeaponSet(build);
            const slotSet = getWeaponSetForSlot(grp.slot);
            if (slotSet !== null) return slotSet !== 3 || thirdSetUnlocked;
            if (!grp.weaponSets?.length) return true;
            return grp.weaponSets.some((set) => set !== 3 || thirdSetUnlocked);
          })();
        if (canUseBannerGroup) {
          hasBanner = true;
        }
      }
      if (
        tagsLower.has('guard') ||
        nameLower === 'molten shell' ||
        nameLower === 'vaal molten shell' ||
        nameLower === 'steelskin' ||
        nameLower === 'arcane cloak' ||
        nameLower === 'immortal call'
      ) {
        hasGuardSkill = true;
      }
      if (nameLower === 'sigil of power' || gm.gemId === 'poe2_sigilofpower' || gm.gemId === 'poe1_sigilofpower') {
        hasSigilOfPower = true;
      }

      if (def.category === 'active' || (!dmgByType && isMainGroup)) {
        for (const dt of ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
          if (def.baseDamage?.[dt] || tagsLower.has(dt.toLowerCase())) {
            if (def.category === 'active') anySkillDealsDamage[dt] = true;
            if (!dmgByType && isMainGroup) dealsDamage[dt] = true;
          }
        }
      }
    }
  }

  const corpus = corpusParts.join('\n').toLowerCase();

  const baseCritMult = game === 'poe2' ? 200 : 150;
  const hasCritInvestment =
    !hasResoluteTechnique &&
    ((calc?.offence?.critChance ?? 0) >= 15 ||
      (calc?.offence?.critMultiplier ?? baseCritMult) > baseCritMult + 15 ||
      /\bcritical strike\b|\bcritical hit\b|power charge|暴击|暴擊/.test(corpus));

  const hasEvasionInvestment =
    (calc?.defence?.evadeChance ?? 0) >= 15 ||
    (calc?.defence?.evasion ?? 0) >= 800 ||
    /\bevasion\b|\bevade\b|\bblind\b|闪避|閃避/.test(corpus);

  const lowLifeFrac = game === 'poe2' ? 0.35 : 0.5;
  const hasLowLifeSetup =
    hasPainAttunement ||
    Boolean(
      calc?.defence &&
        calc.defence.life > 0 &&
        calc.defence.lifeUnreserved > 0 &&
        calc.defence.lifeUnreserved <= calc.defence.life * lowLifeFrac + 1e-6,
    ) ||
    /\blow life\b|pain attunement|lorica|shavronne|petrified blood|coward's legacy|低血|苦痛灵曲/.test(corpus);

  return {
    game,
    corpus,
    corpusNodeIds,
    isAttack,
    isSpell,
    isMelee,
    isProjectile,
    hasAnyAttackSkill,
    hasAnySpellSkill,
    hasAnyProjectileSkill,
    isChannelling,
    hasTotem,
    hasMinionOrCompanion,
    hasCurseOrMark,
    hasWarcry,
    hasBrand,
    hasBanner,
    hasGuardSkill,
    hasSigilOfPower,
    hasActiveFlask,
    hasSilverFlask,
    hasConsecratedGroundFlask,
    hasCritInvestment,
    hasEvasionInvestment,
    hasPainAttunement,
    hasLowLifeSetup,
    hasFullManaCondition:
      hasFullManaCondition || /\bfull mana\b|above 90%.*mana|\bzenith\b|满魔力|滿魔力|天顶|極盛/.test(corpus),
    dealsDamage,
    anySkillDealsDamage,
    hasIgnite: (calc?.offence?.igniteDps ?? 0) > 0 || /\bignite\b|\bburning\b|点燃|點燃|燃烧/.test(corpus),
    hasBleed: (calc?.offence?.bleedDps ?? 0) > 0 || /\bbleed|\bbleeding\b|流血/.test(corpus),
    hasPoison: (calc?.offence?.poisonDps ?? 0) > 0 || /\bpoison/i.test(corpus),
    hasImpale: (calc?.offence?.impaleDps ?? 0) > 0 || /\bimpale\b|穿刺/.test(corpus),
  };
}

function isEnemyElementalResistCustomized(
  game: GameId,
  cfg: Build['config'],
  field: 'enemyFireResist' | 'enemyColdResist' | 'enemyLightningResist',
): boolean {
  const val = cfg[field];
  if (cfg.enemyIsBoss === 'Pinnacle') {
    return val !== 50 && !(game === 'poe2' && val === 75);
  }
  if (cfg.enemyIsBoss === 'Guardian') {
    return val !== 40 && !(game === 'poe2' && val === 75);
  }
  return val !== 0 && val !== 30;
}

export const FESTERING_WOUNDS_RAW_ALIASES = FESTERING_WOUNDS_CONFIG_SPEC.rawAliases;

export function supportsFesteringWounds(game: GameId, treeVersion?: string): boolean {
  return FESTERING_WOUNDS_CONFIG_SPEC.isSupported({ game, treeVersion });
}

export function getEffectiveFesteringWoundsStacks(cfg: {
  festeringWoundsStacks?: unknown;
  rawInputs?: Record<string, unknown>;
}): number {
  return FESTERING_WOUNDS_CONFIG_SPEC.resolve(cfg).value;
}

/**
 * Pure relevance & search analyzer for `ConfigTab`.
 * Inspects active `build` + `calc` (skills, passives, items, jewels, flasks, charges, ailments,
 * spirit, martial artist) and guarantees non-default user config overrides ALWAYS remain visible.
 */
export function analyzeConfigRelevance(
  build: Build,
  calc?: CalcOutput | null,
  options?: AnalyzeConfigRelevanceOptions,
): ConfigRelevanceResult {
  const relevantOnly = options?.relevantOnly ?? true;
  const searchQuery = options?.searchQuery ?? '';
  const cfg = build.config;
  const raw = cfg.rawInputs ?? {};
  const numeric = CONFIG_FIELDS[build.game];
  const customized = (spec: ConfigNumericFieldSpec) => {
    const value = spec.storedValue(cfg);
    return (value !== undefined && (spec.defaultToActorMaximum || spec.inherited || value !== spec.defaultValue))
      || (spec.enabledKey !== undefined && raw[spec.enabledKey] !== undefined);
  };
  const sig = extractBuildSignals(build, calc);
  const spiritRows = options?.spiritRows ?? buildSpiritSkillRows(build, calc);
  const martial = martialArtistControls(build);

  const controls: ConfigControlDescriptor[] = [];

  const pushControl = (def: {
    id: string;
    section: ConfigSectionId;
    game?: GameId;
    labelEn: string;
    labelZhCn: string;
    labelZhTw: string;
    keywords?: readonly string[];
    showOnSearch?: boolean;
    mechanicallyRelevant: boolean;
    isCustomized: boolean;
  }) => {
    if (def.game && def.game !== build.game) return;
    const relevant = def.mechanicallyRelevant || def.isCustomized;
    const keywords = [...(def.keywords ?? []), ...configOptionKeywords(def.id)];
    const matchesSearch = matchesConfigSearchQuery(
      [def.labelEn, def.labelZhCn, def.labelZhTw, ...keywords],
      searchQuery,
    );
    const showOnSearch = def.showOnSearch === true && /[\p{L}\p{N}]/u.test(searchQuery);
    const visible = matchesSearch && (!relevantOnly || relevant || showOnSearch);
    controls.push({
      id: def.id,
      section: def.section,
      game: def.game,
      labelEn: def.labelEn,
      labelZhCn: def.labelZhCn,
      labelZhTw: def.labelZhTw,
      keywords,
      mechanicallyRelevant: def.mechanicallyRelevant,
      relevant,
      isCustomized: def.isCustomized,
      matchesSearch,
      visible,
    });
  };

  if (build.game === 'poe1') {
    for (const [id, signal] of poe1SkillToggles) {
      const key = `config.${id}` as const;
      pushControl({
        id, section: 'buffsAndAilments', game: 'poe1',
        labelEn: t('en', key), labelZhCn: t('zh-CN', key), labelZhTw: t('zh-TW', key),
        keywords: [id], mechanicallyRelevant: signal.test(sig.corpus), isCustomized: raw[id] === true,
      });
    }
  }

  for (const [spec, signal] of additionalNumericControls(build.game)) {
    const { zhCn, en, zhTw } = spec.labels;
    pushControl({
      id: spec.canonicalRawKey, section: 'buffsAndAilments', game: spec.game,
      labelZhCn: zhCn, labelEn: en, labelZhTw: zhTw, keywords: spec.rawAliases,
      mechanicallyRelevant: signal.test(sig.corpus), isCustomized: customized(spec),
    });
  }

  // 1. PoE 2 Spirit & Charge Skill Rows
  if (build.game === 'poe2') {
    for (const row of spiritRows) {
      const special = row.specialKey ? SPIRIT_LABELS_TRILINGUAL[row.specialKey] : undefined;
      const labelEn = special ? special[1] : row.skillName.en;
      const labelZhCn = special ? special[0] : row.skillName.zh || row.skillName.en;
      const labelZhTw = special
        ? special[2]
        : row.skillName.zhTw || toTraditionalZh(row.skillName.zh || row.skillName.en);
      pushControl({
        id: `spirit:${row.groupId}:${row.instanceId}`,
        section: 'spirit',
        game: 'poe2',
        labelEn,
        labelZhCn,
        labelZhTw,
        keywords: ['spirit', '精魂', 'reservation', '保留', row.skillName.en, row.gemId,
          ...(row.specialKey ? configOptionKeywords(row.specialKey) : []),
          ...(row.specialKey === 'trinity' ? Object.values(POE2_TRINITY_RESONANCE_CONFIG_SPEC.labels) : []),
          ...(row.specialKey === 'elementalconflux' ? ['汇流元素', '匯流元素', 'Conflux Element'] : []),
          ...(row.specialKey === 'winddancer' ? ['层数', '層數', 'Stages'] : []),
          ...(row.specialKey === 'scavengedplating' || row.specialKey === 'demonform' ? ['层数', '層數', 'Stacks'] : []),
        ],
        mechanicallyRelevant: true,
        isCustomized: row.active || (row.specialKey === 'trinity' && customized(poe2.trinityResonance)) ||
          (row.specialKey === 'demonform' && customized(poe2.demonFormStacks)) ||
          (row.specialKey === 'winddancer' && customized(poe2.windDancerStacks)) ||
          (row.specialKey === 'scavengedplating' && customized(poe2.scavengedPlatingStacks)),
      });
    }
  }

  // 2. PoE 2 Martial Artist Combat Mechanics
  if (build.game === 'poe2' && martial.visible) {
    if (martial.mountain) {
      pushControl({
        id: 'haveMountainsTeachings',
        section: 'martialArtist',
        game: 'poe2',
        labelEn: "Have Mountain's Teachings (+15% more Attack Dmg, +50% more Stun Threshold)",
        labelZhCn: '山之教诲生效（攻击 +15% 总增 / 眩晕门槛 +50% 总增）',
        labelZhTw: '山之教誨生效（攻擊 +15% 更多 / 暈眩門檻 +50% 更多）',
        keywords: ['martial artist', 'way of the mountain', '武圣', '武聖', '高山之道'],
        mechanicallyRelevant: true,
        isCustomized: Boolean(cfg.haveMountainsTeachings),
      });
    }
    if (martial.form) {
      pushControl({
        id: 'hollowFormChannelDps',
        section: 'martialArtist',
        game: 'poe2',
        labelEn: 'Hollow Form: Sustained Channel Illusions DPS (3 illusions/cycle w/ Power Charges)',
        labelZhCn: '虚空魅影：按引导产影并行施放计算实战 DPS（启用暴击球时每次 3 幻影）',
        labelZhTw: '空無型態：按引導產生幻影並行施放計算實戰 DPS（啟用暴擊球時每次 3 個幻影）',
        keywords: ['martial artist', 'hollow form', '武圣', '武聖', '虚空魅影', '空無型態'],
        mechanicallyRelevant: true,
        isCustomized: Boolean(cfg.hollowFormChannelDps),
      });
    }
    if (martial.bells) {
      pushControl({
        id: 'hollowBellsTriggerDps',
        section: 'martialArtist',
        game: 'poe2',
        labelEn: 'Hollow Focus & Resonance: Sustained Bell Spawn & 0.5s Crit Trigger DPS',
        labelZhCn: '虚空钟灵 / 虚空和鸣：按产钟间隔与 0.5s 暴击冷却计算持续触发 DPS',
        labelZhTw: '空無專注 / 空無共鳴：按產鐘間隔與 0.5 秒暴擊冷卻計算持續觸發 DPS',
        keywords: ['martial artist', 'hollow focus', 'hollow resonance', '钟灵', '空無專注'],
        mechanicallyRelevant: true,
        isCustomized: Boolean(cfg.hollowBellsTriggerDps),
      });
    }
  }

  // 3. Combat & Charges
  pushControl({
    id: 'powerCharges',
    section: 'combat',
    labelEn: 'Power Charges',
    labelZhCn: '暴击球',
    labelZhTw: '暴擊球',
    keywords: ['charge', 'crit', '充能球', '能量球'],
    mechanicallyRelevant:
      sig.hasCritInvestment || /\bpower charge|inner conviction|charged staff|falling thunder|暴击球|暴擊球/.test(sig.corpus),
    isCustomized: Boolean(cfg.usePowerCharges) || (cfg.powerCharges !== 3 && cfg.powerCharges !== 0),
  });

  pushControl({
    id: 'frenzyCharges',
    section: 'combat',
    labelEn: 'Frenzy Charges',
    labelZhCn: '狂怒球',
    labelZhTw: '狂怒球',
    keywords: ['charge', 'attack speed', 'cast speed', '充能球', '能量球',
      ...(build.game === 'poe2' ? ['spiral volley', 'poe2_spiralvolley', '螺旋齐射', '螺旋齊射', 'consumes frenzy'] : [])],
    mechanicallyRelevant:
      (build.game === 'poe2' && /spiral volley|poe2_spiralvolley|螺旋齐射|螺旋齊射|consumes frenzy/.test(sig.corpus)) ||
      /\bfrenzy charge|\bblood rage\b|\bice bite\b|\bflicker strike\b|raider|warden|deadeye|trickster|masterful form|ralakesh|combat frenzy|狂怒球/.test(
        sig.corpus,
      ),
    isCustomized: Boolean(cfg.useFrenzyCharges) || (cfg.frenzyCharges !== 3 && cfg.frenzyCharges !== 0),
  });

  pushControl({
    id: 'conditionHitMeleeRecently',
    section: 'combat',
    game: 'poe2',
    labelEn: 'Hit with a Melee Attack Recently',
    labelZhCn: '近期使用近战攻击击中过敌人',
    labelZhTw: '近期使用近戰攻擊擊中過敵人',
    keywords: ['melee', 'hit melee recently', 'retreat', '近战', '近戰', '撤退', '近战击中'],
    mechanicallyRelevant: /\bretreat\b|撤退|hit\s+with\s+a\s+melee\s+attack\s+recently|dealt\s+a\s+melee\s+hit|近战.*击中|近戰.*擊中/i.test(sig.corpus),
    isCustomized: raw.conditionHitMeleeRecently === true,
  });

  pushControl({
    id: 'enduranceCharges',
    section: 'combat',
    labelEn: 'Endurance Charges',
    labelZhCn: '耐力球',
    labelZhTw: '耐力球',
    keywords: ['charge', 'physical damage reduction', '充能球', '能量球'],
    mechanicallyRelevant:
      /\bendurance charge|\benduring cry\b|\bimmortal call\b|juggernaut|chieftain|hierophant|masterful form|ralakesh|耐力球/.test(
        sig.corpus,
      ),
    isCustomized:
      Boolean(cfg.useEnduranceCharges) || (cfg.enduranceCharges !== 3 && cfg.enduranceCharges !== 0),
  });

  pushControl({
    id: 'onslaught',
    section: 'combat',
    labelEn: 'Onslaught (+20% Attack/Cast/Move Speed)',
    labelZhCn: '猛攻 (+20% 攻击/施法/移动速度)',
    labelZhTw: '猛攻 (+20% 攻擊/施放/移動速度)',
    keywords: ['silver flask', 'speed', '猛攻', '真银药剂', '白銀藥劑'],
    mechanicallyRelevant:
      sig.hasSilverFlask || /\bonslaught\b|graceful assault|perseverance|death rush|猛攻/.test(sig.corpus),
    isCustomized: Boolean(cfg.onslaught),
  });

  pushControl({
    id: 'enemyShocked',
    section: 'combat',
    labelEn: 'Enemy is Shocked',
    labelZhCn: '敌人处于感电状态',
    labelZhTw: '敵人處於感電狀態',
    keywords: ['shock', 'lightning', 'ailment', 'skitterbots', '感电', '感電', '感电增伤'],
    mechanicallyRelevant:
      sig.dealsDamage.Lightning ||
      /\bshock|skitterbots|stormweaver|shaper of storms|oath of spring|yoke of suffering|感电|感電/.test(
        sig.corpus,
      ),
    isCustomized:
      Boolean(cfg.enemyShocked) ||
      (cfg.shockValue !== 20 && cfg.shockValue !== 15 && cfg.shockValue !== 50 && cfg.shockValue !== 0),
  });

  pushControl({
    id: 'rage',
    section: 'combat',
    labelEn: 'Rage Stacks (1% more Attack Dmg each)',
    labelZhCn: '怒火层数（每层 +1% 攻击总增）',
    labelZhTw: '盛怒層數（每層 +1% 更多攻擊傷害）',
    keywords: ['rage', 'berserk', 'berserker', 'attack', '怒火', '盛怒'],
    mechanicallyRelevant:
      (sig.isAttack || sig.hasAnyAttackSkill) &&
      /\brage\b|\bberserk\b|berserker|kaom's spirit|chainbreaker|warlord's mark|怒火|盛怒/.test(sig.corpus),
    isCustomized: customized(numeric.rage),
  });

  pushControl({
    id: 'fortified',
    section: 'combat',
    labelEn: 'Fortified (1% less Hit Dmg Taken / stack)',
    labelZhCn: '护体层数（每层 -1% 击中承伤）',
    labelZhTw: '護體層數（每層 -1% 承受擊中傷害）',
    keywords: ['fortify', 'fortification', 'champion', 'melee', '护体', '護體'],
    mechanicallyRelevant:
      /\bfortif|champion|kingmaker|celestial brace|护体|護體/.test(sig.corpus) ||
      (build.game === 'poe1' && sig.isAttack && sig.isMelee),
    isCustomized:
      Boolean(cfg.fortified) || (cfg.fortificationStacks !== undefined && cfg.fortificationStacks !== 20),
  });

  pushControl({
    id: 'guardAmount',
    section: 'combat',
    game: 'poe2',
    labelEn: 'Guard',
    labelZhCn: '护卫',
    labelZhTw: '防衛',
    keywords: ['guard', '护卫', '防衛'],
    mechanicallyRelevant: /\bguard\b|护卫|防衛/.test(sig.corpus) || (calc?.defence?.guard ?? 0) > 0,
    isCustomized: (cfg.guardAmount ?? (Number(raw.guardAmount) || 0)) > 0,
  });

  pushControl({
    id: 'reservedNightguard',
    section: 'combat',
    game: 'poe2',
    labelEn: 'Reserved Nightguard',
    labelZhCn: '已预留夜卫',
    labelZhTw: '已預留夜衛',
    keywords: ['nightguard', 'embrace the night', 'reservation', '夜卫', '夜衛'],
    mechanicallyRelevant: /nightguard|embrace the night|夜卫|夜衛/.test(sig.corpus) || (calc?.defence?.nightguard ?? 0) > 0,
    isCustomized: (cfg.reservedNightguard ?? (Number(raw.reservedNightguard ?? raw.reservedDarkness) || 0)) > 0,
  });

  pushControl({
    id: 'activeGuardSkill',
    section: 'combat',
    game: 'poe1',
    labelEn: 'Active Guard Skill (Molten Shell / Steelskin / Arcane Cloak)',
    labelZhCn: '防卫技能（熔岩护盾 / 钢铁之肤 / 奥术斗篷）',
    labelZhTw: '防衛技能（熔岩護盾 / 鋼筋鐵骨 / 秘能披風）',
    keywords: ['guard', 'molten shell', 'steelskin', 'arcane cloak', '防卫', '防衛'],
    mechanicallyRelevant: sig.hasGuardSkill,
    isCustomized: Boolean(cfg.activeGuardSkill && cfg.activeGuardSkill !== 'None'),
  });

  pushControl({
    id: 'bandit',
    section: 'combat',
    game: 'poe1',
    labelEn: t('en', 'config.bandit'),
    labelZhCn: t('zh-CN', 'config.bandit'),
    labelZhTw: t('zh-TW', 'config.bandit'),
    keywords: ['Bandits', 'bandit', 'alira', 'oak', 'kraityn', '盗贼', '盜賊'],
    mechanicallyRelevant: Boolean(build.bandit && build.bandit !== 'None'),
    isCustomized: Boolean(build.bandit && build.bandit !== 'None'),
  });

  if (build.game === 'poe2' && !isPoe2Pre1Tree(build.tree.treeVersion)) {
    const defaultMartyr = build.level >= POE2_MARTYR_MIN_LEVEL;
    const isCustomized =
      typeof cfg.poe2MartyrPassivePoint === 'boolean' && cfg.poe2MartyrPassivePoint !== defaultMartyr;
    pushControl({
      id: 'poe2MartyrPassivePoint',
      section: 'combat',
      game: 'poe2',
      labelEn: 'Martyr of the First Edict (+1 Passive Skill Point)',
      labelZhCn: '第一法令的殉道者（+1 额外普通天赋点）',
      labelZhTw: '第一法令的殉道者（+1 額外共用天賦點）',
      keywords: [
        'martyr',
        'first edict',
        'mote',
        'passive point',
        'skill point',
        '殉道者',
        '第一法令',
        '额外天赋点',
        '額外天賦點',
      ],
      mechanicallyRelevant: defaultMartyr,
      isCustomized,
    });
  }

  pushControl({
    id: 'allyInPresence',
    section: 'combat',
    labelEn: 'Ally in your Presence (Nearby Allies)',
    labelZhCn: '友军在场（存在范围内有友军）',
    labelZhTw: '友軍在場（存在範圍內有友軍）',
    keywords: [
      'multiplierNearbyAlly',
      'NearbyAlly',
      'Ally in your Presence',
      'Allies in your Presence',
      'nearby Allies',
      'nearby Ally',
      'Presence Present',
      '慑魂英气',
      '氣場四散',
      '友军在场',
      '友軍在場',
      '友方在場',
      '存在范围内有友军',
      '存在範圍內有友軍',
      '存在範圍內有友方',
      '周围友军',
      '周圍友軍',
      '附近友方',
      '在场友军数量',
      '在場友軍數量',
      'Rallying Cry',
      '激励战吼',
    ],
    mechanicallyRelevant: Boolean(
      calc?.allyPresence?.allyInPresence ||
        (calc?.allies?.length ?? 0) > 0 ||
        sig.hasMinionOrCompanion ||
        sig.hasBanner ||
        (cfg.importedPartyMods?.length ?? 0) > 0 ||
        /\bally\b|\ballies\b|nearby ally|in your presence|友军|友軍|友方|盟友/.test(sig.corpus),
    ),
    isCustomized:
      cfg.rawInputs?.multiplierNearbyAlly !== undefined ||
      cfg.rawInputs?.conditionAllyInPresence !== undefined,
  });

  pushControl({
    id: 'companionInPresence',
    section: 'combat',
    game: 'poe2',
    labelEn: 'Companion in your Presence',
    labelZhCn: '伙伴在场（存在范围内有伙伴）',
    labelZhTw: '夥伴在場（存在範圍內有夥伴／盟友）',
    keywords: [
      'companionInPresence',
      'CompanionInPresence',
      'Companion is in your Presence',
      'Presence of your Companion',
      '伙伴在场',
      '夥伴在場',
      '盟友在你的存在範圍內',
      'Tame Beast',
      '驯服野兽',
      '馴服野獸',
    ],
    mechanicallyRelevant: Boolean(
      calc?.allyPresence?.hasCompanion ||
        calc?.allyPresence?.companionInPresence ||
        /\bcompanion\b|tame beast|伙伴|夥伴|驯服野兽|馴服野獸/.test(sig.corpus),
    ),
    isCustomized:
      cfg.rawInputs?.companionInPresence !== undefined ||
      cfg.rawInputs?.conditionCompanionInPresence !== undefined,
  });

  pushControl({
    id: 'pantheonMajor',
    section: 'combat',
    game: 'poe1',
    labelEn: 'Pantheon Major (Brine King / Lunaris / Solaris / Arakaali)',
    labelZhCn: '众神殿·主神（惊海之王 / 月影 / 日耀 / 暗影女皇）',
    labelZhTw: '眾神殿·主神（驚海之王 / 月影 / 日耀 / 暗影女皇）',
    keywords: ['pantheon', 'brine king', 'lunaris', 'solaris', 'arakaali', '众神殿', '眾神殿'],
    mechanicallyRelevant: Boolean(cfg.pantheonMajor && cfg.pantheonMajor !== 'None'),
    isCustomized: Boolean(cfg.pantheonMajor && cfg.pantheonMajor !== 'None'),
  });

  pushControl({
    id: 'pantheonMinor',
    section: 'combat',
    game: 'poe1',
    labelEn: 'Pantheon Minor (Abberath / Gruthkul / Ralakesh / Shakari / Tukohama / Garukhan)',
    labelZhCn: '众神殿·次神（艾贝拉斯 / 格鲁斯寇 / 沙卡丽 / 图克哈玛）',
    labelZhTw: '眾神殿·次神（艾貝拉斯 / 格魯斯寇 / 沙卡麗 / 圖克哈瑪）',
    keywords: ['pantheon', 'abberath', 'gruthkul', 'ralakesh', 'shakari', 'tukohama', 'garukhan', '众神殿', '眾神殿'],
    mechanicallyRelevant: Boolean(cfg.pantheonMinor && cfg.pantheonMinor !== 'None'),
    isCustomized: Boolean(cfg.pantheonMinor && cfg.pantheonMinor !== 'None'),
  });

  // 4. Enemy Parameters
  pushControl({
    id: 'enemyIsBoss',
    section: 'enemy',
    labelEn: 'Is the enemy a Boss? (Standard / Guardian / Uber Pinnacle)',
    labelZhCn: '敌人类型 (普通怪物 / 守卫首领 / 超级终局首领)',
    labelZhTw: '敵人類型 (普通怪物 / 守衛首領 / 終極首領)',
    keywords: ['boss', 'pinnacle', 'guardian', 'uber', '首领', '首領', '头目', '頭目'],
    mechanicallyRelevant: true,
    isCustomized: cfg.enemyIsBoss === 'None',
  });

  pushControl({
    id: 'enemyLevel',
    section: 'enemy',
    labelEn: 'Enemy Level',
    labelZhCn: '敌人等级',
    labelZhTw: '敵人等級',
    keywords: ['enemy level', 'monster level', '怪物等级', '怪物等級'],
    mechanicallyRelevant: true,
    isCustomized: cfg.enemyLevel !== 84 && cfg.enemyLevel !== 82,
  });

  pushControl({
    id: 'enemyFireResist',
    section: 'enemy',
    labelEn: 'Enemy Fire Resistance %',
    labelZhCn: '敌人火焰抗性 %',
    labelZhTw: '敵人火焰抗性 %',
    keywords: ['fire resist', 'fire res', 'enemy resist', '火抗', '火焰抗性'],
    mechanicallyRelevant: sig.dealsDamage.Fire,
    isCustomized: isEnemyElementalResistCustomized(build.game, cfg, 'enemyFireResist'),
  });

  pushControl({
    id: 'enemyColdResist',
    section: 'enemy',
    labelEn: 'Enemy Cold Resistance %',
    labelZhCn: '敌人冰霜抗性 %',
    labelZhTw: '敵人冰冷抗性 %',
    keywords: ['cold resist', 'cold res', 'enemy resist', '冰抗', '冰霜抗性', '冰冷抗性'],
    mechanicallyRelevant: sig.dealsDamage.Cold,
    isCustomized: isEnemyElementalResistCustomized(build.game, cfg, 'enemyColdResist'),
  });

  pushControl({
    id: 'enemyLightningResist',
    section: 'enemy',
    labelEn: 'Enemy Lightning Resistance %',
    labelZhCn: '敌人闪电抗性 %',
    labelZhTw: '敵人閃電抗性 %',
    keywords: ['lightning resist', 'light res', 'Ltng. Res %', 'enemy resist', '雷抗', '电抗', '閃電抗性'],
    mechanicallyRelevant: sig.dealsDamage.Lightning,
    isCustomized: isEnemyElementalResistCustomized(build.game, cfg, 'enemyLightningResist'),
  });

  pushControl({
    id: 'enemyChaosResist',
    section: 'enemy',
    labelEn: 'Enemy Chaos Resistance %',
    labelZhCn: '敌人混沌抗性 %',
    labelZhTw: '敵人混沌抗性 %',
    keywords: ['chaos resist', 'chaos res', 'enemy resist', '混抗', '混沌抗性'],
    mechanicallyRelevant: sig.dealsDamage.Chaos || sig.hasPoison,
    isCustomized: !STANDARD_CHAOS_PRESETS.has(cfg.enemyChaosResist),
  });

  const defaultEnemyDefences = resolveDefaultEnemyDefences(
    build.game,
    cfg.enemyIsBoss,
    cfg.enemyLevel,
    { isUber: Boolean(raw.__enemyIsUber) },
  );

  pushControl({
    id: 'enemyArmour',
    section: 'enemy',
    labelEn: 'Enemy Armour',
    labelZhCn: '敌人护甲',
    labelZhTw: '敵人護甲',
    keywords: ['enemy armour', 'armor', 'pdr', '敌人护甲', '敵人護甲', '物理减伤'],
    mechanicallyRelevant: sig.dealsDamage.Physical || sig.hasImpale,
    isCustomized: cfg.enemyArmour !== defaultEnemyDefences.enemyArmour,
  });

  pushControl({
    id: 'enemyEvasion',
    section: 'enemy',
    labelEn: 'Enemy Evasion',
    labelZhCn: '敌人闪避',
    labelZhTw: '敵人閃避',
    keywords: ['enemy evasion', 'accuracy', 'hit chance', '敌人闪避', '敵人閃避', '命中', '闪避'],
    mechanicallyRelevant: sig.isAttack,
    isCustomized: cfg.enemyEvasion !== defaultEnemyDefences.enemyEvasion,
  });

  // 5. Endgame Buffs, Debuffs, Ailments & Combat Conditions
  pushControl({
    id: 'parryActive',
    section: 'buffsAndAilments',
    game: 'poe2',
    labelEn: 'Enemy is Parried (50% more Attack Damage taken, cannot Evade)',
    labelZhCn: '敌人处于被招架状态（受到的攻击伤害总增 50%，无法闪避攻击）',
    labelZhTw: '敵人處於被招架狀態（受到的攻擊傷害更多 50%，無法閃避攻擊）',
    keywords: ['parry', 'parried', 'greentusk', 'engage', 'buckler', '招架', '被招架', '翠绿獠牙', '翠綠獠牙'],
    mechanicallyRelevant: /\bparr(?:y|ied)\b|greentusk|翠绿獠牙|翠綠獠牙|招架|buckler\b/i.test(sig.corpus),
    isCustomized: raw.parryActive === true,
  });

  pushControl({
    id: 'conditionBoosted',
    section: 'buffsAndAilments',
    game: 'poe2',
    labelEn: 'Skill is Boosted (counts as Empowered)',
    labelZhCn: '技能处于加持状态（同时视为强化技能）',
    labelZhTw: '技能處於加持狀態（同時視為強化技能）',
    keywords: [
      'boosted',
      'empowered',
      'ancestral',
      'vampiric',
      'holyflame',
      'lunaris',
      'runic',
      'for battle',
      'for justice',
      'for honour',
      'eviscerate',
      '加持',
      '加持技能',
      '强化',
      '強化',
      '为了战斗',
      '為了戰鬥',
      '为了正义',
      '為了正義',
      '为了荣誉',
      '為了榮譽',
      '剔骨',
    ],
    mechanicallyRelevant:
      Boolean(raw.conditionBoosted) ||
      /\bboosted\b|ancestrally boosted|vampirically boosted|holyflame boosted|lunaris boosted|runically boosted|for battle|for justice|for honour|加持|为了战斗|為了戰鬥|为了正义|為了正義|为了荣誉|為了榮譽|增幅技能/i.test(
        sig.corpus,
      ),
    isCustomized: Boolean(raw.conditionBoosted),
  });

  pushControl({
    id: 'conditionEmpowered',
    section: 'buffsAndAilments',
    game: 'poe2',
    labelEn: 'Skill is Empowered',
    labelZhCn: '技能处于强化状态',
    labelZhTw: '技能處於強化狀態',
    keywords: [
      'empowered',
      'empowered attack',
      'boosted',
      'warcry',
      'intimidate',
      'infernal cry',
      'rakiata',
      'unerring power',
      'crushing fear',
      'hail',
      'cremating cries',
      '强化',
      '強化',
      '强化攻击',
      '強化攻擊',
      '加持',
      '威吓',
      '威嚇',
      '战吼',
      '戰吼',
      '炽焰战吼',
      '熾焰戰吼',
    ],
    mechanicallyRelevant:
      Boolean(raw.conditionEmpowered) ||
      Boolean(raw.conditionBoosted) ||
      /\bempowered\b|empowersother|infernal cry|intimidate|seismic cry|fortifying cry|ancestral cry|ferocious roar|arctic howl|echoing strikes|slicing winds|barrage|mana tempest|rakiata|unerring power|强化攻击|強化攻擊|强化技能|強化技能|威吓|威嚇|炼狱战吼|煉獄戰吼/i.test(
        sig.corpus,
      ),
    isCustomized: Boolean(raw.conditionEmpowered),
  });

  pushControl({
    id: 'conditionHitByEnemyOnLowLifeInPast8Seconds',
    section: 'buffsAndAilments',
    game: 'poe2',
    labelEn: 'Were you hit by an enemy while you were on Low Life in the past 8 seconds?',
    labelZhCn: '过去 8 秒内，你是否在低血状态下被敌人击中？',
    labelZhTw: '過去 8 秒內，你是否在低血狀態下被敵人擊中？',
    keywords: ['pain attunement', '8 seconds', '苦痛灵曲', '苦痛靈曲'],
    mechanicallyRelevant: sig.hasPainAttunement ||
      /pain attunement|苦痛灵曲|苦痛靈曲|hit by an enemy when on low life/.test(sig.corpus),
    isCustomized: Boolean(cfg.rawInputs?.conditionHitByEnemyOnLowLifeInPast8Seconds),
  });
  pushControl({
    id: 'conditionLowLife',
    section: 'buffsAndAilments',
    labelEn: 'On Low Life',
    labelZhCn: '处于低血状态',
    labelZhTw: '處於低血狀態',
    keywords: ['low life', '低血', ...(build.game === 'poe1' ? [
      'petrified blood', 'Pain Attunement grants 30% more Spell Damage', '苦痛灵曲提供 30% 更多法术伤害', '苦痛靈曲提供 30% 更多法術傷害',
    ] : [])],
    mechanicallyRelevant: sig.hasLowLifeSetup,
    isCustomized: Boolean(cfg.conditionLowLife),
  });

  pushControl({
    id: 'conditionFullLife',
    section: 'buffsAndAilments',
    labelEn: 'Are you on Full Life?',
    labelZhCn: '处于满血状态',
    labelZhTw: '處於滿血狀態',
    keywords: ['full life', 'damage on full life', '满血', '滿血'],
    mechanicallyRelevant: /\bfull life\b|满血|滿血/.test(sig.corpus),
    isCustomized: Boolean(cfg.conditionFullLife || raw.conditionFullLife),
  });

  pushControl({
    id: 'conditionFullMana',
    section: 'buffsAndAilments',
    labelEn: 'Are you on Full Mana? (>90% Mana, e.g. Zenith)',
    labelZhCn: '处于满魔力状态 (>90% 魔力 · 触发天顶等)',
    labelZhTw: '處於滿魔力狀態 (>90% 魔力・觸發極盛等)',
    keywords: ['full mana', 'zenith', '90%', 'mana', '满魔力', '滿魔力', '天顶', '極盛'],
    mechanicallyRelevant: sig.hasFullManaCondition,
    isCustomized: Boolean(raw.conditionFullMana),
  });

  // Skill movement penalties are unconditional. Their Chinese text starts with “移动时使用技能”.
  const movingCorpus = sig.corpus
    .replace(/movement speed penalty from using [^\n]*skills while moving/gi, '')
    .replace(/(?:移动时)?使用[^\n]*技能[^\n]*移动速度惩罚/g, '')
    .replace(/(?:移動時)?使用[^\n]*技能[^\n]*移動速度懲罰/g, '');
  pushControl({
    id: 'conditionMoving',
    section: 'buffsAndAilments',
    labelEn: 'Are you always moving?',
    labelZhCn: '处于移动状态',
    labelZhTw: '處於移動狀態',
    keywords: [
      'moving', 'while moving', 'always moving', 'conditionMoving',
      '移动', '移动时', '处于移动状态', '保持移动', '移動', '移動時', '處於移動狀態', '保持移動',
    ],
    showOnSearch: true,
    mechanicallyRelevant: /\bwhile\s+(?:you\s+are\s+)?moving\b|移动时|移動時/i.test(movingCorpus),
    isCustomized: Boolean(raw.conditionMoving),
  });

  pushControl({
    id: 'conditionStationary',
    section: 'buffsAndAilments',
    labelEn: 'Time spent stationary (s)',
    labelZhCn: '处于静止状态时间（秒）',
    labelZhTw: '處於靜止狀態時間（秒）',
    keywords: [
      'stationary', 'while stationary', 'time spent stationary', 'conditionStationary',
      '静止', '静止时', '静止时间', '处于静止状态', '站立', '靜止', '靜止時', '靜止時間', '處於靜止狀態',
    ],
    showOnSearch: true,
    mechanicallyRelevant:
      /\bwhile\s+(?:you\s+are\s+)?stationary\b|\bper\s+second\s+you(?:'ve|\s+have)\s+been\s+stationary\b|静止时|靜止時|静止状态|靜止狀態|静止不动时|靜止不動時|站立时|站立時|每静止一秒|每靜止一秒|根据你站立的时间|根據你站立的時間/i.test(sig.corpus) ||
      cfg.pantheonMinor === 'Tukohama',
    isCustomized: (typeof raw.multiplierStationarySeconds === 'number' && raw.multiplierStationarySeconds > 0) ||
      Boolean(raw.conditionStationary),
  });

  pushControl({
    id: 'buffArcaneSurge',
    section: 'buffsAndAilments',
    labelEn: 'Arcane Surge (+20% Cast Speed / +30% Mana Regen)',
    labelZhCn: '秘术增强 (+20% 施法速度 / +30% 魔力回复)',
    labelZhTw: '秘術增強 (+20% 施放速度 / +30% 魔力回復)',
    keywords: ['arcane surge', 'hierophant', 'stormweaver', 'spell', '秘术增强', '秘術增強'],
    mechanicallyRelevant:
      /\barcane surge\b|arcane capacitor|hierophant|stormweaver|秘术增强|秘術增強/.test(sig.corpus),
    isCustomized: Boolean(cfg.buffArcaneSurge),
  });

  pushControl({
    id: 'buffTailwind',
    section: 'buffsAndAilments',
    game: 'poe1',
    labelEn: 'Tailwind (+8% Action Speed)',
    labelZhCn: '顺风 (+8% 行动速度 / 攻速施速移速更多)',
    labelZhTw: '順風 (+8% 行動速度)',
    keywords: ['tailwind', 'deadeye', 'gathering winds', '顺风', '順風', '提尾流'],
    mechanicallyRelevant: /\btailwind\b|gathering winds|deadeye|顺风|順風/.test(sig.corpus),
    isCustomized: Boolean(cfg.buffTailwind),
  });

  pushControl({
    id: 'multiplierTailwind',
    section: 'buffsAndAilments',
    game: 'poe2',
    labelEn: 'Tailwind Stacks (0–10)',
    labelZhCn: '顺风层数 (0–10, 锐眼加速/闪避)',
    labelZhTw: '順風層數 (0–10, 銳眼加速/閃避)',
    keywords: ['Deadeye Speed & Evasion', 'tailwind', 'deadeye', 'gathering winds', '顺风', '順風'],
    mechanicallyRelevant: /\btailwind\b|gathering winds|deadeye|顺风|順風/.test(sig.corpus),
    isCustomized: Number(raw.multiplierTailwind ?? 0) > 0,
  });

  pushControl({
    id: 'multiplierCombo',
    section: 'buffsAndAilments',
    game: 'poe2',
    labelEn: 'Combo Count (Quarterstaff)',
    labelZhCn: '连击数（节杖 / 武术连击）',
    labelZhTw: '連擊數（長杖 / 武術連擊）',
    keywords: ['Martial Skills', 'combo', 'tempest bell', 'quarterstaff', 'monk', '连击', '連擊'],
    mechanicallyRelevant: /\bcombo\b|tempest bell|culmination|连击|連擊/.test(sig.corpus),
    isCustomized: customized(poe2.combo),
  });

  pushControl({
    id: 'multiplierHazardsTriggeredPast8s',
    section: 'buffsAndAilments',
    game: 'poe2',
    labelEn: '# of Hazards triggered in past 8s',
    labelZhCn: '过去 8 秒内触发的危害数',
    labelZhTw: '過去 8 秒內觸發的危害數',
    keywords: ['hazards', 'HazardsTriggeredPast8s', 'Escalating Mayhem', 'Mechanical Genius', '危害'],
    mechanicallyRelevant: /hazardstriggeredpast8s|escalating mayhem|mechanical genius|hazards? triggered.*(?:8|eight)|危害/.test(sig.corpus),
    isCustomized: raw.multiplierHazardsTriggeredPast8s !== undefined,
  });

  pushControl({
    id: 'enemyIntimidated',
    section: 'buffsAndAilments',
    labelEn: 'Enemy Intimidated (+10% Attack Dmg Taken)',
    labelZhCn: '敌人被恐吓 (+10% 承受攻击伤害)',
    labelZhTw: '敵人被恐嚇 (+10% 承受攻擊傷害)',
    keywords: ['intimidate', 'attack', 'awakened melee', 'belt of the deceiver', '恐吓', '恐嚇'],
    mechanicallyRelevant: (sig.isAttack || sig.hasAnyAttackSkill) && /\bintimidat|champion|first to strike|恐吓|恐嚇/.test(sig.corpus),
    isCustomized: Boolean(cfg.enemyIntimidated),
  });

  pushControl({
    id: 'enemyUnnerved',
    section: 'buffsAndAilments',
    labelEn: 'Enemy Unnerved (+10% Spell Dmg Taken)',
    labelZhCn: '敌人被胆怯 (+10% 承受法术伤害)',
    labelZhTw: '敵人被膽怯 (+10% 承受法術傷害)',
    keywords: ['unnerve', 'spell', '胆怯', '膽怯'],
    mechanicallyRelevant: (sig.isSpell || sig.hasAnySpellSkill) && /\bunnerv|胆怯|膽怯/.test(sig.corpus),
    isCustomized: Boolean(cfg.enemyUnnerved),
  });

  pushControl({
    id: 'witheredStacks',
    section: 'buffsAndAilments',
    labelEn: build.game === 'poe2' ? 'Withered Stacks (0–10, +5% DoT Taken per stack)' : 'Withered Stacks (0–15, +6% Chaos Dmg Taken per stack)',
    labelZhCn: build.game === 'poe2' ? '凋零层数（0–10，每层承受持续伤害 +5%）' : '凋零层数 (0–15, 每层+6%混沌承伤)',
    labelZhTw: build.game === 'poe2' ? '凋零層數（0–10，每層承受持續傷害 +5%）' : '凋零層數 (0–15, 每層+6%混沌承傷)',
    keywords: ['wither', 'withered', 'chaos', 'poison', 'occultist', 'pathfinder', '凋零', '枯萎'],
    mechanicallyRelevant:
      sig.dealsDamage.Chaos || sig.hasPoison ||
      (build.game === 'poe2' && (sig.hasIgnite || sig.hasBleed)) ||
      /\bwither|occultist|pathfinder|凋零|枯萎/.test(sig.corpus),
    isCustomized: customized(numeric.witheredStacks),
  });

  pushControl({
    id: 'witheredStacksFromYou',
    section: 'buffsAndAilments',
    game: 'poe2',
    labelEn: 'Withered stacks from you',
    labelZhCn: '由你施加的凋零层数',
    labelZhTw: '由你施加的凋零層數',
    keywords: ['withered', 'WitheredAppliesToChaosHits', 'Withering Disintegration', '凋零'],
    mechanicallyRelevant: /witheredappliestochaoshits|withering disintegration|withered you inflict.*chaos hit|你施加的凋零.*混[沌浊濁].*击|你施加的凋零.*混沌.*擊/.test(sig.corpus),
    isCustomized: customized(poe2.witheredStacksFromYou),
  });

  if (supportsFesteringWounds(build.game, build.tree?.treeVersion)) {
    const { typedField, min, max, labels } = FESTERING_WOUNDS_CONFIG_SPEC;
    pushControl({
      id: typedField,
      section: 'buffsAndAilments',
      game: 'poe2',
      labelEn: `Festering Wounds on enemy (${min}–${max}, 2% more Poison Effect per stack)`,
      labelZhCn: `${labels.zhCn}（${min}–${max}，每层中毒效果总增 2%）`,
      labelZhTw: `${labels.zhTw}（${min}–${max}，每層中毒效果更多 2%）`,
      keywords: ['festering', 'festering wounds', 'poison', 'impale', 'extract', '溃烂伤口', '潰爛傷口', '穿刺', '中毒'],
      showOnSearch: true,
      mechanicallyRelevant: sig.hasPoison || /\bfestering\s*wounds?\b|溃烂伤口|潰爛傷口|extract.*impale|提取.*穿刺/i.test(sig.corpus),
      isCustomized: getEffectiveFesteringWoundsStacks(cfg) > 0,
    });
  }

  const exposureLines = build.game === 'poe2'
    ? sig.corpus.split('\n').filter(line => /\bexposure\b|曝露|曝光|曝[曬晒]/.test(line))
    : [];
  const hasElementalExposure = build.game === 'poe2' && (
    /\bfrost\s*bomb\b|\bprimal\s*strikes\b/.test(sig.corpus) ||
    exposureLines.some(line => /\belemental\b|\ball elements\b|元素/.test(line))
  );

  pushControl({
    id: 'enemyFireExposure',
    section: 'buffsAndAilments',
    labelEn: build.game === 'poe2' ? 'Fire Exposure (-20%)' : 'Fire Exposure (base -10%, -35% with Mastermind of Discord)',
    labelZhCn: build.game === 'poe2' ? '火焰曝露 (-20%)' : '火焰曝露 基础 -10%（点出混沌天才升华 -35%）',
    labelZhTw: build.game === 'poe2' ? '火焰曝露 (-20%)' : '火焰曝露 基礎 -10%（點出混沌天才昇華 -35%）',
    keywords: ['fire exposure', ...(build.game === 'poe1' ? ['elementalist', '元素使'] : []), 'wave of conviction', '火焰曝露', '火焰曝光'],
    mechanicallyRelevant:
      sig.dealsDamage.Fire || sig.anySkillDealsDamage.Fire || hasElementalExposure ||
      exposureLines.some(line => /\bfire\b|火焰/.test(line)),
    isCustomized: Boolean(cfg.enemyFireExposure),
  });

  pushControl({
    id: 'enemyColdExposure',
    section: 'buffsAndAilments',
    labelEn: build.game === 'poe2' ? 'Cold Exposure (-20%)' : 'Cold Exposure (base -10%, -35% with Mastermind of Discord)',
    labelZhCn: build.game === 'poe2' ? '冰霜曝露 (-20%)' : '冰霜曝露 基础 -10%（点出混沌天才升华 -35%）',
    labelZhTw: build.game === 'poe2' ? '冰冷曝露 (-20%)' : '冰冷曝露 基礎 -10%（點出混沌天才昇華 -35%）',
    keywords: ['cold exposure', ...(build.game === 'poe1' ? ['elementalist', '元素使'] : []), 'frost bomb', 'hydrosphere', '冰霜曝露', '冰冷曝露'],
    mechanicallyRelevant:
      sig.dealsDamage.Cold || sig.anySkillDealsDamage.Cold || hasElementalExposure ||
      exposureLines.some(line => /\bcold\b|冰霜|冰冷/.test(line)),
    isCustomized: Boolean(cfg.enemyColdExposure),
  });

  pushControl({
    id: 'enemyLightningExposure',
    section: 'buffsAndAilments',
    labelEn: build.game === 'poe2' ? 'Lightning Exposure (-20%)' : 'Lightning Exposure (base -10%, -35% with Mastermind of Discord)',
    labelZhCn: build.game === 'poe2' ? '闪电曝露 (-20%)' : '闪电曝露 基础 -10%（点出混沌天才升华 -35%）',
    labelZhTw: build.game === 'poe2' ? '閃電曝露 (-20%)' : '閃電曝露 基礎 -10%（點出混沌天才昇華 -35%）',
    keywords: ['lightning exposure', ...(build.game === 'poe1' ? ['elementalist', '元素使'] : []), 'wave of conviction', 'hydrosphere', '闪电曝露', '閃電曝露'],
    mechanicallyRelevant:
      sig.dealsDamage.Lightning || sig.anySkillDealsDamage.Lightning || hasElementalExposure ||
      exposureLines.some(line => /\blightning\b|闪电|閃電/.test(line)),
    isCustomized: Boolean(cfg.enemyLightningExposure),
  });

  pushControl({
    id: 'enemyBlinded',
    section: 'buffsAndAilments',
    labelEn: 'Enemy Blinded (-20% Enemy Accuracy)',
    labelZhCn: '敌人被致盲 (-20% 敌人命中, 提升闪避率)',
    labelZhTw: '敵人被致盲 (-20% 敵人命中, 提升閃避率)',
    keywords: ['blind', 'saboteur', 'flesh and stone', 'stibnite', 'evasion', '致盲'],
    mechanicallyRelevant:
      (sig.hasEvasionInvestment && /\bblind|saboteur|born in the shadows|flesh and stone|stibnite|致盲/.test(sig.corpus)) ||
      /\bblinded\b/.test(sig.corpus),
    isCustomized: Boolean(cfg.enemyBlinded),
  });

  pushControl({
    id: 'enemyTaunted',
    section: 'buffsAndAilments',
    labelEn: 'Enemy Taunted (Worthy Foe)',
    labelZhCn: '敌人被嘲讽（触发冠军值得敬畏的对手等增伤/必中）',
    labelZhTw: '敵人被嘲諷（觸發冠軍可敬的對手等增傷/必中）',
    keywords: ['taunt', 'champion', 'worthy foe', 'warcry', 'totem', '嘲讽', '嘲諷'],
    mechanicallyRelevant: /\btaunt|worthy foe|conqueror|champion|嘲讽|嘲諷/.test(sig.corpus),
    isCustomized: Boolean(cfg.enemyTaunted),
  });

  pushControl({
    id: 'playerChilled',
    section: 'buffsAndAilments',
    labelEn: 'Are you Chilled? (Self-Chill / Winterweave Reverse Chill)',
    labelZhCn: '你处于冰缓状态 (自冰缓 / 配合冬织等反转行动速度)',
    labelZhTw: '你處於冰緩狀態 (自冰緩 / 配合冬織等反轉行動速度)',
    keywords: [
      '自身冰缓幅度', 'Effect of Chill on you',
      ...(build.game === 'poe2' ? [
        '默认 30 上限 50', '預設 30 上限 50', 'default 30 max 50',
        '由自身施加冰缓 (叠加你的冰缓幅度词缀)', '由自身施加冰緩 (疊加你的冰緩幅度詞綴)', 'Did you Chill yourself? (adds Chill Magnitude)',
      ] : ['默认 10 上限 30', '預設 10 上限 30', 'default 10 max 30']),
      'self chill',
      'self-chill',
      'chilled',
      'reverse chill',
      'winterweave',
      'sierran inheritance',
      'call of the void',
      'fulcrum',
      'auxium',
      'icefang orbit',
      'action speed',
      '自冰缓',
      '自冰緩',
      '冬织',
      '冬織',
      '冬日之织',
      '冬日之織',
      '山岭的传承',
      '山嶺的傳承',
      '虚空召唤',
      '虛空召喚',
      '支点',
      '支點',
      '冰牙指环',
      '冰牙指環',
    ],
    mechanicallyRelevant:
      /winterweave|sierran inheritance|call of the void|fulcrum|auxium|icefang orbit|effect of chill on you is reversed|while you are chilled|while chilled|on chilled ground|(?:increased|reduced) effect of chill on you|unaffected by chill|冬织|冬織|冬日之织|冬日之織|山岭的传承|山嶺的傳承|虚空召唤|虛空召喚|支点|支點|冰牙指环|冰牙指環|冰缓效果反转|冰緩效果反轉/.test(
        sig.corpus,
      ),
    isCustomized:
      Boolean(raw.conditionChilled) ||
      Boolean(raw.conditionOnChilledGround) ||
      Boolean(raw.conditionSelfChill) ||
      Number(raw.conditionChilledEffect ?? 0) > 0,
  });

  const hasAscendancySkill = (id: string, name: string) => build.skills.some(group => group.enabled &&
    group.gems.some(gem => gem.enabled && (gem.gemId === id || gem.nameSpec === name || gem.gemId === name)));
  pushControl({
    id: 'Unbound', section: 'buffsAndAilments', game: 'poe2',
    labelEn: 'Are you Unbound? (Unbound Avatar)', labelZhCn: '不羁化身生效（无缚状态）', labelZhTw: '無縛化身生效（無縛狀態）',
    keywords: ['Invoker', 'and I Shall Rage', '祈求者', '祈靈者', '无缚化身', '不羈化身'],
    mechanicallyRelevant: sig.corpusNodeIds.has(64031) ||
      hasAscendancySkill('poe2_ascendancyunboundavatar', 'Unbound Avatar'),
    isCustomized: Boolean(raw.Unbound),
  });
  pushControl({
    id: 'onLeyline', section: 'buffsAndAilments', game: 'poe2',
    labelEn: 'Are you on a Leyline?', labelZhCn: '是否站在地脉上', labelZhTw: '是否站在地脈上',
    keywords: ['Leylines', 'onLeyline', 'OnLeyline', 'Runic Ward', "Cadigan's Forge", '地脉', '地脈', '符文结界', '符文保護', '符文結界'],
    mechanicallyRelevant: build.skills.some(group => group.enabled && group.gems.some(gem => gem.enabled &&
      (gem.gemId === 'poe2_leylines' || gem.gemId === 'LeylinesPlayer' || gem.gemId === 'SkillGemLeylines' || gem.nameSpec === 'Leylines'))) ||
      (sig.corpusNodeIds.has(15622) && String(build.tree.masteryEffects?.[15622]) === '53147'),
    isCustomized: Boolean(raw.onLeyline),
  });
  pushControl({
    id: 'multiplierPoisonsConverted', section: 'buffsAndAilments', game: 'poe2',
    labelEn: 'Poisons Converted (Acidic Concoction)', labelZhCn: '酸性灵药转化的中毒层数', labelZhTw: '酸性靈藥轉化的中毒層數',
    keywords: ['Pathfinder', 'Acidic Concoction', '追猎者', '追獵者', '酸蚀药剂', '酸性調合'],
    mechanicallyRelevant: hasAscendancySkill('poe2_ascendancypoisonousconcoction', 'Acidic Concoction') ||
      (sig.corpusNodeIds.has(57141) && build.tree.masteryEffects[57141] === '58379'),
    isCustomized: Number(raw.multiplierPoisonsConverted ?? 0) > 0,
  });

  pushControl({
    id: 'adhesiveGrenadesStationary', section: 'buffsAndAilments', game: 'poe2',
    labelEn: '# of seconds stationary', labelZhCn: '榴弹停留秒数', labelZhTw: '擲彈停留秒數',
    keywords: ['adhesive', 'grenades', 'stationary', '榴弹', '擲彈', '胶粘榴弹', '黏性擲彈', '手雷', '手榴彈'],
    mechanicallyRelevant: build.skills.some(group => group.enabled &&
      group.gems.some(gem => gem.enabled && gem.gemId === 'poe2_adhesivegrenadessupporttwo')),
    isCustomized: Number(cfg.adhesiveGrenadesStationary ?? raw.adhesiveGrenadesStationary ?? 0) > 0,
  });

  pushControl({
    id: 'multiplierLifeSpentRecently', section: 'buffsAndAilments',
    labelEn: 'Life Spent Recently (past 4s)', labelZhCn: '近期消耗的生命（过去 4 秒）', labelZhTw: '近期消耗的生命（過去 4 秒）',
    keywords: ['LifeSpentRecently', 'life spent', 'sacrifice of blood', 'tecrod', 'undying hate', '鲜血牺牲', '鮮血犧牲', '特克罗德', '特克罗', '泰克羅德', '消耗生命', '不朽之恨'],
    mechanicallyRelevant: /life\s+spent\s+(?:recently|in\s+the\s+past\s+\d+\s+seconds?)|sacrifice\s+of\s+blood|tecrod|鲜血牺牲|鮮血犧牲|(?:近期|过去\s*\d+\s*秒|過去\s*\d+\s*秒)[^\n]*消耗[^\n]*生命/i.test(sig.corpus),
    isCustomized: customized(numeric.lifeSpentRecently),
  });
  pushControl({
    id: 'multiplierPiercedCount', section: 'buffsAndAilments',
    labelEn: '# of Pierced Enemies', labelZhCn: '投射物已穿透敌人数', labelZhTw: '投射物已穿透敵人數',
    keywords: ['skillPierceCount', 'PiercedCount', 'pierce', 'pierced', 'drillneck', 'times pierced', '穿透', '穿透敌人', '穿透敵人', '穿透次数', '穿透次數', '穿心'],
    mechanicallyRelevant: /(?:for\s+each|per)\s+(?:pierced\s+enemy|enemy\s+pierced|time\s+they(?:'ve|\s+have)\s+pierced)|piercedcount|\bpierce\s+(?:i|iii|1|3)\b|穿透后|穿透後|每穿透|每次穿透|穿透敌人数|穿透敵人數|穿透次数|穿透次數/i.test(sig.corpus),
    isCustomized: customized(numeric.skillPierceCount),
  });
  pushControl({
    id: 'enemyPinned', section: 'buffsAndAilments', game: 'poe2',
    labelEn: 'Enemy Pinned', labelZhCn: '敌人处于定身状态', labelZhTw: '敵人處於定身狀態',
    keywords: ['pin', 'pinned', 'bushwhack', 'tactician', 'immobilised', '定身', '钉身', '釘身'],
    mechanicallyRelevant: /\bpinned\b|\bpin\b|bushwhack|定身|钉身|釘身/i.test(sig.corpus),
    isCustomized: Boolean(raw.conditionEnemyPinned),
  });
  pushControl({
    id: 'enemyDazed', section: 'buffsAndAilments', game: 'poe2',
    labelEn: 'Enemy Dazed', labelZhCn: '敌人处于恍惚状态', labelZhTw: '敵人處於恍惚狀態',
    keywords: ['daze', 'dazed', '恍惚', '目眩'],
    mechanicallyRelevant: /\bdazed?\b|恍惚|目眩/i.test(sig.corpus),
    isCustomized: Boolean(raw.conditionEnemyDazed),
  });

  const hasDecay = calc?.offence.decayUptimeRatio !== undefined ||
    /decay|essence\s*drain|contagion|profane|腐朽/.test(sig.corpus);
  const decayConfigured = Boolean(cfg.conditionEnemyAlwaysDecayed ??
    raw.conditionEnemyAlwaysDecayed ?? raw.conditionEnemyHasDecay) ||
    Number(cfg.decayInflictedPerSecond ?? raw.decayInflictedPerSecond ?? 0) > 0;
  pushControl({
    id: 'conditionEnemyAlwaysDecayed', section: 'buffsAndAilments', game: 'poe2',
    labelEn: 'Enemy always has Decay', labelZhCn: '敌人始终处于腐朽状态', labelZhTw: '敵人始終處於腐朽狀態',
    keywords: ['decay', '腐朽'], mechanicallyRelevant: hasDecay, isCustomized: decayConfigured,
  });
  pushControl({
    id: 'decayInflictedPerSecond', section: 'buffsAndAilments', game: 'poe2',
    labelEn: 'Additional Decay inflicted /s', labelZhCn: '额外每秒施加腐朽', labelZhTw: '額外每秒施加腐朽',
    keywords: ['decay', '腐朽'], mechanicallyRelevant: hasDecay, isCustomized: decayConfigured,
  });

  const hasCyclone = /cyclone|旋风斩|旋風斬/.test(sig.corpus);
  pushControl({
    id: 'cycloneElement', section: 'buffsAndAilments', game: 'poe2',
    labelEn: 'Cyclone Elemental Ground', labelZhCn: '旋风斩元素地面', labelZhTw: '旋風斬元素地面',
    keywords: ['cyclone', 'elemental', 'ground', '旋风斩', '旋風斬', '元素地面'],
    mechanicallyRelevant: hasCyclone,
    isCustomized: raw.cycloneElement === 'Cold' || raw.cycloneElement === 'Fire' || raw.cycloneElement === 'Lightning',
  });
  pushControl({
    id: 'multiplierCurrentLifePercentage', section: 'buffsAndAilments', game: 'poe2',
    labelEn: 'Current Life %', labelZhCn: '当前生命百分比 (%)', labelZhTw: '當前生命百分比 (%)',
    keywords: ['blood nova', 'sevira', 'current life', '鲜血新星', '塞维拉', '瑟薇拉', '当前生命'],
    mechanicallyRelevant: /blood\s*nova|sevira'?s\s*devotion|鲜血新星|鮮血新星|塞维拉的虔诚|瑟薇拉的虔誠/.test(sig.corpus),
    isCustomized: raw.multiplierCurrentLifePercentage !== undefined && Number(raw.multiplierCurrentLifePercentage) !== 100,
  });
  pushControl({
    id: 'conditionHighMana', section: 'buffsAndAilments', game: 'poe2',
    labelEn: 'Always on High Mana',
    labelZhCn: '处于高魔力状态',
    labelZhTw: '處於高魔力狀態',
    keywords: ['high mana', 'pyromantic', '高魔力', '烈焰契约', '烈焰契約'],
    mechanicallyRelevant: /high\s*mana|pyromantic|烈焰契约|烈焰契約/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionHighMana),
  });
  pushControl({
    id: 'monsterPower', section: 'buffsAndAilments', game: 'poe2',
    labelEn: 'Monster Power', labelZhCn: '怪物强度 (Monster Power)', labelZhTw: '怪物強度 (Monster Power)',
    keywords: ['monster power', 'corrupted blood', 'corrupting cry', 'twisted pact', 'meta', '怪物强度', '腐化之血', '腐化战吼'],
    mechanicallyRelevant: (calc?.offence.corruptedBlood ?? 0) > 0 || (calc?.offence.maxEnergy ?? 0) > 0 ||
      /corrupting\s*cry|twisted\s*pact|corrupted\s*blood|cast\s*on|invocation|腐化之血|腐化战吼|扭曲契约/.test(sig.corpus),
    isCustomized: raw.monsterPower !== undefined && Number(raw.monsterPower) > 0 && Number(raw.monsterPower) !== 20,
  });
  pushControl({
    id: 'multiplierSacrificialFlame', section: 'buffsAndAilments', game: 'poe2',
    labelEn: poe2ConfigCounts.multiplierSacrificialFlame.label[1],
    labelZhCn: poe2ConfigCounts.multiplierSacrificialFlame.label[0],
    labelZhTw: poe2ConfigCounts.multiplierSacrificialFlame.label[2],
    keywords: ['sacrificial flame', 'infernal step', 'oro', '献祭之焰', '地狱阔步', '歐羅', '欧罗'],
    mechanicallyRelevant: (calc?.offence.selfHitDamageTaken ?? 0) > 0 ||
      /sacrificial\s*flame|infernal\s*step|oro'?s\s*sacrifice|献祭之焰|地狱阔步|煉獄步伐/.test(sig.corpus),
    isCustomized: customized(poe2.sacrificialFlame),
  });
  for (const [id, keywords, source] of [
    ['multiplierSatiated', ['Satiated', 'Sanguine Rite', 'Vampiric Embrace', '饱足', '飽足', '鲜血仪式', '鮮血儀式', '吸血之拥', '吸血之擁'],
      /satiated|sanguine\s+rite|vampiric\s+embrace|[饱飽]足|[鲜鮮]血[仪儀]式|吸血之[拥擁]/],
    ['multiplierEnemyFrozenPast8s', ['EnemyFrozenPast8s', "per Enemy you've Frozen in the past 8 seconds", 'Blessing of the Moon', '月之赐福', '月之賜福'],
      /enemyfrozenpast8s|frozen\s+in\s+the\s+past\s+8\s+seconds|blessing\s+of\s+the\s+moon|月之[赐賜]福|[过過]去\s*8\s*秒[内內].*冰[冻凍]/],
  ] as const) {
    const { label: [labelZhCn, labelEn, labelZhTw], spec } = poe2ConfigCounts[id];
    pushControl({
      id, section: 'buffsAndAilments', game: 'poe2', labelEn, labelZhCn, labelZhTw, keywords,
      mechanicallyRelevant: source.test(sig.corpus),
      isCustomized: customized(spec),
    });
  }
  pushControl({
    id: 'multiplierLeviathanScale', section: 'buffsAndAilments', game: 'poe2',
    labelEn: '# of Leviathan Scales', labelZhCn: '利维坦鳞片层数', labelZhTw: '利維坦鱗片層數',
    keywords: ['leviathan', 'scale', '利维坦', '利維坦'],
    mechanicallyRelevant: /leviathan\s*scale|利维坦|利維坦/.test(sig.corpus),
    isCustomized: customized(poe2.leviathanScale),
  });
  pushControl({
    id: 'multiplierDarkWhisper', section: 'buffsAndAilments', game: 'poe2',
    labelEn: '# of Dark Whispers', labelZhCn: '暗影低语层数', labelZhTw: '暗影低語層數',
    keywords: ['dark whisper', '暗影低语', '暗影低語'],
    mechanicallyRelevant: /dark\s*whisper|暗影低语|暗影低語/.test(sig.corpus),
    isCustomized: raw.multiplierDarkWhisper !== undefined && Number(raw.multiplierDarkWhisper) !== 10,
  });
  const hasUsedLifeFlask8s = /uhtred'?s\s*rite|used\s+a?\s*life\s+flask\s+in\s+(?:the\s+)?past\s+8\s+seconds|乌崔德的仪式|烏特雷的儀式|过去\s*8\s*秒内使用过生命药剂|過去\s*8\s*秒內使用過生命藥劑/.test(sig.corpus);
  const hasUsedManaFlask8s = /uhtred'?s\s*rite|used\s+a?\s*mana\s+flask\s+in\s+(?:the\s+)?past\s+8\s+seconds|乌崔德的仪式|烏特雷的儀式|过去\s*8\s*秒内使用过魔力药剂|過去\s*8\s*秒內使用過魔力藥劑/.test(sig.corpus);
  pushControl({
    id: 'conditionUsedLifeFlaskInPast8Sec', section: 'buffsAndAilments', game: 'poe2',
    labelEn: 'Used Life Flask in past 8s', labelZhCn: '过去 8 秒内使用过生命药剂', labelZhTw: '過去 8 秒內使用過生命藥劑',
    keywords: ['life flask', '8 seconds', 'uhtred', '生命药剂', '生命藥劑'],
    mechanicallyRelevant: hasUsedLifeFlask8s,
    isCustomized: Boolean(raw.conditionUsedLifeFlaskInPast8Sec),
  });
  pushControl({
    id: 'conditionUsedManaFlaskInPast8Sec', section: 'buffsAndAilments', game: 'poe2',
    labelEn: 'Used Mana Flask in past 8s', labelZhCn: '过去 8 秒内使用过魔力药剂', labelZhTw: '過去 8 秒內使用過魔力藥劑',
    keywords: ['mana flask', '8 seconds', 'uhtred', '魔力药剂', '魔力藥劑'],
    mechanicallyRelevant: hasUsedManaFlask8s,
    isCustomized: Boolean(raw.conditionUsedManaFlaskInPast8Sec),
  });
  pushControl({
    id: 'bloodwellChargesConsumed', section: 'buffsAndAilments', game: 'poe2',
    labelEn: 'Flask charges consumed for Bloodwell', labelZhCn: '血井消耗的药剂充能数', labelZhTw: '鮮血之井消耗的藥劑充能數',
    keywords: ['bloodwell', 'cradle of blood', 'anemic flask', '血井', '鮮血之井', '血色摇篮', '鮮血搖籃', '贫血药剂', '貧血藥劑'],
    mechanicallyRelevant: /\bbloodwell\b|cradle\s+of\s+blood|血井|鮮血之井|血色摇篮|鮮血搖籃/.test(sig.corpus),
    isCustomized: raw.bloodwellChargesConsumed !== undefined && raw.bloodwellChargesConsumed !== '',
  });
  pushControl({
    id: 'multiplierBoltsReloadedPer4Seconds', section: 'buffsAndAilments', game: 'poe2',
    labelEn: '# Bolts reloaded past 4s', labelZhCn: '过去 4 秒重装弩矢数（覆写）', labelZhTw: '過去 4 秒裝填弩箭數（覆寫）',
    keywords: ['rapid clip', 'bolts reloaded', '4 seconds', '快速箭匣', '迅敏彈匣'],
    mechanicallyRelevant: /rapid\s*clip|快速箭匣|迅敏彈匣/.test(sig.corpus),
    isCustomized: raw.multiplierBoltsReloadedPer4Seconds !== undefined,
  });
  pushControl({
    id: 'multiplierBoltsReloadedPer8Seconds', section: 'buffsAndAilments', game: 'poe2',
    labelEn: '# Bolts reloaded past 8s', labelZhCn: '过去 8 秒重装弩矢数（覆写）', labelZhTw: '過去 8 秒裝填弩箭數（覆寫）',
    keywords: ['fresh clip', 'bolts reloaded', '8 seconds', '新装箭匣', '全新彈夾'],
    mechanicallyRelevant: /fresh\s*clip|新装箭匣|全新彈夾/.test(sig.corpus),
    isCustomized: raw.multiplierBoltsReloadedPer8Seconds !== undefined,
  });

  pushControl({
    id: 'enemyChilled',
    section: 'buffsAndAilments',
    labelEn: t('en', 'config.enemyChilled'),
    labelZhCn: t('zh-CN', 'config.enemyChilled'),
    labelZhTw: t('zh-TW', 'config.enemyChilled'),
    keywords: ['chill', 'cold', 'skitterbots', 'hypothermia', 'bonechill', '冰缓', '冰緩'],
    mechanicallyRelevant:
      sig.dealsDamage.Cold || /\bchill|hypothermia|bonechill|skitterbots|冰缓|冰緩/.test(sig.corpus),
    isCustomized: Boolean(cfg.enemyChilled),
  });

  pushControl({
    id: 'enemyFrozen',
    section: 'buffsAndAilments',
    labelEn: 'Enemy Frozen',
    labelZhCn: '敌人处于冰冻状态',
    labelZhTw: '敵人處於冰凍狀態',
    keywords: ['freeze', 'frozen', 'heatshiver', 'cold', '冰冻', '冰凍', '冻结', '凍結'],
    mechanicallyRelevant: /\bfrozen\b|\bfreeze\b|heatshiver|冰冻|冰凍|冻结|凍結/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionEnemyFrozen),
  });

  pushControl({
    id: 'enemyIgnited',
    section: 'buffsAndAilments',
    labelEn: 'Enemy Ignited / Burning',
    labelZhCn: '敌人处于点燃 / 燃烧状态',
    labelZhTw: '敵人處於點燃 / 燃燒狀態',
    keywords: ['ignite', 'burning', 'fire', 'immolate', '点燃', '點燃', '燃烧', '燃燒'],
    mechanicallyRelevant: sig.hasIgnite,
    isCustomized: Boolean(raw.conditionEnemyIgnited),
  });

  pushControl({
    id: 'enemyBleeding',
    section: 'buffsAndAilments',
    labelEn: 'Enemy Bleeding',
    labelZhCn: '敌人处于流血状态',
    labelZhTw: '敵人處於流血狀態',
    keywords: ['bleed', 'bleeding', 'bloodlust', 'gladiator', '流血'],
    mechanicallyRelevant: sig.hasBleed,
    isCustomized: Boolean(raw.conditionEnemyBleeding),
  });

  pushControl({
    id: 'enemyPoisoned',
    section: 'buffsAndAilments',
    labelEn: 'Enemy Poisoned',
    labelZhCn: '敌人处于中毒状态',
    labelZhTw: '敵人處於中毒狀態',
    keywords: ['poison', 'poisoned', 'vile toxins', 'assassin', 'pathfinder', '中毒'],
    mechanicallyRelevant: sig.hasPoison,
    isCustomized: Boolean(raw.conditionEnemyPoisoned),
  });

  pushControl({
    id: 'enemyCursed',
    section: 'buffsAndAilments',
    labelEn: 'Enemy Cursed / Marked',
    labelZhCn: '敌人处于被诅咒 / 印记状态',
    labelZhTw: '敵人處於被詛咒 / 印記狀態',
    keywords: ['curse', 'hex', 'mark', 'occultist', '诅咒', '詛咒', '印记', '印記'],
    mechanicallyRelevant: sig.hasCurseOrMark || /\bcursed\b|诅咒|詛咒/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionEnemyCursed),
  });

  pushControl({
    id: 'enemyMaimed',
    section: 'buffsAndAilments',
    labelEn: 'Enemy Maimed',
    labelZhCn: '敌人处于瘫痪状态',
    labelZhTw: '敵人處於癱瘓狀態',
    keywords: ['maim', 'maimed', 'physical', '瘫痪', '癱瘓', '残废'],
    mechanicallyRelevant: /\bmaim/i.test(sig.corpus),
    isCustomized: Boolean(raw.conditionEnemyMaimed),
  });

  pushControl({
    id: 'enemyCrushed',
    section: 'buffsAndAilments',
    labelEn: 'Enemy Crushed (-15% Phys DR)',
    labelZhCn: '敌人处于碾压状态 (-15% 物理伤害减免)',
    labelZhTw: '敵人處於碾壓狀態 (-15% 物理傷害減免)',
    keywords: ['crush', 'crushed', 'awakened brutality', 'physical', '碾压', '碾壓'],
    mechanicallyRelevant: /\bcrush/i.test(sig.corpus),
    isCustomized: Boolean(raw.conditionEnemyCrushed),
  });

  pushControl({
    id: 'enemyCoveredInAsh',
    section: 'buffsAndAilments',
    labelEn: build.game === 'poe2' ? 'Covered in Ash (+100% chance to be Ignited)' : 'Covered in Ash (+20% Fire Dmg Taken)',
    labelZhCn: build.game === 'poe2' ? '敌人被灰烬缠身（被点燃几率 +100%）' : '敌人被灰烬缠身 (+20% 火焰承伤)',
    labelZhTw: build.game === 'poe2' ? '敵人覆蓋灰燼（被點燃機率 +100%）' : '敵人覆蓋灰燼 (+20% 承受火焰傷害)',
    keywords: ['ash', 'chieftain', 'polaric devastation', 'fire', '灰烬', '灰燼'],
    mechanicallyRelevant: /covered in ash|polaric devastation|灰烬|灰燼/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionEnemyCoveredInAsh),
  });

  pushControl({
    id: 'enemyCoveredInFrost',
    section: 'buffsAndAilments',
    labelEn: 'Enemy Covered in Frost (+20% Cold Dmg Taken)',
    labelZhCn: '敌人被寒霜缠身 (+20% 冰霜承伤)',
    labelZhTw: '敵人覆蓋寒霜 (+20% 承受冰冷傷害)',
    keywords: ['frost', 'polaric devastation', 'cold', '寒霜'],
    mechanicallyRelevant: /covered in frost|寒霜/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionEnemyCoveredInFrost),
  });

  pushControl({
    id: 'enemyScorched',
    section: 'buffsAndAilments',
    game: 'poe1',
    labelEn: 'Enemy Scorched (-Elemental Res)',
    labelZhCn: '敌人处于焦灼状态（降全元抗）',
    labelZhTw: '敵人處於焦灼狀態（降全元抗）',
    keywords: ['降低元素抗性', 'Alternate Elemental Ailment', 'scorch', 'scorched', 'secrets of suffering', 'legacy of fury', 'warden', '焦灼'],
    mechanicallyRelevant: /\bscorch|secrets of suffering|legacy of fury|oath of summer|焦灼/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionEnemyScorched),
  });

  pushControl({
    id: 'enemyBrittle',
    section: 'buffsAndAilments',
    game: 'poe1',
    labelEn: 'Enemy Brittle (+Base Crit)',
    labelZhCn: '敌人处于脆弱状态（+基础暴击）',
    labelZhTw: '敵人處於脆化狀態（+基礎暴擊）',
    keywords: ['基础暴击率', '基礎暴擊率', 'up to +6% Base Crit', 'brittle', 'secrets of suffering', 'leadership', '脆化'],
    mechanicallyRelevant: /\bbrittle\b|secrets of suffering|脆化/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionEnemyBrittle),
  });

  pushControl({
    id: 'enemyHeavyStunned',
    section: 'buffsAndAilments',
    game: 'poe2',
    labelEn: 'Enemy Heavy Stunned / Immobilised',
    labelZhCn: '敌人重度晕眩 / 无法行动',
    labelZhTw: '敵人重度暈眩 / 無法行動',
    keywords: ['heavy stun', 'stunned', 'titan', 'immobilised', '重度晕眩', '重度暈眩'],
    mechanicallyRelevant: /heavy stun|immobilis|crushing impacts|titan|重度晕眩|重度暈眩/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionEnemyHeavyStunned),
  });

  pushControl({
    id: 'enemyElectrocuted',
    section: 'buffsAndAilments',
    game: 'poe2',
    labelEn: 'Enemy Electrocuted',
    labelZhCn: '敌人处于触电麻痹状态',
    labelZhTw: '敵人處於觸電麻痺狀態',
    keywords: ['electrocute', 'electrocuted', 'lightning', '触电', '觸電'],
    mechanicallyRelevant: /\belectrocut|触电|觸電/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionEnemyElectrocuted),
  });

  pushControl({
    id: 'enemyArmourBroken',
    section: 'buffsAndAilments',
    game: 'poe2',
    labelEn: 'Enemy Armour is Fully Broken (0 Armour, +25% Phys Hit Damage Taken)',
    labelZhCn: '敌人护甲完全破损（护甲归零，物理击中承伤 +25%）',
    labelZhTw: '敵人護甲完全破損（護甲歸零，物理擊中承受傷害 +25%）',
    keywords: ['破甲值：0=完全破损，>0=部分破甲', 'Broken Armour: 0=Fully Broken, >0=Partial', 'armour', 'armor', 'broken', 'fully broken', 'armour break', 'break armour', 'physical', '护甲', '破甲', '护甲完全破损', '完全破损', '護甲', '護甲完全破損', '完全破損'],
    mechanicallyRelevant: Boolean(sig.dealsDamage.Physical || /armour\s*break|break\b[^.\n]{0,40}\barmour|fully\s*broken\s*armour|broken\s*armour|破甲|护甲.*破损|護甲.*破損/i.test(sig.corpus)),
    isCustomized: isPoe2EnemyArmourBrokenChecked(raw) || clampPoe2ArmourBreakAmount(raw.multiplierArmourBreak) > 0,
  });

  pushControl({
    id: 'enemyCriticalWeakness',
    section: 'buffsAndAilments',
    game: 'poe2',
    labelEn: 'Enemy Critical Weakness (+1% Total Crit Chance per stack, max 10 stacks: +10%)',
    labelZhCn: '敌人处于暴击弱点状态（每层总暴击率 +1%，最多 10 层：+10%）',
    labelZhTw: '敵人處於暴擊弱點狀態（每層總暴擊率 +1%，最多 10 層：+10%）',
    keywords: ['Critical Weakness Stacks', '暴击弱点层数', 'critical weakness', 'eye of winter', 'malice', '暴击弱点', '暴擊弱點'],
    mechanicallyRelevant: /critical weakness|malice|eye of winter|暴击弱点|暴擊弱點/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionEnemyCriticalWeakness) || raw.enemyCriticalWeaknessStacks !== undefined,
  });

  pushControl({
    id: 'sigilOfPowerStages',
    section: 'buffsAndAilments',
    labelEn: 'Sigil of Power Stages (0–4)',
    labelZhCn: '威能法印层数（0–4 层）',
    labelZhTw: '威能法印 / 咒符之力層數（0–4 層）',
    keywords: [
      '0 Off', '0 关', '0 = Disabled · 1 = Default (1 stage) · 4 = Max spell damage stages',
      '0 = 关闭增益 · 1 = 默认单层 · 4 = 满层法术总增', '0 = 關閉增益 · 1 = 預設單層 · 4 = 滿層法術更多傷害',
      'sigil of power', 'sigil', 'stage', 'stages', 'spell damage', '威能法印', '咒符之力', '法印', '层数', '層數',
    ],
    mechanicallyRelevant: sig.hasSigilOfPower || /sigil of power|威能法印|咒符之力/i.test(sig.corpus),
    isCustomized: raw.sigilOfPowerStages !== undefined && Number(raw.sigilOfPowerStages) !== 1,
  });

  pushControl({
    id: 'onConsecratedGround',
    section: 'buffsAndAilments',
    labelEn: 'On Consecrated Ground',
    labelZhCn: '处于奉献地面上',
    labelZhTw: '處於奉獻地面上',
    keywords: ['consecrated ground', 'inquisitor', 'zealotry', 'bottled faith', '奉献地面', '奉獻地面'],
    mechanicallyRelevant:
      sig.hasConsecratedGroundFlask ||
      /consecrated ground|inquisitor|zealotry|purifying flame|奉献地面|奉獻地面/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionOnConsecratedGround),
  });

  pushControl({
    id: 'buffUnholyMight',
    section: 'buffsAndAilments',
    labelEn: build.game === 'poe2' ? 'Chaotic Might (+30% Extra Chaos)' : 'Unholy Might (100% Phys to Chaos + Wither)',
    labelZhCn: build.game === 'poe2' ? '混沌之力 (+30% 额外混沌伤害)' : '不洁之力 (100% 物转混 + 击中凋零)',
    labelZhTw: build.game === 'poe2' ? '混沌之力 (+30% 額外混沌傷害)' : '不潔之力 (100% 物轉混 + 擊中凋零)',
    keywords: ['unholy might', 'chaotic might', 'sin\'s rebirth', 'ming', '不洁之力', '不潔之力', '混沌之力'],
    mechanicallyRelevant: /unholy might|chaotic might|不洁之力|不潔之力|混沌之力/.test(sig.corpus),
    isCustomized: Boolean(raw.buffUnholyMight),
  });

  pushControl({
    id: 'buffAdrenaline',
    section: 'buffsAndAilments',
    labelEn: 'Adrenaline (+100% Dmg, +25% Speed, +10% PDR)',
    labelZhCn: '肾上腺素 (+100% 伤害 / +25% 速度 / +10% 物减)',
    labelZhTw: '腎上腺素 (+100% 傷害 / +25% 速度 / +10% 物減)',
    keywords: ['adrenaline', 'champion', 'death rush', 'tanu ahi', '肾上腺素', '腎上腺素'],
    mechanicallyRelevant: /\badrenaline\b|first to strike|death rush|tanu ahi|肾上腺素|腎上腺素/.test(sig.corpus),
    isCustomized: Boolean(raw.buffAdrenaline),
  });

  pushControl({
    id: 'buffElusive',
    section: 'buffsAndAilments',
    game: 'poe1',
    labelEn: 'Elusive Active (Nightblade / Assassin)',
    labelZhCn: '灵巧状态生效（夜刃 / 刺客）',
    labelZhTw: '靈巧狀態生效（夜刃 / 刺客）',
    keywords: ['elusive', 'nightblade', 'withering step', 'assassin', 'mistwalker', '灵巧', '靈巧'],
    mechanicallyRelevant: /\belusive\b|nightblade|withering step|mistwalker|灵巧|靈巧/.test(sig.corpus),
    isCustomized: Boolean(raw.buffElusive),
  });

  pushControl({
    id: 'usingFlask',
    section: 'buffsAndAilments',
    labelEn: 'During any Flask Effect',
    labelZhCn: '处于药剂效果期间',
    labelZhTw: '處於藥劑效果期間',
    keywords: ['flask', 'pathfinder', '药剂', '藥劑'],
    mechanicallyRelevant: sig.hasActiveFlask && /during.*flask effect|pathfinder|药剂效果期间|藥劑效果期間/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionUsingFlask),
  });

  pushControl({
    id: 'leechedRecently',
    section: 'buffsAndAilments',
    labelEn: 'Leeched Recently',
    labelZhCn: '近期进行过偷取 / 处于偷取状态',
    labelZhTw: '近期曾進行偷取 / 處於偷取狀態',
    keywords: ['leech', 'slayer', 'trickster', '偷取', '吸取'],
    mechanicallyRelevant: /while leeching|leeched recently|slayer|soul drinker|偷取时|偷取期間/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionLeechedRecently),
  });

  pushControl({
    id: 'killedRecently',
    section: 'buffsAndAilments',
    labelEn: 'Killed Recently (in past 4s)',
    labelZhCn: '近期击败过敌人',
    labelZhTw: '近期曾擊殺敵人',
    keywords: ['killed recently', 'on kill', '近期击败', '近期擊殺'],
    mechanicallyRelevant: /killed recently|if you've killed|近期击败|近期擊殺/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionKilledRecently),
  });

  pushControl({
    id: 'conditionBlazingCritical',
    game: 'poe2',
    section: 'buffsAndAilments',
    labelEn: 'Blazing Critical',
    labelZhCn: '炽烈绝杀',
    labelZhTw: '燃焰暴擊',
    keywords: ['炽热暴击', '熾熱暴擊'],
    mechanicallyRelevant: build.skills.some(group => group.enabled && group.gems.some(gem =>
      gem.enabled && (/^(?:poe2_|SkillGem)?BlazingCriticalSupport$/i.test(gem.gemId) ||
        /^(?:Blazing Critical(?: Support)?|炽烈绝杀|燃焰暴擊)$/i.test(gem.nameSpec ?? '')))),
    isCustomized: Boolean(cfg.conditionBlazingCritical ?? raw.conditionBlazingCritical),
  });

  pushControl({
    id: 'critRecently',
    section: 'buffsAndAilments',
    labelEn: 'Dealt a Critical Strike Recently',
    labelZhCn: '近期造成过暴击',
    labelZhTw: '近期曾造成暴擊',
    keywords: ['crit recently', 'elemental overload', '近期暴击', '近期暴擊'],
    mechanicallyRelevant: /critical (?:strike|hit) recently|elemental overload|in past 8 seconds|近期.*暴击|近期.*暴擊/.test(
      sig.corpus,
    ),
    isCustomized: Boolean(raw.conditionCritRecently),
  });

  pushControl({
    id: 'usedWarcryRecently',
    section: 'buffsAndAilments',
    labelEn: 'Used a Warcry Recently',
    labelZhCn: '近期使用过战吼',
    labelZhTw: '近期曾使用戰吼',
    keywords: ['warcry', 'warcry recently', 'chieftain', 'berserker', 'warbringer', '战吼', '戰吼'],
    mechanicallyRelevant: sig.hasWarcry || /\bwarcry\b|战吼|戰吼/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionUsedWarcryRecently),
  });

  pushControl({
    id: 'haveTotem',
    section: 'buffsAndAilments',
    labelEn: 'Have an Active Totem',
    labelZhCn: '拥有激活的图腾',
    labelZhTw: '擁有啟用的圖騰',
    keywords: ['totem', 'have totem', 'hierophant', 'ancestral', 'ballista', '图腾', '圖騰'],
    mechanicallyRelevant: sig.hasTotem,
    isCustomized: Boolean(raw.conditionHaveTotem),
  });

  pushControl({
    id: 'channelling',
    section: 'buffsAndAilments',
    labelEn: 'Are you Channelling?',
    labelZhCn: '正在引导施放',
    labelZhTw: '正在引導施放',
    keywords: ['channel', 'channelling', 'infused channelling', 'cyclone', '引导', '引導'],
    mechanicallyRelevant: sig.isChannelling || /\bchannelling\b|引导时|引導時/.test(sig.corpus),
    isCustomized: Boolean(raw.conditionChannelling),
  });

  pushControl({
    id: 'brandAttachedToEnemy',
    section: 'buffsAndAilments',
    game: 'poe1',
    labelEn: 'Brand Attached to Enemy',
    labelZhCn: '烙印附着于敌人',
    labelZhTw: '烙印附著於敵人',
    keywords: ['brand', 'storm brand', 'penance brand', 'armageddon brand', '烙印'],
    mechanicallyRelevant: sig.hasBrand,
    isCustomized: Boolean(raw.brandAttachedToEnemy),
  });

  pushControl({
    id: 'bannerPlanted',
    section: 'buffsAndAilments',
    labelEn: build.game === 'poe2' ? 'Banner Planted' : 'Banner Planted (Max Valour)',
    labelZhCn: '战旗已插下',
    labelZhTw: '戰旗已插下',
    keywords: ['banner', 'war banner', 'dread banner', 'defiance banner', '战旗', '戰旗'],
    mechanicallyRelevant: sig.hasBanner,
    isCustomized: Boolean(raw.bannerPlanted),
  });

  pushControl({
    id: poe2StealthControl[0],
    section: 'buffsAndAilments',
    game: 'poe2',
    labelEn: poe2StealthControl[2],
    labelZhCn: poe2StealthControl[1],
    labelZhTw: poe2StealthControl[3],
    keywords: ['InStealth', 'Ambushing', 'Lunaris Boosted', 'Engraved Knife', 'Obsidian Dagger', 'Moon Dagger', '伏击', '伏擊', '潜行', '潛行', '卢娜里斯加持', '月神加持'],
    mechanicallyRelevant: /\b(?:instealth|stealth|ambush(?:ing)?|lunaris boosted|engraved knife|obsidian dagger|moon dagger)\b|伏击|伏擊|隐匿|隱匿|潜行|潛行|卢娜里斯加持|月神加持|月神強化/.test(sig.corpus),
    isCustomized: cfg.conditionInStealth !== undefined || raw.conditionInStealth !== undefined,
  });

  pushControl({
    id: 'conditionUsedGlorySkillInPast20Sec',
    section: 'buffsAndAilments',
    game: 'poe2',
    labelEn: 'Used a Glory Skill in the past 20s',
    labelZhCn: '过去 20 秒内使用过需要荣耀的技能',
    labelZhTw: '過去 20 秒內使用過需要榮耀的技能',
    keywords: ['glory', 'craving slaughter', 'rage', '荣耀', '榮耀', '杀戮之渴', '殺戮之渴'],
    mechanicallyRelevant: build.game === 'poe2' &&
      /requires glory in the past 20 seconds|需要荣耀的技能|需要榮耀的技能|craving slaughter|杀戮之渴|殺戮之渴/i.test(sig.corpus),
    isCustomized: Boolean(cfg.conditionUsedGlorySkillInPast20Sec || raw.conditionUsedGlorySkillInPast20Sec),
  });

  pushControl({
    id: 'enemyDistance',
    section: 'buffsAndAilments',
    labelEn: 'Projectile / Enemy Distance',
    labelZhCn: '投射物 / 敌人距离（零点射击 / 远距离射击）',
    labelZhTw: '投射物 / 敵人距離（零點射擊 / 遠距離射擊）',
    keywords: ['distance', 'point blank', 'far shot', 'longshot', 'close range', '距离', '距離', '零点射击', '零點射擊'],
    mechanicallyRelevant:
      (sig.isProjectile || sig.hasAnyProjectileSkill) &&
      /point blank|far shot|longshot|close range|projectile.*distance|零点射击|零點射擊|远距离射击/.test(sig.corpus),
    isCustomized: raw.enemyDistance !== undefined && Number(raw.enemyDistance) !== 20,
  });

  pushControl({
    id: 'summonedMinions',
    section: 'buffsAndAilments',
    labelEn: 'Active Summoned Minions',
    labelZhCn: '当前召唤物数量',
    labelZhTw: '目前召喚物數量',
    keywords: ['minion', 'necromancer', 'companion', 'spectre', 'skeleton', 'zombie', '召唤物', '召喚物'],
    mechanicallyRelevant: sig.hasMinionOrCompanion,
    isCustomized: Number(raw.multiplierSummonedMinion ?? 0) > 0,
  });

  // 6. Custom Modifiers
  pushControl({
    id: 'customMods',
    section: 'custom',
    labelEn: 'Custom Modifiers (Supports EN & 中文)',
    labelZhCn: '自定义词缀（支持中英文）',
    labelZhTw: '自訂詞綴（支援繁中 / 簡中 / 英文）',
    keywords: ['custom', 'customMods', 'modifier', 'affix', '自定义', '自訂', '词缀', '詞綴', '自定义词条', '自訂詞條', '粘贴', '貼上'],
    mechanicallyRelevant: true,
    isCustomized: cfg.customMods.trim().length > 0,
  });

  const byId: Record<string, ConfigControlDescriptor> = {};
  const sections: Record<ConfigSectionId, ConfigSectionSummary> = {
    spirit: { relevantCount: 0, visibleCount: 0, totalCount: 0, visible: false },
    martialArtist: { relevantCount: 0, visibleCount: 0, totalCount: 0, visible: false },
    combat: { relevantCount: 0, visibleCount: 0, totalCount: 0, visible: false },
    enemy: { relevantCount: 0, visibleCount: 0, totalCount: 0, visible: false },
    buffsAndAilments: { relevantCount: 0, visibleCount: 0, totalCount: 0, visible: false },
    custom: { relevantCount: 0, visibleCount: 0, totalCount: 0, visible: false },
  };

  let relevantCount = 0;
  let customizedCount = 0;
  let visibleCount = 0;

  for (const ctrl of controls) {
    byId[ctrl.id] = ctrl;
    const sec = sections[ctrl.section];
    sec.totalCount += 1;
    if (ctrl.relevant) {
      sec.relevantCount += 1;
      relevantCount += 1;
    }
    if (ctrl.isCustomized) {
      customizedCount += 1;
    }
    if (ctrl.visible) {
      sec.visibleCount += 1;
      visibleCount += 1;
      sec.visible = true;
    }
  }

  return {
    controls,
    byId,
    sections,
    totalCount: controls.length,
    relevantCount,
    customizedCount,
    visibleCount,
  };
}
