import { addModExclusions, getPoe2RunesData, hasModExclusion, lookupPoe2LegacyRuneName, POE2_RUNE_ZH_CN_NAMES, resolvePoe2RuneNameToEn } from '@webpob/data';
import { localizeStatLine, toTraditionalZh } from '@webpob/i18n';
import { applyCraftAction, validateCraftAction } from './operations.js';
import {
  computePoolProbabilities,
  getAffixCapacities,
  resolveAffixFamilies,
  resolveCalibratedWeight,
  resolveDesecrationTargetGroup,
  resolveRecombBaseCategory,
} from './poolResolver.js';
import { instantiateRolledMod, stripPoe2Markup } from './rolls.js';
import { augmentCapacity, convertsSockets, normalizeCraftSockets, withoutCraftRune } from './poe2/uniqueCraft.js';
import { cultivationPlan } from './poe2/cultivation.js';
import { createSeededRng } from './types.js';
import type {
  CraftActionPayload,
  CraftDataContext,
  CraftedAffixInstance,
  CraftExecutionResult,
  CraftingItemState,
  CraftRng,
  CraftRuneDef,
  CraftRuneSlotCategory,
  CraftValidationResult,
  HinekoraPreviewActionId,
  HinekoraPreviewOutcome,
  RecombineExecutionResult,
  RecombineInput,
  RecombinePreview,
} from './types.js';

export const CRAFT_RUNE_CATALOG: readonly CraftRuneDef[] = [
  {
    id: 'AstridsCreativity', en: "Astrid's Creativity", zh: '阿斯特丽德的创造', zhTw: '阿斯特麗德的創造',
    category: 'craft_rule', classes: ['armour', 'caster', 'weapon'], limit: 1,
    effectEn: '+1 Crafted Modifier', effectZh: '可额外拥有 1 个工艺词缀', effectZhTw: '可額外擁有 1 個工藝詞綴',
  },
  {
    id: 'SerlesTriumph', en: "Serle's Triumph", zh: '瑟尔的凯旋', zhTw: '瑟爾的凱旋',
    category: 'craft_rule', classes: ['armour', 'caster', 'weapon'], limit: 1,
    effectEn: '+1 Suffix Modifier allowed', effectZh: '可额外拥有 1 个后缀', effectZhTw: '可額外擁有 1 個後綴',
  },
  {
    id: 'ThrudsMight', en: "Thrud's Might", zh: '斯鲁德的神力', zhTw: '斯魯德的神力',
    category: 'craft_rule', classes: ['weapon', 'caster'], limit: 1,
    effectEn: 'Can roll Destruction modifiers', effectZh: '可生成毁灭词缀', effectZhTw: '可生成毀滅詞綴',
  },
  {
    id: 'LegacyOfSerlesGrit', en: "Legacy of Serle's Grit", zh: '瑟尔的坚毅遗泽', zhTw: '瑟爾的堅毅遺澤',
    category: 'craft_rule', classes: ['one_hand_mace'], limit: 1,
    effectEn: 'Maximum Quality is 40%', effectZh: '品质上限为 40%', effectZhTw: '品質上限為 40%',
  },
  {
    id: 'PassionOfAldur', en: 'Passion of Aldur', zh: '奥杜尔之热情', zhTw: '奧杜爾之熱情',
    category: 'elemental_convert', classes: ['weapon', 'caster'], irreversible: true,
    effectEn: 'Converts Cold and Lightning modifiers to equivalent Fire modifiers',
    effectZh: '将冰霜和闪电词缀转为同阶火焰词缀', effectZhTw: '將冰冷和閃電詞綴轉為同階火焰詞綴',
  },
  {
    id: 'BreathOfAldur', en: 'Breath of Aldur', zh: '奥杜尔之呼吸', zhTw: '奧杜爾之呼吸',
    category: 'elemental_convert', classes: ['weapon', 'caster'], irreversible: true,
    effectEn: 'Converts Fire and Lightning modifiers to equivalent Cold modifiers',
    effectZh: '将火焰和闪电词缀转为同阶冰霜词缀', effectZhTw: '將火焰和閃電詞綴轉為同階冰冷詞綴',
  },
  {
    id: 'IreOfAldur', en: 'Ire of Aldur', zh: '奥杜尔之忿怒', zhTw: '奧杜爾之忿怒',
    category: 'elemental_convert', classes: ['weapon', 'caster'], irreversible: true,
    effectEn: 'Converts Fire and Cold modifiers to equivalent Lightning modifiers',
    effectZh: '将火焰和冰霜词缀转为同阶闪电词缀', effectZhTw: '將火焰和冰冷詞綴轉為同階閃電詞綴',
  },
  {
    id: 'BetrayalOfAldur', en: 'Betrayal of Aldur', zh: '奥杜尔之背叛', zhTw: '奧杜爾之背叛',
    category: 'elemental_convert', classes: ['weapon', 'caster'], irreversible: true,
    effectEn: 'Converts Fire, Cold and Lightning modifiers to equivalent Chaos modifiers where available',
    effectZh: '将火焰、冰霜和闪电词缀转为对应的混沌词缀（若有）', effectZhTw: '將火焰、冰冷和閃電詞綴轉為對應的混沌詞綴（若有）',
  },
  {
    id: 'PerfectIronRune', en: 'Perfect Iron Rune', zh: '完美钢铁符文', zhTw: '完美鋼鐵符文',
    category: 'combat', classes: ['weapon', 'armour'],
    effectEn: '20% increased Physical Damage or Armour, Evasion and Energy Shield',
    effectZh: '物理伤害或护甲、闪避和能量护盾提高 20%', effectZhTw: '物理傷害或護甲、閃避和能量護盾提高 20%',
  },
  {
    id: 'GreaterIronRune', en: 'Greater Iron Rune', zh: '高阶钢铁符文', zhTw: '高階鋼鐵符文',
    category: 'combat', classes: ['weapon', 'armour'],
    effectEn: '18% increased Physical Damage or Armour, Evasion and Energy Shield',
    effectZh: '物理伤害或护甲、闪避和能量护盾提高 18%', effectZhTw: '物理傷害或護甲、閃避和能量護盾提高 18%',
  },
  {
    id: 'PerfectVisionRune', en: 'Perfect Vision Rune', zh: '完美洞察符文', zhTw: '完美洞察符文',
    category: 'combat', classes: ['weapon', 'caster', 'armour'],
    effectEn: '+150 Accuracy, 28% increased Spell Critical Hit Chance or 20% increased Life and Mana Recovery from Flasks',
    effectZh: '+150 命中值、法术暴击率提高 28% 或药剂的生命和魔力回复量提高 20%',
    effectZhTw: '+150 命中值、法術暴擊率提高 28% 或藥劑的生命和魔力回復量提高 20%',
  },
  {
    id: 'PerfectDesertRune', en: 'Perfect Desert Rune', zh: '完美沙漠符文', zhTw: '完美沙漠符文',
    category: 'combat', classes: ['weapon', 'armour'],
    effectEn: 'Adds 17 to 20 Fire Damage or +22% to Fire Resistance',
    effectZh: '附加 17 至 20 点火焰伤害或 +22% 火焰抗性', effectZhTw: '附加 17 至 20 點火焰傷害或 +22% 火焰抗性',
  },
  {
    id: 'PerfectGlacialRune', en: 'Perfect Glacial Rune', zh: '完美冰川符文', zhTw: '完美冰川符文',
    category: 'combat', classes: ['weapon', 'armour'],
    effectEn: 'Adds 16 to 20 Cold Damage or +22% to Cold Resistance',
    effectZh: '附加 16 至 20 点冰霜伤害或 +22% 冰霜抗性', effectZhTw: '附加 16 至 20 點冰冷傷害或 +22% 冰冷抗性',
  },
  {
    id: 'PerfectStormRune', en: 'Perfect Storm Rune', zh: '完美风暴符文', zhTw: '完美風暴符文',
    category: 'combat', classes: ['weapon', 'armour'],
    effectEn: 'Adds 1 to 40 Lightning Damage or +22% to Lightning Resistance',
    effectZh: '附加 1 至 40 点闪电伤害或 +22% 闪电抗性', effectZhTw: '附加 1 至 40 點閃電傷害或 +22% 閃電抗性',
  },
];

function runeSlots(itemClass: string): CraftRuneSlotCategory[] {
  if (itemClass === 'One Hand Mace') return ['one_hand_mace', 'weapon'];
  if (['Wand', 'Staff', 'Sceptre'].includes(itemClass)) return ['caster'];
  if (itemClass === 'Quiver') return [];
  const group = resolveDesecrationTargetGroup(itemClass);
  return group === 'weapon' || group === 'armour' ? [group] : [];
}

interface RuneEffect {
  type: string;
  lines: string[];
  limit?: number;
}

type RuneTarget = Pick<CraftingItemState, 'itemClass'> & Partial<CraftingItemState>;

function slotKeys(itemClass: string, subType?: string): string[] {
  const keys: string[] = [];
  const cls = itemClass.toLowerCase();
  if (cls === 'shield') {
    const subtype = subType?.toLowerCase();
    keys.push(subtype === 'evasion' ? 'buckler' : subtype === 'armour/evasion' ? 'targe'
      : subtype === 'armour/energy shield' ? 'crest shield' : 'tower shield');
  }
  keys.push(cls === 'warstaff' ? 'quarterstaff' : cls);
  if (cls.endsWith('sword')) keys.push('sword');
  return [...keys, ...runeSlots(itemClass)];
}

function runeRules(item: RuneTarget) {
  const mods = [...item.implicits ?? [], ...item.uniqueImplicits?.map(m => m.line) ?? [],
    ...item.uniqueExplicits?.map(m => m.line) ?? [], ...item.prefixes?.flatMap(a => a.enLines) ?? [],
    ...item.suffixes?.flatMap(a => a.enLines) ?? []].join('\n');
  const soulOnly = /Only Soul Cores can be Socketed in this item/i.test(mods);
  const runeOnly = /Only Runes can be Socketed in this item/i.test(mods);
  const as = mods.match(/gains bonuses from Socketed (?:Items|Runes|Soul Cores) as though it (?:was|were) (also )?(?:a |an )?([^.\n]+)/i);
  const keys = as ? slotKeys(as[2]!.trim()) : [];
  if (!as || as[1]) keys.push(...slotKeys(item.itemClass, item.subType));
  const allows = (name: string, kind?: string) => {
    if (soulOnly) return kind === 'SoulCore' || /\bSoul Core\b/i.test(name);
    if (runeOnly) return (!kind || kind === 'Rune') && /\bRune\b/i.test(name) && !/\b(Soul Core|Idol|Gaze|Epiphany|Triumph)\b/i.test(name);
    return true;
  };
  return { keys, allows };
}

function runeEffect(keys: string[], name: string): RuneEffect | undefined {
  const entries = getPoe2RunesData()?.runes?.[name] as Record<string, RuneEffect> | undefined;
  if (!entries) return;
  for (const key of keys) if (entries[key]) return entries[key];
}

function canonicalRune(name: string) {
  return runeDef(name)?.en ?? resolvePoe2RuneNameToEn(stripPoe2Markup(name).trim());
}

export function getApplicableCraftRunes(itemClass: string, item: RuneTarget = { itemClass }): CraftRuneDef[] {
  if (item.runes?.some(convertsSockets) || (item.rarity === 'UNIQUE' && item.jewelSocketCount && !item.socketCount)) return [];
  const { keys, allows } = runeRules(item);
  const slots = keys.filter((key): key is CraftRuneSlotCategory => ['weapon', 'caster', 'armour', 'one_hand_mace'].includes(key));
  const curated = CRAFT_RUNE_CATALOG.filter(r => allows(r.en, r.kind) && r.classes.some(c => slots.includes(c)));
  const catalog = getPoe2RunesData()?.runes;
  if (!catalog) return curated;
  const result = new Map(curated.filter(r => !catalog[r.en]).map(r => [r.en, r]));
  for (const name of Object.keys(catalog)) {
    const effect = runeEffect(keys, name);
    if (!effect || !allows(name, effect.type) || (item.runes?.length && convertsSockets(name))) continue;
    const known = runeDef(name);
    const zh = POE2_RUNE_ZH_CN_NAMES[name] ?? lookupPoe2LegacyRuneName(name, 'zh-CN') ?? name;
    const localized = (locale: 'zh-CN' | 'zh-TW') => effect.lines.map(l =>
      stripPoe2Markup(localizeStatLine(l, locale, 'poe2'))).join(' · ');
    const def: CraftRuneDef = known && known.category !== 'combat' ? known : {
      id: known?.id ?? name, en: name, zh, zhTw: lookupPoe2LegacyRuneName(name, 'zh-TW') ?? toTraditionalZh(zh),
      category: 'combat', classes: slots, effectEn: effect.lines.map(stripPoe2Markup).join(' · '),
      effectZh: localized('zh-CN'), effectZhTw: localized('zh-TW'),
    };
    result.set(name, { ...def, kind: effect.type, limit: effect.limit ?? known?.limit });
  }
  return [...result.values()];
}

export function getReplacementCraftRunes(item: CraftingItemState, index: number): CraftRuneDef[] {
  if (!validateEndgameAction(item, { kind: 'unsocket_rune', index }).valid) return [];
  return getApplicableCraftRunes(item.itemClass, withoutCraftRune(item, index));
}

const ALDUR_TARGETS = new Map([
  ['Passion of Aldur', 'Fire'], ['Breath of Aldur', 'Cold'],
  ['Ire of Aldur', 'Lightning'], ['Betrayal of Aldur', 'Chaos'],
]);

function allAffixes(state: CraftingItemState): CraftedAffixInstance[] {
  return [...state.prefixes, ...state.suffixes];
}

/** Exclude the source's own blocking tags, then match within its pool and side. */
export function convertElementalAffixesForAldurRune(
  state: CraftingItemState, runeName: string, ctx: CraftDataContext, rng: CraftRng,
): CraftingItemState {
  const name = runeDef(runeName)?.en ?? runeName;
  const target = ALDUR_TARGETS.get(name);
  if (!target) return state;
  const next = structuredClone(state);
  next.runes.push(name);
  (next.lockedRunes ??= []).push(name);
  for (const aff of allAffixes(next)) {
    const source = /Cold|Fire|Lightning/.exec(aff.group)?.[0] ?? /Cold|Fire|Lightning/.exec(aff.modId)?.[0];
    if (!source || source === target) continue;
    const group = aff.group.replaceAll(source, target);
    const id = aff.modId.replaceAll(source, target).replace(/_$/, '');
    const report = computePoolProbabilities(next, ctx, {
      pool: aff.pool, excludeUid: aff.uid, ignoreSlotCapacity: true, allowedSides: [aff.side],
    });
    const tiers = (aff.side === 'P' ? report.prefixGroups : report.suffixGroups).flatMap((g) => g.tiers);
    const rank = aff.tierRank ?? tiers.find((t) => t.mod.id === aff.modId)?.tierRank;
    const exclusions = new Set<string>();
    for (const other of allAffixes(next)) {
      if (other !== aff) addModExclusions(exclusions, other.group, resolveAffixFamilies(ctx, other.modId, other.group));
    }
    const candidates = tiers.filter(({ mod }) => !hasModExclusion(exclusions, mod.g, mod.families) &&
      ((group !== aff.group && mod.g === group) || (aff.modId.includes(source) && mod.id.replace(/_$/, '') === id)));
    const match = candidates.find((t) => t.mod.id.replace(/_$/, '') === id)
      ?? candidates.find((t) => t.tierRank === rank)
      ?? candidates.sort((a, b) => Math.abs(a.mod.lv - aff.level) - Math.abs(b.mod.lv - aff.level))[0];
    if (!match) continue;

    const converted = instantiateRolledMod(match.mod, aff.side, rng, {
      tierRank: match.tierRank, isFractured: aff.isFractured, isCrafted: aff.isCrafted, isDesecrated: aff.isDesecrated,
    });
    converted.uid = aff.uid;
    converted.pool = aff.pool;
    if (aff.forgemark) converted.forgemark = aff.forgemark;
    const side = aff.side === 'P' ? next.prefixes : next.suffixes;
    side[side.indexOf(aff)] = converted;
  }
  return next;
}

type EndgameAction = Extract<CraftActionPayload, { kind: 'socket_rune' | 'replace_rune' | 'unsocket_rune' | 'anoint' | 'vaal_infuser' }>;

export function isEndgameAction(action: CraftActionPayload): action is EndgameAction {
  return action.kind === 'replace_rune' || action.kind === 'socket_rune' || action.kind === 'unsocket_rune'
    || action.kind === 'anoint' || action.kind === 'vaal_infuser';
}

export function baseQualityCap(state: CraftingItemState, ordinaryCap = 20): number {
  let fixedCap = state.runes.some((r) => /Legacy of Serle's Grit/i.test(runeDef(r)?.en ?? r)) ? 40 : 0;
  let bonus = 0;
  const lines = [
    ...(state.rarity === 'UNIQUE' && state.uniqueImplicits
      ? state.uniqueImplicits.map((m) => m.line)
      : state.implicits),
    ...(state.rarity === 'UNIQUE'
      ? state.uniqueExplicits?.map((m) => m.line) ?? []
      : [...state.prefixes, ...state.suffixes]
          .filter((a) => !(a.forgemark && a.forgemark.kind !== 'upgrading_forgemark'))
          .flatMap((a) => a.enLines)),
  ];
  for (const line of lines) {
    const fixedMatch = line.match(/Maximum Quality is (\d+)%/i);
    if (fixedMatch) fixedCap = Math.max(fixedCap, Number(fixedMatch[1]));
    const bonusMatch = line.match(/\+(\d+)% to Maximum Quality/i);
    if (bonusMatch) bonus += Number(bonusMatch[1]);
  }
  return Math.max(ordinaryCap, 20 + bonus, fixedCap);
}

function runeDef(name: string): CraftRuneDef | undefined {
  const normalized = stripPoe2Markup(name).trim().toLowerCase();
  // Accept snake_case aliases for the catalog's PascalCase IDs.
  const id = normalized.replaceAll('_', '');
  return CRAFT_RUNE_CATALOG.find((r) => r.id.toLowerCase() === id || r.en.toLowerCase() === normalized);
}

/** Called after the common item and reveal guards in validateCraftAction. */
export function validateEndgameAction(state: CraftingItemState, action: EndgameAction): CraftValidationResult {
  const fail = (reasonCode: string, reasonEn: string, reasonZh: string, reasonZhTw: string) =>
    ({ valid: false, reasonCode, reasonEn, reasonZh, reasonZhTw, consumedOmenIds: [] });
  switch (action.kind) {
    case 'replace_rune': {
      const removal = validateEndgameAction(state, { kind: 'unsocket_rune', index: action.index });
      if (!removal.valid) return removal;
      return validateEndgameAction(withoutCraftRune(state, action.index),
        { kind: 'socket_rune', runeName: action.runeName });
    }
    case 'socket_rune': {
      const name = canonicalRune(action.runeName);
      if (state.runes.some(convertsSockets) || (convertsSockets(name) && state.runes.length))
        return fail('jewel_conversion', "Cadigan's Epiphany cannot be combined with other augments.",
          '卡迪甘的顿悟不能与其他增幅物一起镶嵌。', '卡迪甘的頓悟不能與其他增幅物一起鑲嵌。');
      if (state.runes.length >= Math.min(state.socketCount, augmentCapacity(state)))
        return fail('no_open_socket', 'No open socket.', '没有空插槽。', '沒有空插槽。');
      const def = runeDef(name);
      const { keys, allows } = runeRules(state);
      const effect = runeEffect(keys, name);
      if (!allows(name, effect?.type ?? def?.kind) ||
          (!effect && (getPoe2RunesData()?.runes?.[name] || !def?.classes.some(c => keys.includes(c)))))
        return fail('rune_class_mismatch', 'This rune does not fit this item class.', '该符文不适用于此类物品。', '該符文不適用於此類物品。');
      if ((effect?.limit === 1 || def?.limit === 1) && (state.runes.some(r => canonicalRune(r) === name)
          || (action.fillAll && state.socketCount - state.runes.length > 1)))
        return fail('rune_limit', 'Only one of this rune is allowed.', '此符文只能镶嵌一个。', '此符文只能鑲嵌一個。');
      break;
    }
    case 'unsocket_rune': {
      const stored = state.runes[action.index];
      if (!Number.isInteger(action.index) || stored === undefined)
        return fail('invalid_rune_index', 'Invalid rune index.', '无效的符文位置。', '無效的符文位置。');
      const def = runeDef(stored);
      const rune = def?.en ?? stored;
      if (def?.irreversible || state.lockedRunes?.some((r) => (runeDef(r)?.en ?? r) === rune))
        return fail('rune_irreversible', 'Aldur runes cannot be removed once socketed!', '奥杜尔符文镶嵌后无法取下！', '奧杜爾符文鑲嵌後無法取下！');
      const runes = state.runes.filter((_, i) => i !== action.index);
      if (/Legacy of Serle's Grit/i.test(rune) && state.quality > baseQualityCap({ ...state, runes }, 30))
        return fail('quality_cap_exceeded', 'Cannot remove while quality exceeds 30%.', '品质超过 30% 时无法取下该符文。', '品質超過 30% 時無法取下該符文。');
      const caps = getAffixCapacities({ ...state, runes });
      if (/Serle's Triumph/i.test(rune) && state.suffixes.length > caps.maxSuffixes)
        return fail('suffix_cap_exceeded', 'Remove an excess suffix first.', '请先移除多余的后缀。', '請先移除多餘的後綴。');
      if (/Astrid's Creativity/i.test(rune) && allAffixes(state).filter((a) => a.isCrafted).length > caps.maxCrafted)
        return fail('crafted_cap_exceeded', 'Remove an excess crafted modifier first.', '请先移除多余的工艺词缀。', '請先移除多餘的工藝詞綴。');
      break;
    }
    case 'anoint':
      if (state.itemClass !== 'Amulet')
        return fail('amulet_only', 'Only amulets can be anointed.', '只能为项链涂油。', '只能為項鍊塗油。');
      break;
    case 'vaal_infuser':
      if (!runeSlots(state.itemClass).length)
        return fail('quality_target', 'Requires a weapon or armour.', '仅适用于武器或护甲。', '僅適用於武器或護甲。');
      if (state.quality < 20)
        return fail('quality_too_low', 'Requires at least 20% Quality.', '需要至少 20% 品质。', '需要至少 20% 品質。');
      if (state.quality >= baseQualityCap(state, 30))
        return fail('quality_cap', 'Quality is at its limit.', '品质已达上限。', '品質已達上限。');
  }
  return { valid: true, consumedOmenIds: [] };
}

type ActionChanges = Omit<CraftExecutionResult, 'ok' | 'validation' | 'remainingOmenIds'>;

export function applyEndgameAction(
  state: CraftingItemState, action: EndgameAction, ctx: CraftDataContext, rng: CraftRng,
): ActionChanges {
  let next = structuredClone(state);
  const consumedMaterials: Record<string, number> = {};
  const result = (logEn: string, logZh: string, logZhTw: string): ActionChanges => ({
    nextState: next, consumedMaterials, addedAffixes: [], removedAffixes: [], logEn, logZh, logZhTw,
  });
  switch (action.kind) {
    case 'replace_rune': {
      const changes = applyEndgameAction(withoutCraftRune(next, action.index), { kind: 'socket_rune', runeName: action.runeName }, ctx, rng);
      const runes = changes.nextState.runes;
      runes.splice(action.index, 0, runes.pop()!);
      return changes;
    }
    case 'socket_rune': {
      const name = canonicalRune(action.runeName);
      const def = runeDef(name);
      const count = action.fillAll ? state.socketCount - state.runes.length : 1;
      consumedMaterials[def?.id ?? name] = count;
      const changes = result(`Socketed ${name}.`, def ? `已镶嵌${def.zh}。` : '已镶嵌符文。', def ? `已鑲嵌${def.zhTw}。` : '已鑲嵌符文。');
      if (def?.irreversible) {
        changes.nextState = convertElementalAffixesForAldurRune(state, name, ctx, rng);
        const before = allAffixes(next);
        allAffixes(changes.nextState).forEach((aff, i) => {
          if (aff.modId !== before[i]!.modId) {
            changes.removedAffixes.push(before[i]!);
            changes.addedAffixes.push(aff);
          }
        });
        for (let i = 1; i < count; i++) {
          changes.nextState.runes.push(name);
          changes.nextState.lockedRunes?.push(name);
        }
      } else {
        for (let i = 0; i < count; i++) next.runes.push(name);
        if (convertsSockets(name)) {
          next.jewelSocketLimit = state.jewelSocketCount ?? 0;
          changes.nextState = normalizeCraftSockets(next);
        }
      }
      return changes;
    }
    case 'unsocket_rune': {
      const name = state.runes[action.index]!;
      next = withoutCraftRune(next, action.index);
      const def = runeDef(name);
      return result(`Removed ${def?.en ?? stripPoe2Markup(name)}.`, `已取下${def?.zh ?? '符文'}。`, `已取下${def?.zhTw ?? '符文'}。`);
    }
    case 'anoint': {
      const { passiveId, en, zh, zhTw, oils } = action;
      next.anoint = { passiveId, en: stripPoe2Markup(en), zh: stripPoe2Markup(zh), zhTw: stripPoe2Markup(zhTw), oils: oils?.slice() };
      for (const oil of oils ?? []) consumedMaterials[oil] = (consumedMaterials[oil] ?? 0) + 1;
      return result(`Allocates ${next.anoint.en}.`, `已配置「${next.anoint.zh}」。`, `已配置「${next.anoint.zhTw}」。`);
    }
    case 'vaal_infuser': {
      consumedMaterials.VaalInfuser = 1;
      const cap = baseQualityCap(state, 30);
      if (state.rarity === 'UNIQUE') {
        next.quality = cap;
        next.corrupted = true;
        return result(`Quality raised to ${cap}%. Item corrupted.`, `品质提升至 ${cap}%，装备已腐化。`, `品質提升至 ${cap}%，裝備已腐化。`);
      }
      const risk = state.quality < 24 ? 0.15 : state.quality < 27 ? 0.25 : 0.35;
      if (rng() < risk) {
        next.corrupted = true;
        return result('Infusion failed. The item is corrupted.', '灌注失败，物品已腐化。', '灌注失敗，物品已腐化。');
      }
      next.quality = Math.min(cap, state.quality + 1 + Math.floor(rng() * 3));
      return result(`Quality increased to ${next.quality}%.`, `品质提升至 ${next.quality}%。`, `品質提升至 ${next.quality}%。`);
    }
  }
}

const LOCK_ACTIONS: Record<HinekoraPreviewActionId, string> = {
  fracture: 'FracturingOrb', vaal: 'CurrencyCorrupt', double_corrupt: 'ArchitectsOrb',
  sanctify: 'OmenofSanctification', vaal_cultivate: 'VaalCultivationOrb', vaal_infuser: 'VaalInfuser',
  chaos: 'ChaosOrb', greater_chaos: 'GreaterChaosOrb', perfect_chaos: 'PerfectChaosOrb',
  annul: 'OrbofAnnulment', exalt: 'ExaltedOrb', greater_exalt: 'GreaterExaltedOrb',
  perfect_exalt: 'PerfectExaltedOrb', divine: 'DivineOrb',
};

/** Stable across menu reordering, invalid actions and different draw counts per action. */
export function createHinekoraRng(seed: number, actionId: HinekoraPreviewActionId): CraftRng {
  let subSeed = seed >>> 0;
  for (const char of actionId) subSeed = Math.imul(subSeed ^ char.charCodeAt(0), 16777619);
  return createSeededRng(subSeed);
}

function previewRisk(
  state: CraftingItemState, actionId: HinekoraPreviewActionId, result: CraftExecutionResult,
): HinekoraPreviewOutcome['risk'] {
  const { nextState: next, removedAffixes, addedAffixes } = result;
  if (actionId === 'vaal_cultivate' || actionId === 'sanctify') return 'high';
  const valuable = (a: CraftedAffixInstance) => a.tierRank != null ? a.tierRank <= 2 : a.level >= 75;
  const lost = removedAffixes.some(valuable);
  const corruptionGain = next.quality > state.quality || next.corruptedImplicits?.length || next.socketCount > state.socketCount || addedAffixes.length;
  if (next.destroyed || (next.corrupted && (lost || !corruptionGain))) return 'brick';
  const removed = removedAffixes[0];
  const added = addedAffixes[0];
  if (!next.corrupted && removed && added && removed.group === added.group && added.level > removed.level) return 'safe';
  if (lost) return 'high';
  if (actionId === 'double_corrupt') return 'high';
  if (next.corrupted) return 'medium';
  if (next.quality > state.quality || (!removedAffixes.length && addedAffixes.length)) return 'safe';
  if (actionId === 'fracture' && allAffixes(next).some((a) => a.isFractured && valuable(a))) return 'safe';
  return 'medium';
}

export function previewHinekoraOutcomes(
  state: CraftingItemState, ctx: CraftDataContext, seed: number, activeOmenIds: readonly string[] = [],
): HinekoraPreviewOutcome[] {
  return (Object.keys(LOCK_ACTIONS) as HinekoraPreviewActionId[]).map((actionId): HinekoraPreviewOutcome => {
    const id = LOCK_ACTIONS[actionId];
    const actionPayload: CraftActionPayload = actionId === 'vaal_infuser' || actionId === 'double_corrupt' || actionId === 'sanctify'
      ? { kind: actionId } : { kind: 'currency', id };
    const label = actionId === 'vaal_infuser'
      ? { en: 'Vaal Infuser', zh: '瓦尔助能装置', zhTw: '瓦爾助能裝置' }
      : actionId === 'double_corrupt'
      ? { en: "Twice Corrupt · Architect's Orb", zh: '双倍腐化 · 建筑师宝珠', zhTw: '雙倍腐化 · 建築師寶珠' }
      : actionId === 'sanctify'
      ? { en: 'Divine Orb + Omen of Sanctification', zh: '神圣石 + 神圣预兆', zhTw: '神聖石 + 聖化之兆' }
      : ctx.meta.currencies.find((c) => c.id === id);
    const base = {
      actionId, actionPayload, labelEn: label?.en ?? 'Unavailable currency',
      labelZh: label?.zh ?? '通货不可用', labelZhTw: label?.zhTw ?? '通貨不可用',
    };
    const item = structuredClone(state);
    const validation = validateCraftAction(item, actionPayload, activeOmenIds, ctx);
    if (!validation.valid) return {
      ...base, valid: false, risk: 'medium', summaryEn: validation.reasonEn!,
      summaryZh: validation.reasonZh!, summaryZhTw: validation.reasonZhTw!,
    };
    // The currency can also replace an unrelated Unique. Only preview actual cultivation.
    if (actionId === 'vaal_cultivate' && !cultivationPlan(item, ctx).entry?.cultivated) return {
      ...base, valid: false, risk: 'high', summaryEn: 'Requires a Corrupted Vaal Unique eligible for cultivation.',
      summaryZh: '需要可培育的已腐化瓦尔传奇物品。', summaryZhTw: '需要可栽培的已腐化瓦爾傳奇物品。',
    };
    const result = applyCraftAction(item, actionPayload, activeOmenIds, ctx, createHinekoraRng(seed, actionId));
    // The normal engine allocates transient UIDs from a process-wide counter.
    // Keep inherited UIDs intact and give new rolls reproducible preview identities.
    result.addedAffixes.forEach((aff, i) => { aff.uid = `lock_${seed}_${actionId}_${i}_${aff.modId}`; });
    return {
      ...base, valid: result.ok, nextState: result.nextState, risk: previewRisk(state, actionId, result),
      summaryEn: stripPoe2Markup(result.logEn), summaryZh: stripPoe2Markup(result.logZh),
      summaryZhTw: stripPoe2Markup(result.logZhTw),
    };
  });
}

/** Replay the locked substream and charge a Lock only when the craft actually executes. */
export function executeHinekoraOutcome(
  state: CraftingItemState, ctx: CraftDataContext, outcome: HinekoraPreviewOutcome,
  seed: number, activeOmenIds: readonly string[] = [],
): CraftExecutionResult {
  if (!outcome.valid || (outcome.actionId === 'vaal_cultivate' && !cultivationPlan(state, ctx).entry?.cultivated)) {
    const logEn = 'This locked outcome is unavailable.';
    const logZh = '此发辫预览结果不可用。';
    const logZhTw = '此髮辮預覽結果無法使用。';
    return { ok: false, nextState: state, remainingOmenIds: [...activeOmenIds], consumedMaterials: {},
      addedAffixes: [], removedAffixes: [], logEn, logZh, logZhTw,
      validation: { valid: false, reasonCode: 'invalid_lock', consumedOmenIds: [],
        reasonEn: logEn, reasonZh: logZh, reasonZhTw: logZhTw } };
  }
  const result = applyCraftAction(state, outcome.actionPayload, activeOmenIds, ctx, createHinekoraRng(seed, outcome.actionId));
  if (result.ok) result.consumedMaterials.HinekorasLock = 1;
  return result;
}

function selectedAffixes(item: CraftingItemState, uids: string[]): CraftedAffixInstance[] {
  return allAffixes(item).filter((a) => uids.includes(a.uid));
}

/**
 * Estimated per-modifier survival. At level 82 the factor is about 0.42–0.49
 * (18–24% for two), versus 0.62–0.70 around level 42. Apply calibrated
 * category weights with diminishing returns so rare mods still have a chance.
 */
function survivalFactor(aff: CraftedAffixInstance, base: CraftingItemState, ctx: CraftDataContext): number {
  const mod = ctx.modById.get(aff.modId);
  const normal = ctx.meta.defaultNormalWeight;
  const weight = mod ? resolveCalibratedWeight(mod, aff.tierRank ?? 1, ctx, resolveRecombBaseCategory(base, ctx)).weight : normal;
  const relativeWeight = Math.max(0, weight) / Math.max(1, normal);
  // Smooth estimate, not a client weight. Mod level dominates donor item level.
  const factor = 0.85 - 0.40 * aff.level / 82 - 0.05 * base.itemLevel / 82
    + 0.16 * relativeWeight / (1 + relativeWeight);
  return Math.max(0.011, Math.min(0.989, factor));
}

function recombinePlan(input: RecombineInput, ctx: CraftDataContext) {
  const { itemA, itemB, selectedAUids, selectedBUids } = input;
  const base = input.chosenBase === 'B' ? itemB : itemA;
  const fromA = selectedAffixes(itemA, selectedAUids);
  const fromB = selectedAffixes(itemB, selectedBUids);
  const selected = [...fromA, ...fromB];
  const prefixCount = selected.filter((a) => a.side === 'P').length;
  const suffixCount = selected.length - prefixCount;
  const preview: RecombinePreview = {
    valid: false, successProbability: 0, selectedCount: selected.length, prefixCount, suffixCount,
    expectedCostNoteEn: 'Estimated chance. Each attempt consumes both items.',
    expectedCostNoteZh: '成功率为估算值，每次尝试消耗两件物品。',
    expectedCostNoteZhTw: '成功率為估算值，每次嘗試消耗兩件物品。',
  };
  const invalid = (reasonEn: string, reasonZh: string, reasonZhTw: string) =>
    ({ preview: { ...preview, reasonEn, reasonZh, reasonZhTw }, selected });
  if (itemA.rarity === 'UNIQUE' || itemB.rarity === 'UNIQUE')
    return invalid('Unique items cannot be recombined.', '传奇装备无法重组。', '傳奇裝備無法重組。');
  if (itemA === itemB || (itemA.id && itemA.id === itemB.id))
    return invalid('Choose two distinct items to recombine.', '请选择两件不同的装备进行重组。', '請選擇兩件不同的裝備進行重組。');
  if ([itemA, itemB].some((s) => s.destroyed || s.corrupted || s.sanctified || s.pendingDesecration || s.pendingDesecrations?.length))
    return invalid('Both items must be modifiable and fully revealed.', '两件物品都必须可修改且已完全揭露。', '兩件物品都必須可修改且已完全揭露。');
  if (itemA.itemClass !== itemB.itemClass)
    return invalid('Both items must be of the same class.', '两件物品必须属于同一类别。', '兩件物品必須屬於同一類別。');
  if (!fromA.length || !fromB.length || fromA.length !== selectedAUids.length || fromB.length !== selectedBUids.length
    || selectedAUids.some((uid) => selectedBUids.includes(uid)))
    return invalid('Select at least one distinct modifier from each item.', '请从每件物品上各选至少一个不同的词缀。', '請從每件物品上各選至少一個不同的詞綴。');
  const exclusions = new Set<string>();
  for (const affix of selected) {
    const families = resolveAffixFamilies(ctx, affix.modId, affix.group);
    if (hasModExclusion(exclusions, affix.group, families))
      return invalid('Selected modifiers share a family.', '所选词缀属于同一词缀组。', '所選詞綴屬於同一詞綴組。');
    addModExclusions(exclusions, affix.group, families);
  }
  if (selected.filter((a) => a.isFractured).length > 1)
    return invalid('Only one fractured modifier can be selected.', '只能选择一个分裂词缀。', '只能選擇一個分裂詞綴。');
  if (base.itemClass !== 'Jewel' && selected.filter((a) => a.isDesecrated).length > 1)
    return invalid('Only one desecrated modifier can be selected on non-jewel items.', '非珠宝物品只能选择一条渎灵词缀。', '非珠寶物品只能選擇一條褻瀆詞綴。');
  for (const candidate of input.randomBase ? [itemA, itemB] : [base]) {
    const caps = getAffixCapacities({ ...candidate, rarity: 'RARE' });
    if (prefixCount > caps.maxPrefixes || suffixCount > caps.maxSuffixes)
      return invalid('Too many prefixes or suffixes for this base.', '前缀或后缀超出底材上限。', '前綴或後綴超出基底上限。');
    if (selected.filter((a) => a.isCrafted).length > caps.maxCrafted)
      return invalid('Too many crafted modifiers.', '工艺词缀超出上限。', '工藝詞綴超出上限。');
  }

  // Survival is determined by each donor before selecting the output base.
  const p = fromA.reduce((prob, aff) => prob * survivalFactor(aff, itemA, ctx), 1)
    * fromB.reduce((prob, aff) => prob * survivalFactor(aff, itemB, ctx), 1);
  preview.valid = true;
  preview.baseSuccessProbability = p;
  preview.luckyApplied = !!input.useLuckyOmen;
  preview.successProbability = input.useLuckyOmen ? 1 - (1 - p) ** 2 : p;
  return { preview, selected };
}

export function previewRecombine(input: RecombineInput, ctx: CraftDataContext): RecombinePreview {
  return recombinePlan(input, ctx).preview;
}

export function executeRecombine(input: RecombineInput, ctx: CraftDataContext, rng: CraftRng): RecombineExecutionResult {
  const { preview, selected } = recombinePlan(input, ctx);
  const { successProbability } = preview;
  if (!preview.valid) return {
    ok: false, succeeded: false, successProbability,
    logEn: preview.reasonEn!, logZh: preview.reasonZh!, logZhTw: preview.reasonZhTw!,
  };
  const chosenBase = input.randomBase ? (rng() < 0.5 ? 'A' : 'B') : input.chosenBase ?? 'A';
  const base = chosenBase === 'A' ? input.itemA : input.itemB;
  const consumedMaterials: Record<string, number> = preview.luckyApplied ? { OmenofRecombination: 1 } : {};
  if (rng() >= successProbability) return {
    ok: true, succeeded: false, successProbability, chosenBase, consumedMaterials,
    logEn: 'Recombination failed — both items were destroyed!',
    logZh: '重组失败，两件物品均已摧毁！', logZhTw: '重組失敗，兩件物品均已摧毀！',
  };

  // Keep the chosen base's sockets and runes, since they determine the validated capacities.
  const resultItem: CraftingItemState = {
    id: `recombined_${input.itemA.id}_${input.itemB.id}`, name: `Crafted ${base.baseName}`,
    baseName: base.baseName, itemClass: base.itemClass, subType: base.subType, slotType: base.slotType,
    rarity: 'RARE', itemLevel: Math.floor((input.itemA.itemLevel + input.itemB.itemLevel) / 2),
    quality: base.quality, catalystQuality: 0, socketLimit: base.socketLimit, baseSocketMax: base.baseSocketMax, socketCount: base.socketCount,
    jewelSocketCount: base.jewelSocketCount, jewelSocketLimit: base.jewelSocketLimit, socketsBeforeConversion: base.socketsBeforeConversion,
    runes: base.runes.slice(), lockedRunes: base.lockedRunes?.slice(), implicits: base.implicits.slice(),
    prefixLimitBonus: base.prefixLimitBonus, suffixLimitBonus: base.suffixLimitBonus, craftedLimitBonus: base.craftedLimitBonus,
    prefixes: [], suffixes: [],
  };
  const used = new Set<string>();
  for (const aff of structuredClone(selected)) {
    while (used.has(aff.uid)) aff.uid += '_B';
    used.add(aff.uid);
    (aff.side === 'P' ? resultItem.prefixes : resultItem.suffixes).push(aff);
  }
  return {
    ok: true, succeeded: true, successProbability, resultItem, chosenBase, consumedMaterials,
    logEn: 'Recombination succeeded. All selected modifiers were retained.',
    logZh: '重组成功，已保留所有选中的词缀。', logZhTw: '重組成功，已保留所有選中的詞綴。',
  };
}
