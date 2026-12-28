import type { CompiledGemMod, GameId, GemDefinition, Locale } from '@webpob/core';
import { KeywordFlag, ModFlag } from '@webpob/core';
import { localizeStatLine, localizeText, toSimplifiedZh, toTraditionalZh, uiText } from '@webpob/i18n';
import type { GemEngravingSubCategory } from './gemEngravingContract';
import { gemMatchesClassFilter, getGemClassFilterOptions, searchGemsCatalog } from './gemSearch';
import { getLocalizedGemStatLines, localizeGemStatLine, localizeGemTag } from './skillsDpsAndSpectre';

export const cleanGemText = (text?: string, locale?: Locale): string => (text ?? '')
  .replace(/<[^>]+>\{([^{}]*)\}/g, '$1')
  .replace(/<[^>]+>/g, '')
  .replace(/([。！？])\s*\]+\.?/g, '$1')
  .replace(/\[(?:[^|\]\r\n]+\|)?([^\]\r\n]+)\]/g, '$1')
  .replace(/\[[A-Za-z][A-Za-z0-9_ ]*\|/g, '')
  .replace(/\b[A-Za-z][A-Za-z0-9_]*\|(?=[\u4e00-\u9fff])/g, '')
  // Numeric export separators are not email addresses or ordinary @ mentions.
  .replace(/([^\s@]+)@([+-]?\d+(?:\.\d+)?%?)(?![\w.@])/g, (_token, label: string, value: string) =>
    `${label}${locale === 'en' || (!locale && !/[\u4e00-\u9fff]/.test(label)) ? ': ' : '：'}${value}`)
  .trim();
const hasCjk = (text: string) => /[\u4e00-\u9fff]/u.test(text);
const safeLocalized = (text: string, locale: Locale) => locale === 'en' || (hasCjk(text) && !/[|\[\]<>]|[A-Za-z]{2,}/.test(text));
export const gemDisplayName = (gem: GemDefinition, locale: Locale) => cleanGemText(localizeText(gem.name, locale));

export function matchesEngravingSubCategory(gem: GemDefinition, sub: GemEngravingSubCategory): boolean {
  if (sub === 'all') return true;
  if (sub === 'spirit') return gem.category === 'active' && Boolean(gem.isAuraOrBuff || (gem.spiritReservation ?? 0) > 0 || (gem.manaReservationPct ?? 0) > 0 || (gem.manaReservationFlat ?? 0) > 0);
  return gem.category === sub;
}

export function toRomanNumeral(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 3999) return '';
  let result = '';
  for (const [value, symbol] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']] as const) {
    while (n >= value) { result += symbol; n -= value; }
  }
  return result;
}

export interface GemTierGroup { key: string; label: string; title: string; gems: GemDefinition[] }
const POE1_TIERS = [1, 4, 8, 10, 12, 16, 18, 24, 28, 31, 34, 38, 72];

/** A nonempty query preserves the search engine's relevance order within each tier. */
export function groupGemsByOfficialTier(gems: readonly GemDefinition[], game: GameId, locale: Locale, query = ''): GemTierGroup[] {
  const groups = new Map<string, GemTierGroup & { order: number }>();
  for (const gem of gems) {
    let key: string, label: string, title: string, order: number;
    if (game === 'poe2' && (gem.uncutTier ?? 0) > 0) {
      order = gem.uncutTier!; key = String(order); label = toRomanNumeral(order);
      title = uiText(locale, `未切割宝石阶级 ${label}`, `Uncut Gem Tier ${label}`, `未切割寶石階級 ${label}`);
    } else if (game === 'poe1' && gem.reqLevels && Number.isFinite(gem.reqLevels[0])) {
      order = POE1_TIERS.filter(tier => tier <= gem.reqLevels![0]).at(-1) ?? 1;
      key = String(order); label = `Lv.${order}`;
      title = uiText(locale, `需求等级 ${order}`, `Required Level ${order}`, `需求等級 ${order}`);
    } else {
      key = game === 'poe2' ? 'granted' : gem.color === 'white' && !gem.attrWeights?.some(weight => weight > 0) ? 'SP' : gem.category === 'support' ? 'SUP' : 'ACT';
      order = key === 'ACT' ? 1000 : key === 'SUP' ? 1001 : 1002;
      label = game === 'poe2'
        ? uiText(locale, '赋予', 'SP', '賦予')
        : key === 'SP'
          ? uiText(locale, '特殊', 'SP', '特殊')
          : key === 'SUP'
            ? uiText(locale, '辅助', 'SUP', '輔助')
            : uiText(locale, '主动', 'ACT', '主動');
      title = game === 'poe2' ? uiText(locale, '升华 / 装备赋予技能', 'Ascendancy / Item Granted Skills', '昇華 / 裝備賦予技能') : uiText(locale, '未提供解锁等级', 'Unlock level unavailable', '未提供解鎖等級');
    }
    if (!groups.has(key)) groups.set(key, { key, label, title, order, gems: [] });
    groups.get(key)!.gems.push(gem);
  }
  return [...groups.values()].sort((a, b) => a.order - b.order).map(({ order: _order, ...group }) => ({
    ...group, gems: query.trim() ? group.gems : group.gems.sort((a, b) => gemDisplayName(a, locale).localeCompare(gemDisplayName(b, locale), locale, { numeric: true })),
  }));
}

export interface EngravingCatalogOptions {
  gems: readonly GemDefinition[];
  game: GameId;
  locale: Locale;
  query: string;
  buildClassId?: string;
  pinnedClassFilter: string | null;
  pinnedSubCategory: GemEngravingSubCategory | null;
}

/** Engine records stay in the registry for imported builds, outside public pickers. */
export function isPublicGem(gem: GemDefinition): boolean {
  return gem.internalOnly !== true && gem.legacyRemoved !== true
    && !(/^(?:Support[A-Z].*Player|SpiritVesselSupport)$/.test(gem.name.en) && !hasCjk(gem.name.zh));
}

export function resolveEngravingCatalogView({ gems, game, locale, query, buildClassId, pinnedClassFilter, pinnedSubCategory }: EngravingCatalogOptions) {
  const classOptions = getGemClassFilterOptions(game, locale);
  const validClass = (id?: string | null) => classOptions.find(option => option.id === id)?.id;
  let effectiveClassFilter = validClass(pinnedClassFilter) ?? validClass(buildClassId) ?? 'all';
  let effectiveSubCategory = pinnedSubCategory ?? 'active';
  const searched = searchGemsCatalog(gems.filter(gem => gem.game === game && isPublicGem(gem)), query, { game, locale, category: 'all', classFilter: 'all', limit: Infinity }).items;
  const select = (cls: string, sub: GemEngravingSubCategory) => searched.filter(gem => gemMatchesClassFilter(gem, cls, game) && matchesEngravingSubCategory(gem, sub));
  // Widen against the complete search domain: a support gem from another class
  // must recover both defaults, rather than each filter blocking the other.
  if (query.trim()) {
    if (pinnedClassFilter === null && !select(effectiveClassFilter, 'all').length && searched.length) effectiveClassFilter = 'all';
    if (pinnedSubCategory === null && !select(effectiveClassFilter, effectiveSubCategory).length && select(effectiveClassFilter, 'all').length) effectiveSubCategory = 'all';
    if (pinnedClassFilter === null && !select(effectiveClassFilter, effectiveSubCategory).length && select('all', effectiveSubCategory).length) effectiveClassFilter = 'all';
  }
  const items = select(effectiveClassFilter, effectiveSubCategory);
  const classCounts = Object.fromEntries(classOptions.map(option => [option.id, select(option.id, effectiveSubCategory).length]));
  return {
    items, totalMatched: items.length, classOptions, classCounts, effectiveClassFilter, effectiveSubCategory,
    // Counts broaden both axes when two explicit pins conceal every match.
    matchesInAllClasses: items.length ? 0 : select('all', effectiveSubCategory).length || (pinnedClassFilter !== null ? searched.length : 0),
    matchesInAllCategories: items.length ? 0 : select(effectiveClassFilter, 'all').length || (pinnedSubCategory !== null ? searched.length : 0),
    groups: groupGemsByOfficialTier(items, game, locale, query),
  };
}

const WEAPONS: Record<string, readonly [string, string]> = {
  'Tower Shield': ['塔盾', '塔盾'], 'Armoured Shield': ['重盾', '重盾'], 'Any Shield': ['任意盾牌', '任意盾牌'],
  'Any Melee Martial Weapon': ['任意近战武术武器', '任意近戰武術武器'], 'Any Martial Weapon': ['任意武术武器', '任意武術武器'],
  'Any non-Talisman Melee Martial Weapon': ['任意非战符近战武术武器', '任意非戰符近戰武術武器'],
  Spear: ['长矛', '長矛'], Bow: ['弓', '弓'], Quarterstaff: ['细杖', '細杖'], Crossbow: ['十字弓', '十字弓'], Talisman: ['战符', '戰符'],
  'One Hand Mace': ['单手锤', '單手錘'], 'Two Hand Mace': ['双手锤', '雙手錘'], Mace: ['锤', '錘'], Shield: ['盾牌', '盾牌'], Buckler: ['轻盾', '輕盾'],
  Sceptre: ['权杖', '權杖'], Wand: ['法杖', '法杖'], Staff: ['长杖', '長杖'], Sword: ['剑', '劍'], Axe: ['斧', '斧'], Dagger: ['匕首', '匕首'], Claw: ['爪', '爪'],
  Trap: ['陷阱', '陷阱'], Flail: ['链锤', '鏈錘'], Unarmed: ['空手', '空手'], 'Martial Weapon': ['武术武器', '武術武器'],
  'Any non-Talisman Martial Weapon': ['任意非战符武术武器', '任意非戰符武術武器'],
  'One Hand Sword': ['单手剑', '單手劍'], 'Two Hand Sword': ['双手剑', '雙手劍'], 'One Hand Axe': ['单手斧', '單手斧'], 'Two Hand Axe': ['双手斧', '雙手斧'],
  'Thrusting One Hand Sword': ['刺剑', '刺劍'], 'Warstaff': ['战杖', '戰杖'], 'Fishing Rod': ['鱼竿', '魚竿'],
};

export function localizeWeaponRequirement(wreq: string, locale: Locale): string {
  let result = cleanGemText(wreq);
  if (locale === 'en') return result;
  for (const [weapon, pair] of Object.entries(WEAPONS).sort((a, b) => b[0].length - a[0].length)) {
    result = result.replace(new RegExp(`\\b${weapon}\\b`, 'gi'), pair[locale === 'zh-TW' ? 1 : 0]);
  }
  result = result.replace(/\band\b/gi, '、').replace(/\bor\b/gi, uiText(locale, '或', 'or', '或')).replace(/,/g, '、');
  return /[a-z]/i.test(result) ? uiText(locale, '特定武器', 'Specific weapon', '特定武器') : result;
}

type Labels = readonly [string, string, string];
const MOD_LABELS: Record<string, Labels> = {
  Damage: ['伤害', 'Damage', '傷害'], MoreDamage: ['伤害', 'Damage', '傷害'], PhysicalDamage: ['物理伤害', 'Physical Damage', '物理傷害'],
  FireDamage: ['火焰伤害', 'Fire Damage', '火焰傷害'], ColdDamage: ['冰霜伤害', 'Cold Damage', '冰冷傷害'], LightningDamage: ['闪电伤害', 'Lightning Damage', '閃電傷害'], ChaosDamage: ['混沌伤害', 'Chaos Damage', '混沌傷害'],
  Speed: ['攻击和施法速度', 'Attack and Cast Speed', '攻擊和施放速度'], CastSpeed: ['施法速度', 'Cast Speed', '施放速度'], AttackSpeed: ['攻击速度', 'Attack Speed', '攻擊速度'],
  AreaOfEffect: ['效果范围', 'Area of Effect', '效果範圍'], AreaOfEffectRadius: ['范围半径', 'Area Radius', '範圍半徑'], Duration: ['持续时间', 'Duration', '持續時間'],
  ProjectileCount: ['投射物数量', 'Projectile Count', '投射物數量'], ChainCountMax: ['连锁次数', 'Chain Count', '連鎖次數'], PierceCount: ['穿透次数', 'Pierce Count', '穿透次數'],
  CritChance: ['暴击率', 'Critical Hit Chance', '暴擊率'], CritMultiplier: ['暴击伤害加成', 'Critical Damage Bonus', '暴擊傷害加成'],
  EnemyFreezeBuildup: ['冰冻积累', 'Freeze Buildup', '冰凍累積'], EnemyShockMagnitude: ['感电效果', 'Shock Magnitude', '感電效果'],
  EnemyIgniteChance: ['点燃几率', 'Chance to Ignite', '點燃機率'], BleedChance: ['流血几率', 'Chance to Bleed', '流血機率'], PoisonChance: ['中毒几率', 'Chance to Poison', '中毒機率'],
  ProjectileSpeed: ['投射物速度', 'Projectile Speed', '投射物速度'], SkillProjectileCount: ['投射物数量', 'Projectile Count', '投射物數量'],
  CooldownRecovery: ['冷却回复速度', 'Cooldown Recovery Rate', '冷卻恢復速度'], MovementSpeed: ['移动速度', 'Movement Speed', '移動速度'],
  ElementalDamage: ['元素伤害', 'Elemental Damage', '元素傷害'], BuffEffect: ['增益效果', 'Buff Effect', '增益效果'],
  DebuffEffect: ['减益效果', 'Debuff Effect', '減益效果'], AuraEffect: ['光环效果', 'Aura Effect', '光環效果'], CurseEffect: ['诅咒效果', 'Curse Effect', '詛咒效果'],
  ImpaleEffect: ['穿刺效果', 'Impale Effect', '穿刺效果'], DoubleDamageChance: ['双倍伤害几率', 'Chance to Deal Double Damage', '雙倍傷害機率'],
  TwoAdditionalProjectilesChance: ['额外发射两枚投射物的几率', 'Chance to Fire Two Additional Projectiles', '額外發射兩枚投射物的機率'],
  EnemyShockChance: ['感电几率', 'Chance to Shock', '感電機率'], EnemyFreezeChance: ['冰冻几率', 'Chance to Freeze', '冰凍機率'],
  EnemyChillEffect: ['冰缓效果', 'Chill Effect', '冰緩效果'], EnemyChillMagnitude: ['冰缓幅度', 'Chill Magnitude', '冰緩幅度'],
  AilmentMagnitude: ['异常状态幅度', 'Ailment Magnitude', '異常狀態幅度'], EnemyAilmentDuration: ['异常状态持续时间', 'Ailment Duration', '異常狀態持續時間'],
  EnemyStunDuration: ['晕眩持续时间', 'Stun Duration', '暈眩持續時間'], EnemyFreezeDuration: ['冰冻持续时间', 'Freeze Duration', '冰凍持續時間'],
  EnemyShockDuration: ['感电持续时间', 'Shock Duration', '感電持續時間'], EnemyPoisonDuration: ['中毒持续时间', 'Poison Duration', '中毒持續時間'],
  EnemyChillDuration: ['冰缓持续时间', 'Chill Duration', '冰緩持續時間'], EnemyBrittleDuration: ['脆弱持续时间', 'Brittle Duration', '脆弱持續時間'],
  SplitCount: ['分裂数量', 'Split Count', '分裂數量'], CrossbowBoltCount: ['弩箭数量', 'Crossbow Bolt Count', '弩箭數量'],
  MaximumWaves: ['最大波数', 'Maximum Waves', '最大波數'], ActiveAnimatedWeaponLimit: ['幻化武器上限', 'Animated Weapon Limit', '幻化武器上限'],
  ActiveSkeletonLimit: ['骷髅上限', 'Skeleton Limit', '骷髏上限'], ActiveZombieLimit: ['魔卫上限', 'Zombie Limit', '殭屍上限'],
  TotemLife: ['图腾生命', 'Totem Life', '圖騰生命'], TotemDuration: ['图腾持续时间', 'Totem Duration', '圖騰持續時間'],
  TotemPlacementSpeed: ['图腾放置速度', 'Totem Placement Speed', '圖騰放置速度'], TrapTriggerAreaOfEffect: ['陷阱触发范围', 'Trap Trigger Area of Effect', '陷阱觸發範圍'],
  MineLayingSpeed: ['地雷投掷速度', 'Mine Throwing Speed', '地雷投擲速度'], BrandActivationFrequency: ['烙印激活频率', 'Brand Activation Frequency', '烙印啟動頻率'],
  WarcrySpeed: ['战吼速度', 'Warcry Speed', '戰吼速度'], MeleeWeaponRange: ['近战武器范围', 'Melee Weapon Range', '近戰武器範圍'],
  ReservationEfficiency: ['保留效能', 'Reservation Efficiency', '保留效能'], FlaskChargesGenerated: ['药剂充能获取', 'Flask Charges Generated', '藥劑充能獲取'],
  Life: ['生命', 'Life', '生命'], EnergyShield: ['能量护盾', 'Energy Shield', '能量護盾'], DamageTaken: ['受到的伤害', 'Damage Taken', '受到的傷害'],
  ElementalResist: ['元素抗性', 'Elemental Resistance', '元素抗性'], AdditionalChargeChance: ['获得额外充能的几率', 'Chance to Gain an Additional Charge', '獲得額外充能的機率'],
  EnemyPinBuildup: ['定身积累', 'Pin Buildup', '定身累積'], EnemyHeavyStunBuildup: ['重度晕眩积累', 'Heavy Stun Buildup', '重度暈眩累積'],
  RageEffect: ['怒火效果', 'Rage Effect', '怒火效果'], RemnantEffect: ['残留物效果', 'Remnant Effect', '殘留物效果'],
  AftershockChance: ['余震几率', 'Aftershock Chance', '餘震機率'],
  PhysicalDamageGainAsCold: ['获得额外冰霜伤害（基于物理伤害）', 'Physical Damage Gained as Extra Cold Damage', '獲得額外冰冷傷害（基於物理傷害）'],
  ElementalPenetration: ['元素抗性穿透', 'Elemental Penetration', '元素抗性穿透'], ShockMax: ['感电效果上限', 'Maximum Shock Effect', '感電效果上限'],
};
const labelFor = (labels: Labels, locale: Locale) => uiText(locale, ...labels);
const numberText = (value: number) => Number(value.toFixed(2)).toString();

function synthesizedModLine(mod: CompiledGemMod, locale: Locale): string | null {
  const attackOnly = Boolean(mod.flags & ModFlag.Attack || mod.keywordFlags & KeywordFlag.Attack);
  const castOnly = Boolean(mod.flags & (ModFlag.Cast | ModFlag.Spell) || mod.keywordFlags & KeywordFlag.Spell);
  const labels = MOD_LABELS[mod.name === 'Speed' && attackOnly !== castOnly ? attackOnly ? 'AttackSpeed' : 'CastSpeed' : mod.name];
  if (!labels || typeof mod.value !== 'number' || !Number.isFinite(mod.value) || !['INC', 'MORE', 'BASE'].includes(mod.type)) return null;
  // Unknown predicates/transforms cannot truthfully be displayed as unconditional
  // modifiers. Keep a qualified summary for them instead of inventing a condition.
  const conditional = Boolean(mod.tags?.length);
  const scopes: string[] = [];
  if (mod.target === 'minion' || mod.keywordFlags & KeywordFlag.Minion) scopes.push(uiText(locale, '召唤物', 'Minion', '召喚物'));
  if (mod.target === 'enemy') scopes.push(uiText(locale, '敌人', 'Enemy', '敵人'));
  if (attackOnly && mod.name !== 'Speed') scopes.push(uiText(locale, '攻击', 'Attack', '攻擊'));
  if (castOnly && mod.name !== 'Speed') scopes.push(uiText(locale, '法术', 'Spell', '法術'));
  if (mod.flags & ModFlag.Dot) scopes.push(uiText(locale, '持续伤害', 'Damage over Time', '持續傷害'));
  const label = [...scopes, labelFor(labels, locale)].join(' · ');
  const value = numberText(Math.abs(mod.value));
  let line: string;
  if (mod.type === 'INC' || mod.type === 'MORE' || mod.name === 'MoreDamage') {
    const more = mod.type === 'MORE' || mod.name === 'MoreDamage';
    line = uiText(locale,
      `${label}${more ? '总' : ''}${mod.value < 0 ? '降低' : '提高'} ${value}%`,
      `${value}% ${mod.value < 0 ? more ? 'less' : 'reduced' : more ? 'more' : 'increased'} ${label}`,
      `${label}${more ? '總' : ''}${mod.value < 0 ? '降低' : '提高'} ${value}%`);
  } else {
    const suffix = /Chance|CritMultiplier|Magnitude|Resist|Penetration|DamageGainAs|ShockMax/.test(mod.name) ? '%'
      : /^(?:Totem)?Duration$/.test(mod.name) ? uiText(locale, ' 秒', 's', ' 秒') : '';
    line = `${label}: ${mod.value > 0 ? '+' : ''}${numberText(mod.value)}${suffix}`;
  }
  return conditional ? `${line} ${uiText(locale, '（依技能条件或缩放生效）', '(subject to skill conditions or scaling)', '（依技能條件或縮放生效）')}` : line;
}

export interface GemDetailViewModel {
  name: string; tags: string[]; description: string | null;
  costLine: string | null; timingLines: string[]; scalingLines: string[]; requirementLine: string | null;
  statLines: string[]; qualityLines: string[];
}

const POE2_LEVEL_REQUIREMENTS = [0, 3, 6, 10, 14, 18, 22, 26, 31, 36, 41, 46, 52, 58, 64, 66, 72, 78, 84, 90];

export function buildGemDetailViewModel(gem: GemDefinition, previewLevel: number, previewQuality: number, locale: Locale): GemDetailViewModel {
  const level = Math.max(1, Math.min(40, Math.trunc(previewLevel) || 1));
  const lvStats = gem.levelScaling?.[level];
  const data = { ...gem.skillData, ...lvStats?.skillData };
  const time = (value: number) => value === 0 ? uiText(locale, '瞬发', 'Instant', '瞬發') : uiText(locale, `${value.toFixed(2)} 秒`, `${value.toFixed(2)}s`, `${value.toFixed(2)} 秒`);
  const basePct = (value: number) => uiText(locale, `基础的 ${numberText(value)}%`, `${numberText(value)}% of base`, `基礎的 ${numberText(value)}%`);
  const mana = uiText(locale, '魔力', 'Mana', '魔力');
  // Curated definitions store a ratio (1.2); imported definitions can use a
  // percentage (120). Both represent a 120% support cost multiplier.
  const supportCost = data.supportCostMultiplier;
  const supportCostPct = supportCost === undefined ? undefined : supportCost < 10 ? supportCost * 100 : supportCost;
  const costLine = (gem.spiritReservation ?? 0) > 0 ? `${gem.spiritReservation} ${uiText(locale, '精魂', 'Spirit', '精魂')}`
    : (gem.manaReservationPct ?? 0) > 0 ? `${gem.manaReservationPct}% ${mana}`
    : (gem.manaReservationFlat ?? 0) > 0 ? `${gem.manaReservationFlat} ${mana}`
    : gem.category === 'support' && supportCostPct !== undefined ? `${numberText(supportCostPct)}% ${uiText(locale, '消耗及保留倍率', 'Cost & Reservation Multiplier', '消耗及保留倍率')}`
    : (lvStats?.manaCost ?? gem.manaCost) !== undefined ? `${lvStats?.manaCost ?? gem.manaCost} ${mana}` : null;
  const timingLines: string[] = [], scalingLines: string[] = [];
  if (gem.castTime !== undefined) timingLines.push(`${uiText(locale, '施放时间', 'Cast Time', '施放時間')}: ${time(gem.castTime)}`);
  if (gem.attackSpeedMultiplier !== undefined) timingLines.push(`${uiText(locale, '攻击速度', 'Attack Speed', '攻擊速度')}: ${basePct(gem.attackSpeedMultiplier < 10 ? gem.attackSpeedMultiplier * 100 : gem.attackSpeedMultiplier)}`);
  const cooldown = data.cooldown ?? gem.cooldown;
  if (cooldown !== undefined) timingLines.push(`${uiText(locale, '冷却时间', 'Cooldown Time', '冷卻時間')}: ${time(cooldown)}`);
  const attack = lvStats?.attackDamageMultiplierPct ?? gem.attackDamageMultiplierPct;
  const effectiveness = lvStats?.damageEffectivenessPct
    ?? (gem.damageEffectivenessPct !== undefined && gem.damageEffectivenessPct === gem.attackDamageMultiplierPct
      ? attack : gem.damageEffectivenessPct);
  if (attack !== undefined) scalingLines.push(`${uiText(locale, '攻击伤害', 'Attack Damage', '攻擊傷害')}: ${basePct(attack)}`);
  if (effectiveness !== undefined && (gem.game !== 'poe2' || effectiveness !== attack)) {
    scalingLines.push(`${uiText(locale, '伤害效用', 'Damage Effectiveness', '傷害效用')}: ${numberText(effectiveness)}%`);
  }
  if (gem.baseCritChance !== undefined) scalingLines.push(`${uiText(locale, '暴击率', 'Critical Hit Chance', '暴擊率')}: ${gem.baseCritChance.toFixed(2)}%`);
  const requirements: string[] = [];
  let required = lvStats?.reqLevel;
  if (required === undefined && gem.reqLevels) {
    const [first, last] = gem.reqLevels;
    const levelIndex = Math.min(level, 20) - 1;
    required = gem.game === 'poe2' && (first === 0 || first === 1) && last === 90
      ? Math.max(first, POE2_LEVEL_REQUIREMENTS[levelIndex]!)
      : Math.round(first + (last - first) * levelIndex / 19);
  }
  if (typeof required === 'number' && required > 0) requirements.push(uiText(locale, `需求等级 ${required}`, `Requires Level ${required}`, `需求等級 ${required}`));
  const attrs: Labels[] = [['力量', 'Strength', '力量'], ['敏捷', 'Dexterity', '敏捷'], ['智慧', 'Intelligence', '智慧']];
  gem.attrWeights?.forEach((weight, i) => { if (weight > 0) requirements.push(labelFor(attrs[i]!, locale)); });
  if (gem.weaponRequirements) requirements.push(localizeWeaponRequirement(gem.weaponRequirements, locale));
  let description: string | null = null;
  if (locale === 'en') description = cleanGemText(gem.description?.en) || null;
  else {
    const preferred = cleanGemText(locale === 'zh-TW' ? gem.description?.zhTw : gem.description?.zh);
    const fallback = cleanGemText(locale === 'zh-TW' ? gem.description?.zh : gem.description?.zhTw);
    description = safeLocalized(preferred, locale)
      ? preferred
      : safeLocalized(fallback, locale)
        ? locale === 'zh-CN'
          ? toSimplifiedZh(fallback)
          : locale === 'zh-TW'
            ? toTraditionalZh(fallback)
            : fallback
        : null;
  }
  const damage = lvStats?.baseDamage ?? gem.baseDamage;
  const statLines: string[] = [];
  for (const [type, range] of Object.entries(damage ?? {})) {
    if (!range) continue;
    const labels = MOD_LABELS[`${type[0]!.toUpperCase()}${type.slice(1)}Damage`];
    if (!labels) continue;
    const [min, max] = range.map(numberText);
    statLines.push(uiText(locale, `造成 ${min} 至 ${max} 点${labels[0]}`, `Deals ${min} to ${max} ${labels[1]}`, `造成 ${min} 至 ${max} 點${labels[2]}`));
  }
  // Prefer exact-level lines. Never append the level-20 values to another preview.
  const localizedStats = lvStats?.stats?.length
    ? lvStats.stats.map(line => cleanGemText(localizeGemStatLine(line, locale, gem.game), locale))
    : getLocalizedGemStatLines(gem, locale).map(line => cleanGemText(line, locale));
  const safeStats = localizedStats.filter(line => line && safeLocalized(line, locale));
  // Keep only safely localized stat lines; if none translate, prefer exact-level
  // compiled modifiers before falling back to scaling lines.
  if (safeStats.length) statLines.push(...safeStats);
  if (!safeStats.length) {
    for (const mod of lvStats?.compiledMods ?? gem.compiledMods ?? []) {
      const line = synthesizedModLine(mod, locale);
      if (line) statLines.push(line);
    }
    if (gem.minionBase) {
      const minion = gem.minionBase;
      statLines.push(uiText(locale, `召唤物基础物理伤害：${minion.physicalMin} 至 ${minion.physicalMax}（宝石等级 20）`, `Minion base Physical Damage: ${minion.physicalMin} to ${minion.physicalMax} (gem level 20)`, `召喚物基礎物理傷害：${minion.physicalMin} 至 ${minion.physicalMax}（寶石等級 20）`));
      statLines.push(uiText(locale, `召唤物每秒攻击 ${minion.attacksPerSecond} 次`, `Minion attacks per second: ${minion.attacksPerSecond}`, `召喚物每秒攻擊 ${minion.attacksPerSecond} 次`));
      if (minion.baseLimit !== undefined) statLines.push(uiText(locale, `召唤物基础上限：${minion.baseLimit}`, `Base Minion Limit: ${minion.baseLimit}`, `召喚物基礎上限：${minion.baseLimit}`));
    }
  }
  if (!statLines.length) statLines.push(...safeStats);
  if (!statLines.length) statLines.push(...scalingLines);
  const qualityLines = previewQuality > 0 ? (gem.qualityStats ?? []).map(q => {
    const value = previewQuality * q.perQuality;
    const formatted = value !== 0 && Math.abs(value) < 1 ? value.toFixed(1) : String(Math.trunc(value));
    return cleanGemText(localizeStatLine(q.template.replace(/\{0\}|\{v\}|\{value\}|%[dgfs]|#/g, formatted), locale, gem.game));
  }).filter(line => line && safeLocalized(line, locale)) : [];
  if (previewQuality > 0 && !qualityLines.length) {
    for (const mod of gem.qualityCompiledMods ?? []) {
      if (typeof mod.value !== 'number' || !Number.isFinite(mod.value)) continue;
      // Match calc's integer quality breakpoints, retaining fractional BASE
      // stats below one (for example flat regeneration).
      const rawScaled = mod.value * previewQuality;
      const value = mod.type === 'BASE' && Math.abs(rawScaled) < 1
        ? Number(rawScaled.toFixed(2))
        : Math.trunc(rawScaled + Math.sign(rawScaled) * 1e-9);
      if (value === 0) continue;
      const line = synthesizedModLine({ ...mod, value }, locale);
      if (line) qualityLines.push(line);
    }
  }
  return { name: gemDisplayName(gem, locale), tags: [...new Set(gem.tags.map(tag => cleanGemText(localizeGemTag(tag, locale))))], costLine, timingLines, scalingLines,
    requirementLine: requirements.join(' · ') || null, description, statLines: [...new Set(statLines)], qualityLines: [...new Set(qualityLines)] };
}

export type SkillGroupGemPreset = '20/20' | '21/20' | '21/23' | 'q0';

/**
 * Resolves the natural (non-corrupted) maximum level of a gem for quick skill-group presets.
 * Honors PoE 1 exceptional supports (`Empower`/`Enhance`/`Enlighten` & 3.30 exceptional supports = 3,
 * `Awakened Empower/Enhance/Enlighten` = 4, other Awakened supports = 5, `low_max_level` = 1,
 * `Brand Recall`/`Blood and Sand` = 6) and PoE 2 support level 1.
 */
export function resolveGemNaturalMaxLevel(def: GemDefinition | undefined, game: GameId): number {
  if (game === 'poe2') {
    return def?.category === 'support' ? 1 : 20;
  }
  const tags = new Set((def?.tags ?? []).map((tag) => tag.toLowerCase()));
  const enName = def?.name.en?.trim() ?? '';
  if (def?.category === 'support') {
    const isAwakened = tags.has('awakened') || /^Awakened\s+/i.test(enName);
    const isExceptional =
      tags.has('exceptional') || /^(?:Awakened\s+)?(?:Empower|Enhance|Enlighten)$/i.test(enName);
    if (isAwakened && isExceptional) return 4;
    if (isAwakened) return 5;
    if (isExceptional) return 3;
    if (tags.has('low_max_level')) return 1;
    return 20;
  }
  if (/^(?:Brand Recall|Blood and Sand)$/i.test(enName)) return 6;
  if (tags.has('low_max_level') || /^(?:Portal|Vaal Breach|Detonate Mines|Convocation|Quickstep)$/i.test(enName)) {
    return 1;
  }
  return 20;
}

export function resolveGemPresetTarget(
  def: GemDefinition | undefined,
  game: GameId,
  preset: SkillGroupGemPreset,
): { level?: number; quality: number } {
  if (preset === 'q0') return { quality: 0 };
  const isActive = def?.category === 'active';
  const naturalMax = resolveGemNaturalMaxLevel(def, game);
  if (preset === '20/20') {
    return { level: naturalMax, quality: 20 };
  }
  return {
    level: isActive && naturalMax > 1 ? naturalMax + 1 : naturalMax,
    quality: preset === '21/23' ? 23 : 20,
  };
}
