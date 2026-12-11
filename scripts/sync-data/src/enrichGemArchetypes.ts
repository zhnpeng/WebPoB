import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLuaTable } from './luaParser.js';
import { toSimplifiedZh } from '../../../packages/i18n/src/traditional.js';

export type GameId = 'poe1' | 'poe2';

export const POE1_CLASS_IDS = [
  'Marauder',
  'Duelist',
  'Ranger',
  'Shadow',
  'Witch',
  'Templar',
  'Scion',
] as const;

export const POE2_CLASS_IDS = [
  'Sorceress',
  'Witch',
  'Druid',
  'Warrior',
  'Duelist',
  'Monk',
  'Shadow',
  'Ranger',
  'Mercenary',
  'Huntress',
] as const;

export interface GemArchetypeInput {
  id?: string;
  game: GameId;
  en: string;
  cat: 'active' | 'support';
  color: 'red' | 'green' | 'blue' | 'white';
  tags: string[];
  attr?: [number, number, number];
  tier?: number;
  gtype?: string;
  wreq?: string;
  iconFile?: string;
}

export function classifyPoe1GemClasses(input: GemArchetypeInput): string[] {
  const [rawStr, rawDex, rawInt] = input.attr ?? [0, 0, 0];
  let str = rawStr;
  let dex = rawDex;
  let int = rawInt;
  const tagSet = new Set(input.tags.map((t) => t.toLowerCase()));

  if (str === 0 && dex === 0 && int === 0) {
    if (tagSet.has('strength') || input.color === 'red') str = 100;
    if (tagSet.has('dexterity') || input.color === 'green') dex = 100;
    if (tagSet.has('intelligence') || input.color === 'blue') int = 100;
  }

  // Unattributed white active skills (e.g. Abberath's Fury, Aspect of the Cat, item procs)
  // belong only to All / Scion so they never pollute class tabs alphabetically.
  if (str === 0 && dex === 0 && int === 0) {
    return input.cat === 'support' ? [...POE1_CLASS_IDS] : ['Scion'];
  }

  // Tri-attribute real gems (e.g. Portal, Elemental Hit 33/33/34, Awakened/Exceptional 250/250/250)
  if (str > 0 && dex > 0 && int > 0) {
    return [...POE1_CLASS_IDS];
  }

  const out = new Set<string>();
  if (str >= 60) out.add('Marauder');
  if ((str > 0 && dex > 0) || str >= 75 || dex >= 75) out.add('Duelist');
  if (dex >= 60) out.add('Ranger');
  if ((dex > 0 && int > 0) || dex >= 75 || int >= 75) out.add('Shadow');
  if (int >= 60) out.add('Witch');
  if ((str > 0 && int > 0) || str >= 75 || int >= 75) out.add('Templar');
  out.add('Scion');

  return POE1_CLASS_IDS.filter((id) => out.has(id));
}

export function hasAffirmativeTalismanRequirement(weaponReq: string): boolean {
  return /(?:^|[\s,])talisman\b/i.test(weaponReq);
}

export function classifyPoe2GemClasses(input: GemArchetypeInput): string[] {
  const [str, dex, int] = input.attr ?? [0, 0, 0];
  const hasAttr = str > 0 || dex > 0 || int > 0;
  const isCuttable = (input.tier ?? 0) > 0;
  const tagSet = new Set(input.tags.map((t) => t.toLowerCase()));
  const wreq = (input.wreq ?? '').toLowerCase();
  const gtype = (input.gtype ?? '').toLowerCase();
  const enTrim = input.en.trim();
  const idLower = (input.id ?? '').toLowerCase();
  const icon = (input.iconFile ?? '').trim();

  const ordered = (set: Set<string>): string[] => POE2_CLASS_IDS.filter((id) => set.has(id));

  // Ascendancy-specific overrides before weapon/unarmed fallback
  if (idLower.includes('concoction') || /\bConcoction$/i.test(enTrim)) return ['Ranger'];
  if (/^Archon of Chayula$|^Into the Breach$/i.test(enTrim) || idLower.includes('chayula')) return ['Monk'];
  if (/^Ancestral Spirits$/i.test(enTrim)) return ['Warrior'];
  if (/^Apocalypse$/i.test(enTrim)) return ['Druid'];

  // Weapon / explicit family match (applies to cuttable gems, attributed gems, or non-white gems)
  const newWeaponFamily = wreq.includes('sword') || wreq.includes('dagger') || wreq.includes('trap') || tagSet.has('sword') || tagSet.has('trap');
  if (isCuttable || hasAttr || input.cat === 'support' || input.color !== 'white' || newWeaponFamily) {
    const weaponMatched = new Set<string>();
    if (hasAffirmativeTalismanRequirement(wreq) || gtype === 'shapeshift' || tagSet.has('talisman') || tagSet.has('shapeshift')) {
      weaponMatched.add('Druid');
    }
    if (wreq.includes('mace') || wreq.includes('shield')) {
      weaponMatched.add('Warrior');
    }
    if (wreq.includes('quarterstaff') || (wreq === 'unarmed' && (isCuttable || hasAttr)) || tagSet.has('quarterstaff')) {
      weaponMatched.add('Monk');
    }
    if (/\bbow\b/.test(wreq) || tagSet.has('bow')) {
      weaponMatched.add('Ranger');
    }
    if (
      wreq.includes('crossbow') ||
      gtype === 'banner' ||
      tagSet.has('crossbow') ||
      tagSet.has('ammunition') ||
      tagSet.has('grenade')
    ) {
      weaponMatched.add('Mercenary');
    }
    if (wreq.includes('spear') || tagSet.has('spear')) {
      weaponMatched.add('Huntress');
    }
    if (wreq.includes('sword') || tagSet.has('sword')) weaponMatched.add('Duelist');
    if (wreq.includes('dagger') || wreq.includes('trap') || tagSet.has('trap')) weaponMatched.add('Shadow');
    if (weaponMatched.size > 0) {
      return ordered(weaponMatched);
    }
  }

  if (input.cat === 'support') {
    const sup = new Set<string>();
    const hasStr = str > 0 || tagSet.has('strength') || (!hasAttr && input.color === 'red');
    const hasDex = dex > 0 || tagSet.has('dexterity') || (!hasAttr && input.color === 'green');
    const hasInt = int > 0 || tagSet.has('intelligence') || (!hasAttr && input.color === 'blue');
    if (hasStr) {
      sup.add('Duelist');
      sup.add('Warrior');
      sup.add('Mercenary');
      sup.add('Druid');
    }
    if (hasDex) {
      sup.add('Duelist');
      sup.add('Shadow');
      sup.add('Ranger');
      sup.add('Huntress');
      sup.add('Mercenary');
      sup.add('Monk');
    }
    if (hasInt) {
      sup.add('Shadow');
      sup.add('Sorceress');
      sup.add('Witch');
      sup.add('Monk');
      sup.add('Druid');
    }
    if (sup.size === 0) {
      return [...POE2_CLASS_IDS];
    }
    return ordered(sup);
  }

  // Unattributed Tier-0 white active skills are item/monster/internal procs (e.g. Basic Bolt, Animus Splinters):
  // keep them only in "All" unless their official GGG SkillIcon explicitly prefixes a class name.
  if (!isCuttable && !hasAttr && input.color === 'white') {
    if (/^Sorceress/i.test(icon)) return ['Sorceress'];
    if (/^Witch/i.test(icon)) return ['Witch'];
    if (/^Druid/i.test(icon)) return ['Druid'];
    if (/^Warrior/i.test(icon)) return ['Warrior'];
    if (/^Duelist/i.test(icon)) return ['Duelist'];
    if (/^Shadow/i.test(icon)) return ['Shadow'];
    if (/^Monk/i.test(icon)) return ['Monk'];
    if (/^Ranger/i.test(icon)) return ['Ranger'];
    if (/^Mercenary/i.test(icon)) return ['Mercenary'];
    if (/^Huntress/i.test(icon)) return ['Huntress'];
    return [];
  }

  // Official GGG SkillIcons class prefixes (excluding Firestorm which reuses PoE 1 WitchFirestorm.dds)
  if (/^Firestorm$/i.test(enTrim)) return ['Sorceress'];
  if (/^Sorceress/i.test(icon)) return ['Sorceress'];
  if (/^Witch/i.test(icon)) return ['Witch'];
  if (/^Druid/i.test(icon)) return ['Druid'];
  if (/^Warrior/i.test(icon)) return ['Warrior'];
  if (/^Duelist/i.test(icon)) return ['Duelist'];
  if (/^Shadow/i.test(icon)) return ['Shadow'];
  if (/^Monk/i.test(icon)) return ['Monk'];
  if (/^Ranger/i.test(icon)) return ['Ranger'];
  if (/^Mercenary/i.test(icon)) return ['Mercenary'];
  if (/^Huntress/i.test(icon)) return ['Huntress'];

  // Attribute ratio & mechanic classification for active / spirit skills
  if ((str > 0 && dex === 0 && int === 0) || gtype === 'warcry') return ['Warrior'];
  if (str > 0 && dex > 0 && int === 0) return ['Duelist', 'Mercenary'];
  if (str === 0 && dex > 0 && int > 0) return ['Monk', 'Shadow'];
  if (str > 0 && dex === 0 && int > 0) {
    if (str > int) return ['Warrior', 'Druid'];
    if (int > str) return ['Sorceress', 'Witch'];
    return ['Druid'];
  }
  if (str === 0 && dex > 0 && int === 0) {
    if (/^Bloodhound's Mark$/i.test(enTrim) || (tagSet.has('companion') && !/^Rhoa Mount$/i.test(enTrim))) {
      return ['Huntress'];
    }
    if (/^(?:Sniper's Mark|Voltaic Mark|Rhoa Mount|Alchemist's Boon)$/i.test(enTrim)) {
      return ['Ranger'];
    }
    return ['Ranger', 'Huntress'];
  }
  if (str === 0 && dex === 0 && int > 0) {
    const hasEle = tagSet.has('fire') || tagSet.has('cold') || tagSet.has('lightning');
    if (
      gtype === 'minion' ||
      tagSet.has('minion') ||
      tagSet.has('chaos') ||
      (tagSet.has('physical') && !hasEle) ||
      /^(?:Temporal Chains|Enfeeble|Blasphemy|Vulnerability)$/i.test(enTrim)
    ) {
      return ['Witch'];
    }
    if (hasEle) return ['Sorceress'];
    return ['Sorceress', 'Witch'];
  }

  // Colored fallback when attr is absent (e.g. offline/curated active gems)
  if (input.color === 'red') return ['Warrior'];
  if (input.color === 'green') {
    return tagSet.has('spear') || tagSet.has('melee') ? ['Huntress'] : ['Ranger', 'Huntress'];
  }
  if (input.color === 'blue') {
    const hasEle = tagSet.has('fire') || tagSet.has('cold') || tagSet.has('lightning');
    if (tagSet.has('minion') || tagSet.has('chaos')) return ['Witch'];
    if (hasEle) return ['Sorceress'];
    return ['Sorceress', 'Witch'];
  }
  return [];
}

export function classifyGemClasses(input: GemArchetypeInput): string[] {
  return input.game === 'poe2' ? classifyPoe2GemClasses(input) : classifyPoe1GemClasses(input);
}

interface RawLuaGem {
  name?: string;
  variantId?: string;
  grantedEffectId?: string;
  reqStr?: number;
  reqDex?: number;
  reqInt?: number;
  Tier?: number;
  gemType?: string;
  weaponRequirements?: string;
  tags?: Record<string, boolean>;
}

function normalizeGemKey(name: string): string {
  return name.toLowerCase().trim().replace(/\s+support$/i, '');
}

const cleanId = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const hasCjk = (value: string): boolean => /[\u4e00-\u9fff]/.test(value);

// Description prose contains characters beyond the shared stat/UI converter.
const descriptionTwToCn = new Map(
  '佈布 償偿 匯汇 嚇吓 幟帜 復复 擲掷 檻槛 沒没 滾滚 滿满 牆墙 瘓痪 盪荡 砲炮 荊荆 軸轴 迴回 週周 遠远 錐锥 錮锢 難难 靜静 類类 髏髅'
    .split(' ').map((pair) => [pair[0]!, pair[1]!] as const),
);

export function simplifyGemDescription(description: string): string {
  return [...toSimplifiedZh(description)]
    .map((char) => descriptionTwToCn.get(char) ?? char).join('')
    .replace(/冰冷/g, '冰霜').replace(/机率/g, '几率').replace(/串连/g, '连接');
}

export function stripGemDescriptionMarkup(raw: string): string {
  return raw
    .replace(/\[[^\[\]|]+\|([^\[\]]+)\]/g, '$1')
    .replace(/\[([^\[\]|]+)\]/g, '$1')
    .replace(/\[?[A-Za-z][A-Za-z0-9_]*\|(?=[\u4e00-\u9fff])/g, '')
    .replace(/([。！？])\s*\]+\.?/g, '$1')
    .replace(/[\[\]]/g, '')
    .replace(/<[^>]+>\{([^{}]*)\}/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeChineseGemDescription(raw: string, locale: 'zh-CN' | 'zh-TW'): string | undefined {
  if (!hasCjk(raw)) return undefined;
  const translated = raw
    .replace(/的\s*\[?Minions\]?\s*技能/g, locale === 'zh-CN' ? '的召唤技能' : '的召喚技能')
    .replace(/\[Minions\]/g, locale === 'zh-CN' ? '召唤生物' : '召喚物');
  const text = stripGemDescriptionMarkup(translated);
  // Unknown English keywords are omitted until a verified translation is available.
  if (!hasCjk(text) || /[|\[\]<>]/.test(text) || /[A-Za-z]{2,}/.test(text)) return undefined;
  return text;
}

export interface LuaSkillDescription {
  name?: string;
  cat: 'active' | 'support';
  desc?: string;
  reqLv?: [number, number];
}

export function extractSkillDescriptionsFromLua(txt: string): Map<string, LuaSkillDescription> {
  const skills = new Map<string, LuaSkillDescription>();
  for (const match of txt.matchAll(/^skills\["([^"]+)"\]\s*=\s*\{([\s\S]*?)^\}/gm)) {
    const body = match[2]!;
    const readString = (field: string): string | undefined => {
      const value = new RegExp(`^\\t${field}\\s*=\\s*"((?:\\\\.|[^"\\\\])*)"`, 'm').exec(body)?.[1];
      return value?.replace(/\\(["\\nr])/g, (_, ch: string) => ch === 'n' || ch === 'r' ? '\n' : ch);
    };
    const description = readString('description');
    const skill: LuaSkillDescription = {
      name: readString('name'),
      cat: /^\tsupport\s*=\s*true\b/m.test(body) ? 'support' : 'active',
      ...(description ? { desc: stripGemDescriptionMarkup(description) } : {}),
    };
    const levelsBody = /^\tlevels\s*=\s*\{([\s\S]*?)^\t\}/m.exec(body)?.[1] ?? '';
    const levels = new Map<number, number>();
    for (const level of levelsBody.matchAll(/^\t\t\[(\d+)\]\s*=\s*\{([^\n}]*)\}/gm)) {
      const requirement = /\blevelRequirement\s*=\s*(\d+(?:\.\d+)?)/.exec(level[2]!)?.[1];
      if (Number(level[1]) > 0 && requirement !== undefined && Number.isFinite(Number(requirement))) {
        levels.set(Number(level[1]), Number(requirement));
      }
    }
    const keys = [...levels.keys()].sort((a, b) => a - b);
    const first = levels.get(1) ?? levels.get(keys[0]!);
    const last = levels.get(20) ?? levels.get(keys.filter((key) => key <= 20).at(-1)!);
    if (first !== undefined) skill.reqLv = [first, last ?? first];
    skills.set(match[1]!, skill);
  }
  return skills;
}

type DecodedRow = Record<string, unknown>;
export interface LocalizedDescriptionIndex {
  byId: Map<string, string | null>;
  byName: Map<string, string | null>;
  byIdAndDescription: Map<string, string | null>;
  byNameAndDescription: Map<string, string | null>;
}

// Ambiguous names/IDs must never transfer one skill's description to another.
function addUnambiguous(index: Map<string, string | null>, key: string, description: string): void {
  if (!key) return;
  if (!index.has(key)) index.set(key, description);
  else if (index.get(key) !== description) index.set(key, null);
}

export function indexLocalizedGemDescriptions(
  english: DecodedRow[], localized: DecodedRow[], category: 'active' | 'support',
  locale: 'zh-CN' | 'zh-TW' = 'zh-TW',
): LocalizedDescriptionIndex {
  const result: LocalizedDescriptionIndex = {
    byId: new Map(), byName: new Map(), byIdAndDescription: new Map(), byNameAndDescription: new Map(),
  };
  const byId = new Map(localized.filter((row) => typeof row.Id === 'string').map((row) => [row.Id, row]));
  const byIndex = new Map(localized.filter((row) => typeof row._index === 'number').map((row) => [row._index, row]));
  for (const row of english) {
    const translated = byId.get(row.Id) ?? byIndex.get(row._index);
    if (!translated || (row.Id && translated.Id && row.Id !== translated.Id)) continue;
    const raw = translated[category === 'support' ? 'SupportText' : 'Description'];
    if (typeof raw !== 'string') continue;
    const description = sanitizeChineseGemDescription(raw, locale);
    if (!description) continue;
    const rawEnglish = row[category === 'support' ? 'SupportText' : 'Description'];
    const englishDescription = typeof rawEnglish === 'string' ? stripGemDescriptionMarkup(rawEnglish) : '';
    for (const value of [row.Id, row.GrantedEffect, translated.Id, translated.GrantedEffect]) {
      if (typeof value === 'string') {
        addUnambiguous(result.byId, cleanId(value), description);
        if (englishDescription) addUnambiguous(result.byIdAndDescription, `${cleanId(value)}:${englishDescription}`, description);
      }
    }
    for (const field of category === 'support' ? ['SupportName', 'Name'] : ['DisplayedName']) {
      for (const source of [row, translated]) {
        if (typeof source[field] === 'string') {
          const name = normalizeGemKey(source[field]);
          addUnambiguous(result.byName, name, description);
          if (name && englishDescription) addUnambiguous(result.byNameAndDescription, `${name}:${englishDescription}`, description);
        }
      }
    }
  }
  return result;
}

function loadLocalizedDescriptions(directory: string | undefined, locale: string): Record<'active' | 'support', LocalizedDescriptionIndex> {
  const load = (table: string, category: 'active' | 'support'): LocalizedDescriptionIndex => {
    const english = directory && path.join(directory, `${table}.json`);
    const localized = directory && path.join(directory, `${table}.${locale}.json`);
    return indexLocalizedGemDescriptions(
      english && fs.existsSync(english) ? JSON.parse(fs.readFileSync(english, 'utf8')) : [],
      localized && fs.existsSync(localized) ? JSON.parse(fs.readFileSync(localized, 'utf8')) : [],
      category,
      locale === 'Simplified Chinese' ? 'zh-CN' : 'zh-TW',
    );
  };
  return { active: load('ActiveSkills', 'active'), support: load('GemEffects', 'support') };
}

export function extractSkillIconsFromLua(txt: string): Map<string, string> {
  const icons = new Map<string, string>();
  const blockRe = /^skills\["([^"]+)"\]\s*=\s*\{([\s\S]*?)^\}/gm;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(txt)) !== null) {
    const skillId = m[1]!;
    const body = m[2] ?? '';
    const iconMatch = /^\ticon\s*=\s*"([^"]*)"/m.exec(body);
    const iconBase = (iconMatch?.[1] ?? '').split('/').pop() ?? '';
    if (iconBase) icons.set(skillId, iconBase);
  }
  return icons;
}

function loadPoe2SkillIcons(pob2Dir: string): Map<string, string> {
  const icons = new Map<string, string>();
  const skillsDir = path.join(pob2Dir, 'src/Data/Skills');
  if (!fs.existsSync(skillsDir)) return icons;
  for (const file of ['act_int.lua', 'act_dex.lua', 'act_str.lua', 'minion.lua', 'other.lua']) {
    const full = path.join(skillsDir, file);
    if (!fs.existsSync(full)) continue;
    for (const [skillId, iconBase] of extractSkillIconsFromLua(fs.readFileSync(full, 'utf8'))) {
      icons.set(skillId, iconBase);
    }
  }
  return icons;
}

export function enrichGemsFileFromUpstream(params: {
  game: GameId;
  gemsJsonPath: string;
  upstreamPobDir: string;
  decodedCnDir?: string;
  decodedTwDir?: string;
}): { total: number; matchedLua: number; fallbackClassified: number } {
  const { game, gemsJsonPath, upstreamPobDir } = params;
  const gemsLuaPath = path.join(upstreamPobDir, 'src/Data/Gems.lua');
  const rawTable = parseLuaTable(fs.readFileSync(gemsLuaPath, 'utf8')) as Record<string, RawLuaGem>;
  const icons = game === 'poe2' ? loadPoe2SkillIcons(upstreamPobDir) : new Map<string, string>();
  const skillById = new Map<string, LuaSkillDescription>();
  const skillByName = new Map<string, LuaSkillDescription | null>();
  const skillsDir = path.join(upstreamPobDir, 'src/Data/Skills');
  for (const file of fs.readdirSync(skillsDir).filter((file) => file.endsWith('.lua')).sort()) {
    for (const [id, skill] of extractSkillDescriptionsFromLua(fs.readFileSync(path.join(skillsDir, file), 'utf8'))) {
      skillById.set(cleanId(id), skill);
      if (skill.name) {
        const key = `${skill.cat}:${normalizeGemKey(skill.name)}`;
        if (!skillByName.has(key)) skillByName.set(key, skill);
        else if (JSON.stringify(skillByName.get(key)) !== JSON.stringify(skill)) skillByName.set(key, null);
      }
    }
  }
  const cn = loadLocalizedDescriptions(params.decodedCnDir, 'Simplified Chinese');
  const tw = loadLocalizedDescriptions(params.decodedTwDir, 'Traditional Chinese');

  const byKey = new Map<string, RawLuaGem>();
  const byVariant = new Map<string, RawLuaGem>();
  for (const [luaId, entry] of Object.entries(rawTable)) {
    if (!entry || typeof entry !== 'object') continue;
    const en = String(entry.name ?? '').trim();
    const isSup = Boolean(entry.tags?.support || /support$/i.test(en));
    if (en) {
      const norm = normalizeGemKey(en);
      const catKey = `${isSup ? 'support' : 'active'}:${norm}`;
      if (!byKey.has(catKey)) byKey.set(catKey, entry);
    }
    for (const alt of [luaId, entry.variantId, entry.grantedEffectId]) {
      if (alt) {
        const clean = alt.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!byVariant.has(clean)) byVariant.set(clean, entry);
      }
    }
  }

  const payload = JSON.parse(fs.readFileSync(gemsJsonPath, 'utf8')) as {
    game: GameId;
    count: number;
    gems: Array<Record<string, unknown>>;
  };

  let matchedLua = 0;
  let fallbackClassified = 0;

  for (const gem of payload.gems) {
    const id = String(gem.id ?? '');
    const en = String(gem.en ?? '');
    const cat = (gem.cat === 'support' ? 'support' : 'active') as 'active' | 'support';
    const color = (gem.color as 'red' | 'green' | 'blue' | 'white') ?? 'white';
    const tags = Array.isArray(gem.tags) ? (gem.tags as string[]) : [];
    const strippedId = id.replace(/^poe[12]_/i, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const altIds = Array.isArray(gem.altIds) ? (gem.altIds as string[]) : [];
    const normName = normalizeGemKey(en);

    const lua = altIds.map((alt) => byVariant.get(cleanId(alt))).find(Boolean) ??
      byVariant.get(strippedId) ?? byKey.get(`${cat}:${normName}`);
    const skillIds = [lua?.grantedEffectId, ...altIds, strippedId]
      .filter((id): id is string => Boolean(id)).map(cleanId);
    const skill = skillIds.map((id) => skillById.get(id)).find(Boolean) ?? skillByName.get(`${cat}:${normName}`);
    if (skill?.desc) gem.desc = skill.desc;
    if (skill?.reqLv) gem.reqLv = skill.reqLv;
    const localizedDescription = (index: LocalizedDescriptionIndex): string | undefined => {
      for (const id of skillIds) {
        // Official tables can retain retired variants with the same GrantedEffect.
        // The upstream English description disambiguates these without guessing.
        const description = (skill?.desc && index.byIdAndDescription.get(`${id}:${skill.desc}`)) ?? index.byId.get(id);
        if (description) return description;
      }
      for (const name of [en, skill?.name, gem.zh, gem.zhTw]) {
        if (typeof name !== 'string') continue;
        const key = normalizeGemKey(name);
        const description = (skill?.desc && index.byNameAndDescription.get(`${key}:${skill.desc}`)) ?? index.byName.get(key);
        if (description) return description;
      }
      return undefined;
    };
    const descZhTw = sanitizeChineseGemDescription(localizedDescription(tw[cat]) ?? String(gem.descZhTw ?? ''), 'zh-TW');
    const descZh = sanitizeChineseGemDescription(localizedDescription(cn[cat]) ?? (descZhTw
      ? simplifyGemDescription(descZhTw)
      : String(gem.descZh ?? '')), 'zh-CN');
    if (descZhTw) gem.descZhTw = descZhTw;
    else delete gem.descZhTw;
    if (descZh) gem.descZh = descZh;
    else delete gem.descZh;

    let attr: [number, number, number] | undefined;
    let tier: number | undefined;
    let gtype: string | undefined;
    let wreq: string | undefined;
    let iconFile: string | undefined;

    if (lua) {
      matchedLua++;
      const s = Number(lua.reqStr ?? 0);
      const d = Number(lua.reqDex ?? 0);
      const i = Number(lua.reqInt ?? 0);
      if (s > 0 || d > 0 || i > 0) attr = [s, d, i];
      if (game === 'poe2') {
        const t = Number(lua.Tier ?? 0);
        if (t > 0) tier = t;
        if (typeof lua.gemType === 'string' && lua.gemType.trim()) gtype = lua.gemType.trim();
        if (typeof lua.weaponRequirements === 'string' && lua.weaponRequirements.trim()) {
          wreq = lua.weaponRequirements.trim();
        }
        if (lua.grantedEffectId) iconFile = icons.get(lua.grantedEffectId);
      }
    } else {
      fallbackClassified++;
    }

    const cls = classifyGemClasses({
      id,
      game,
      en,
      cat,
      color,
      tags,
      attr,
      tier,
      gtype,
      wreq,
      iconFile,
    });

    // Enrichment is additive: retain previously curated/exported archetype fields.
    if (attr) gem.attr ??= attr;
    if (tier !== undefined && tier > 0) gem.tier ??= tier;
    if (gtype) gem.gtype ??= gtype;
    if (wreq) gem.wreq ??= wreq;
    // The eight pre-1.0 classes meant "all classes" for neutral supports.
    // Upgrade only that complete legacy set; preserve curated specializations.
    const previousClasses = Array.isArray(gem.cls) ? gem.cls : undefined;
    const legacyAllClasses = POE2_CLASS_IDS.filter(id => id !== 'Duelist' && id !== 'Shadow');
    if (game === 'poe2' && cat === 'support' && previousClasses?.length === 8 &&
      legacyAllClasses.every(id => previousClasses.includes(id))) {
      gem.cls = [...POE2_CLASS_IDS];
    } else {
      gem.cls ??= cls;
    }
  }

  fs.writeFileSync(gemsJsonPath, JSON.stringify(payload), 'utf8');
  return { total: payload.gems.length, matchedLua, fallbackClassified };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(__dirname, '../../..');
  const dataDir = path.join(repoRoot, 'apps/web/public/data');
  const cacheDir = path.join(repoRoot, '.cache');

  const r1 = enrichGemsFileFromUpstream({
    game: 'poe1',
    gemsJsonPath: path.join(dataDir, 'poe1-gems.json'),
    upstreamPobDir: process.env.WEBPOB_POE1_UPSTREAM_DIR ?? path.join(cacheDir, 'upstream-pob'),
    decodedCnDir: process.env.WEBPOB_POE1_DECODED_CN_DIR,
    decodedTwDir: process.env.WEBPOB_POE1_DECODED_TW_DIR,
  });
  console.log('PoE 1 gems enriched:', r1);

  const r2 = enrichGemsFileFromUpstream({
    game: 'poe2',
    gemsJsonPath: path.join(dataDir, 'poe2-gems.json'),
    upstreamPobDir: process.env.WEBPOB_POE2_UPSTREAM_DIR ?? path.join(cacheDir, 'upstream-pob2'),
    decodedCnDir: process.env.WEBPOB_POE2_DECODED_CN_DIR,
    decodedTwDir: process.env.WEBPOB_POE2_DECODED_TW_DIR,
  });
  console.log('PoE 2 gems enriched:', r2);
}
