/** Offline PoE 1 crafting export. Supply WEBPOB_POB1_DIR or WEBPOB_CACHE_DIR. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CompactBaseItemsPayload } from '../../../packages/data/src/baseItems.js';
import type { CompactItemModEntry, CompactItemModsPayload, ItemModPoolId } from '../../../packages/data/src/itemMods.js';
import type { CraftCurrencyOperation, CraftMetaPayload } from '../../../packages/data/src/craftMeta.js';
import { localizeStatLine, toTraditionalZh } from '../../../packages/i18n/src/index.js';
import { POE1_CURRENCY_DEFS, POE1_ELDRITCH_CURRENCY_DEFS } from '../../../packages/craft/src/poe1/constants.js';
import { readBases } from './exportCraftMods.js';
import { parseLuaTable } from './luaParser.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CACHE_DIR = process.env.WEBPOB_CACHE_DIR ?? (process.env.WEBPOB_ORACLE_ROOT
  ? path.join(process.env.WEBPOB_ORACLE_ROOT, '.cache') : path.join(ROOT_DIR, '.cache'));
const DATA = path.join(process.env.WEBPOB_POB1_DIR ?? path.join(CACHE_DIR, 'upstream-pob'), 'src/Data');
const OUTPUT = path.join(ROOT_DIR, 'apps/web/public/data');
type Lua = Record<string, any>;
async function read(file: string): Promise<Record<string, Lua>> {
  return parseLuaTable(await fs.readFile(path.join(DATA, file + '.lua'), 'utf8')) as Record<string, Lua>;
}

const clean = (line: string) => localizeStatLine(line, 'en', 'poe1').trim();
const range = /\([-+]?\d+(?:\.\d+)?-[-+]?\d+(?:\.\d+)?\)/g;
const numeric = /[+-]?(?:\([-+]?\d+(?:\.\d+)?-[-+]?\d+(?:\.\d+)?\)|\d+(?:\.\d+)?)/g;
const placeholder = /\{(\d+)(?::[^}]*)?\}/g;
const templates = new Map<string, { indices: number[]; cn?: string; tw?: string }>();

// Match only parallel selector branches. Keep the English values (including ranges)
// intact, so the same rolls can be interpolated in every language.
async function readCsd(file: string) {
  const bytes = await fs.readFile(file);
  const content = bytes.toString(bytes[1] === 0 || bytes[0] === 255 ? 'utf16le' : 'utf8').replace(/\r|\uFEFF/g, '');
  for (const block of content.split(/^description\s*\n/m).slice(1)) {
    const rows: Record<string, string[]> = {};
    let lang = 'English';
    for (const line of block.split('\n')) {
      const language = line.match(/^\s*lang "([^"]+)"/);
      if (language) lang = language[1]!;
      else {
        const entry = line.match(/^\s*([^"]+?)\s+"((?:\\.|[^"\\])*)"/);
        if (entry) (rows[lang] ??= []).push(entry[1]!.trim() + '\t' + clean(entry[2]!.replace(/\\"/g, '"')));
      }
    }
    for (const [i, row] of (rows.English ?? []).entries()) {
      const [selector, en] = row.split('\t');
      if (!en) continue;
      const translation = (language: string) => {
        const pair = rows[language]?.[i]?.split('\t');
        return pair?.[0] === selector ? pair?.[1] : undefined;
      };
      const cn = translation('Simplified Chinese'), tw = translation('Traditional Chinese');
      if (cn || tw) templates.set(en.replace(placeholder, '#'), {
        indices: [...en.matchAll(placeholder)].map(m => Number(m[1])), cn, tw,
      });
    }
  }
}

const locks: Record<string, string> = {
  'Prefix Modifiers cannot be changed': 'Prefixes Cannot Be Changed',
  'Suffix Modifiers cannot be changed': 'Suffixes Cannot Be Changed',
};
const metaZh: Record<string, string> = {
  'Prefixes Cannot Be Changed': '前缀无法被改变',
  'Suffixes Cannot Be Changed': '后缀无法被改变',
  'Cannot roll Attack Modifiers': '无法附加攻击词缀',
  'Cannot roll Caster Modifiers': '无法附加法术词缀',
  'Can have up to 3 Crafted Modifiers': '可以拥有至多 3 个工艺词缀',
};
// PoE 1 stat templates missing from the shared scalar normalizer.
const extraZh: Record<string, string> = {
  "Area is inhabited by an additional Invasion Boss": '区域内额外有一名入侵首领',
  "Socketed Gems have #% chance to Ignite": '此物品上的技能石有 #% 的几率点燃',
  "#% chance to deal Double Damage against Enemies for each type of Ailment you have inflicted on them": '你对敌人施加的每种异常状态都使你有 #% 的几率对其造成双倍伤害',
  "#% increased Attack and Cast Speed for each Enemy within # metres, up to a maximum of #%": '攻击和施法速度提高 #%（每个 # 米内的敌人），最多提高 #%',
  "#% increased Movement Speed for each Enemy within # metres, up to a maximum of #%": '移动速度提高 #%（每个 # 米内的敌人），最多提高 #%',
  "#% increased Global Defences if there are no Defence Modifiers on other Equipped Items": '若其他已装备物品上没有防御词缀，则全局防御提高 #%',
  "+# to Level of Socketed Gems while there is a single Gem Socketed in this Item": '此物品只插入一颗技能石时，该技能石等级 +#',
  "Projectiles can Chain from any number of additional targets in Close Range": '投射物可以从近距离内任意数量的额外目标上连锁弹射',
  "#% increased Duration of Ailments of types you haven't inflicted Recently": '近期内未施加过的异常状态的持续时间延长 #%',
  "Equipped Magic Flasks have #% increased effect on you if no Flasks are Adjacent to them": '已装备的魔法药剂若没有相邻药剂，则对你的效果提高 #%',
  "Trigger Level # Poacher's Mark when you Hit a Rare or Unique Enemy and have no Mark": '没有印记时，击中稀有或传奇敌人会触发 # 级的盗猎者印记',
  "Trigger Level # Warlords's Mark when you Hit a Rare or Unique Enemy and have no Mark": '没有印记时，击中稀有或传奇敌人会触发 # 级的督军印记',
  "Trigger Level # Warlord's Mark when you Hit a Rare or Unique Enemy and have no Mark": '没有印记时，击中稀有或传奇敌人会触发 # 级的督军印记',
  "Socketed Gems are Supported by Level # Iron Grip Support": '此物品上的技能石受到 # 级的钢铁之握辅助',
  "Socketed Gems are Supported by Level # Vicious Projectiles Support": '此物品上的技能石受到 # 级的邪恶投掷辅助',
  "+# to Level of all Strength Skill Gems": '所有力量技能石等级 +#',
  "+# to Level of all Intelligence Skill Gems": '所有智慧技能石等级 +#',
  "#% of Physical Attack Damage Leeched by Enemy as Life": '敌人将物理攻击伤害的 #% 偷取为生命',
  "#% of Physical Attack Damage Leeched by Enemy as Mana": '敌人将物理攻击伤害的 #% 偷取为魔力',
  "Lose #% of Life per second": '每秒失去 #% 的生命',
  "Hits against you gain #% of Physical Damage as Extra Fire Damage": '对你的击中获得等同于 #% 物理伤害的额外火焰伤害',
  "Adds # to # Cold Damage to Hits against you per Frenzy Charge": '每个狂怒球使对你的击中附加 # 至 # 点冰霜伤害',
  "#% chance to lose #% of Mana when you use a Skill": '使用技能时有 #% 的几率失去 #% 的魔力',
  "You and your Minions take #% increased Reflected Damage": '你和你的召唤生物受到的反射伤害提高 #%',
  "#% increased Effect of Socketed Magic Searching Eye Jewels": '插入的魔法锐利之眼珠宝效果提高 #%',
  "#% increased Effect of Socketed Magic Murderous Eye Jewels": '插入的魔法凶残之眼珠宝效果提高 #%',
  "#% increased Effect of Socketed Magic Hypnotic Eye Jewels": '插入的魔法催眠之眼珠宝效果提高 #%',
  "#% increased Effect of Socketed Magic Ghastly Eye Jewels": '插入的魔法苍白之眼珠宝效果提高 #%',
  "#% increased Effect of Socketed Rare Searching Eye Jewels": '插入的稀有锐利之眼珠宝效果提高 #%',
  "#% increased Effect of Socketed Rare Murderous Eye Jewels": '插入的稀有凶残之眼珠宝效果提高 #%',
  "#% increased Effect of Socketed Rare Hypnotic Eye Jewels": '插入的稀有催眠之眼珠宝效果提高 #%',
  "#% increased Effect of Socketed Rare Ghastly Eye Jewels": '插入的稀有苍白之眼珠宝效果提高 #%',
  "Attacks fire an additional Projectile": '攻击额外发射一个投射物',
  "Gain Phasing on Hit with this weapon": '用此武器击中时获得迷踪',
  "Always Hits Burning Enemies": '必定命中燃烧的敌人',
  "You and Allies near your Banner have +#% to Damage over Time Multiplier per": '你和战旗附近的友军获得 +#% 持续伤害加成，',
  "# Valour consumed for that Banner": '该效果按此战旗每消耗 # 点勇气计算',
  "Socketed Gems are Supported by Level # Combustion Support": '此物品上的技能石受到 # 级的燃烧辅助',
  "Melee Strikes Curse Enemies with Flammability on Hit, ignoring Curse Limit": '近战打击击中时对敌人施加易燃诅咒，无视诅咒上限',
  "#% more Melee Damage while Burning": '燃烧时近战伤害总增 #%',
  "Trigger level # Ghostly Artillery when you Attack with this Weapon": '使用此武器攻击时触发 # 级的幽灵炮击',
  "Gain # Rage on Hit with Attacks": '攻击击中时获得 # 点怒火',
  "While a Unique Enemy is in your Presence, Gain # Rage on Hit with Attacks": '传奇敌人在你周围时，攻击击中获得 # 点怒火',
  "While a Pinnacle Atlas Boss is in your Presence, Gain # Rage on Hit with Attacks": '异界巅峰首领在你周围时，攻击击中获得 # 点怒火',
  "#% chance to lose an Endurance Charge on Kill": '击败敌人时有 #% 的几率失去一个耐力球',
  "#% chance to lose a Power Charge on Kill": '击败敌人时有 #% 的几率失去一个暴击球',
  "#% chance to lose a Frenzy Charge on Kill": '击败敌人时有 #% 的几率失去一个狂怒球',
  "Adds # to # Fire Damage to Hits against you": '对你的击中附加 # 至 # 点火焰伤害',
  "Adds # to # Cold Damage to Hits against you": '对你的击中附加 # 至 # 点冰霜伤害',
  "Adds # to # Lightning Damage to Hits against you": '对你的击中附加 # 至 # 点闪电伤害',
  "#% of Damage Leeched by Enemy as Life while Focused": '专注时敌人将 #% 的伤害偷取为生命',
  "Channelling Skills Cost -# Mana": '持续吟唱技能的魔力消耗 -#',
  "Focus has #% reduced Cooldown Recovery Rate": '专注的冷却回复速度降低 #%',
  "Shock yourself for # Seconds when you Focus": '专注时使自身感电 # 秒',
  "#% chance to Avoid Blind": '有 #% 的几率避免致盲',
  "Your Linked targets deal #% increased Damage": '你的连接目标造成的伤害提高 #%',
  "Final Repeat of Spells has #% increased Area of Effect": '法术最后一次重复的效果区域扩大 #%',
  "#% increased Effect of Cruelty": '残酷效果提高 #%',
  "Regenerate #% of Life per Second if you've Detonated a Mine Recently": '若近期内你引爆过地雷，则每秒再生 #% 生命',
  "Convocation has #% increased Cooldown Recovery Rate": '号召的冷却回复速度提高 #%',
  "#% increased Armour from Equipped Boots and Gloves": '已装备鞋子和手套提供的护甲提高 #%',
  "The first # Mana Burn applied to you has no effect": '施加于你的前 # 层魔力燃烧没有效果',
  "Brand Recall has #% increased Cooldown Recovery Rate": '烙印召回的冷却回复速度提高 #%',
  "+#% to Off Hand Critical Strike Chance while Dual Wielding": '双持时副手暴击率 +#%',
  "#% chance to deal Double Damage with Attacks if Attack Time is longer than # second": '攻击有 #% 的几率造成双倍伤害（攻击时间超过 # 秒时）',
  "Minions convert #% of Physical Damage to Fire Damage": '召唤生物将 #% 的物理伤害转化为火焰伤害',
  "Minions convert #% of Physical Damage to Cold Damage": '召唤生物将 #% 的物理伤害转化为冰霜伤害',
  "Minions convert #% of Physical Damage to Lightning Damage": '召唤生物将 #% 的物理伤害转化为闪电伤害',
  "Attacks with Axes or Swords grant # Rage on Hit": '使用斧或剑攻击击中时获得 # 点怒火',
  "#% increased Unarmed Attack Speed with Melee Skills": '空手时近战技能的攻击速度提高 #%',
  "#% increased Damage with Claws against Enemies that are on Low Life": '使用爪对低血敌人造成的伤害提高 #%',
  "Critical Strikes with Bows have a #% chance to Poison the Enemy": '使用弓暴击时有 #% 的几率使敌人中毒',
  "Gain Added Spell Damage equal to #% of Damage of Equipped Dagger": '获得等同于已装备匕首伤害 #% 的附加法术伤害',
  "If two Daggers are Equipped, each contributes #% as much Added Damage": '若装备两把匕首，每把提供上述附加伤害的 #%',
  "Gain Added Spell Damage equal to #% of Damage of Equipped Wand": '获得等同于已装备法杖伤害 #% 的附加法术伤害',
  "If two Wands are Equipped, each contributes half as much Added Damage": '若装备两把法杖，每把提供一半附加伤害',
  "Area is inhabited by the Vaal": '区域内有瓦尔怪物',
  "Found Items have #% chance to drop Corrupted in Area": '区域内掉落的物品有 #% 的几率已腐化',
  "#% increased Melee Physical Damage with Unarmed Attacks": '空手攻击的近战物理伤害提高 #%',
  "#% increased Cast Speed with Chaos Skills": '混沌技能的施法速度提高 #%',
  "#% of Spell Damage Leeched as Mana": '法术伤害的 #% 偷取为魔力',
  "#% increased Critical Strike Chance with Maces or Sceptres": '使用锤或短杖时暴击率提高 #%',
  "#% increased Critical Strike Chance with Axes": '使用斧时暴击率提高 #%',
  "#% increased Critical Strike Chance with Swords": '使用剑时暴击率提高 #%',
  "#% increased Critical Strike Chance with Claws": '使用爪时暴击率提高 #%',
  "#% increased Critical Strike Chance with Daggers": '使用匕首时暴击率提高 #%',
  "#% increased Critical Strike Chance with Wands": '使用法杖时暴击率提高 #%',
  "#% increased Critical Strike Chance with Staves": '使用长杖时暴击率提高 #%',
  "#% increased Critical Strike Chance while holding a Shield": '持盾时暴击率提高 #%',
  "#% increased Critical Strike Chance with Mines": '地雷暴击率提高 #%',
  "#% increased Critical Strike Chance with Chaos Skills": '混沌技能暴击率提高 #%',
  "+#% to Melee Critical Strike Multiplier while holding a Shield": '持盾时近战暴击伤害加成 +#%',
  "+#% to Critical Strike Multiplier with Traps": '陷阱暴击伤害加成 +#%',
  "+#% to Critical Strike Multiplier with Mines": '地雷暴击伤害加成 +#%',
  "#% increased Chill and Freeze Duration on Enemies": '敌人受到的冰缓和冰冻持续时间延长 #%',
  "#% increased Accuracy Rating if you haven't Killed Recently": '若近期内没有击败敌人，则命中值提高 #%',
  "Recharges # Charge when you deal a Critical Strike": '造成暴击时补充 # 次使用机会',
  "Recharges # Charges when you take a Critical Strike": '受到暴击时补充 # 次使用机会',
  "#% reduced Bleeding Duration on you during Effect": '药剂生效期间，你受到的流血持续时间缩短 #%',
};
const token = /\(-?[\d.]+--?[\d.]+\)|\d+(?:\.\d+)?/g;
const translations = new Map<string, [string, string]>();
function localized(line: string): [string, string] {
  const cached = translations.get(line);
  if (cached) return cached;
  const values = line.match(numeric) ?? [];
  const template = templates.get(line.replace(numeric, '#'));
  const ranges = line.match(range) ?? [];
  const translate = (locale: 'zh-CN' | 'zh-TW') => {
    const csd = locale === 'zh-CN' ? template?.cn : template?.tw;
    const direct = csd?.replace(placeholder, (_, i) => values[template!.indices.indexOf(+i)] ?? '{}');
    const valid = (s: string) => /[\u3400-\u9fff]/.test(s) && !/[{}]/.test(s)
      && (s.match(range) ?? []).join() === ranges.join();
    if (direct && valid(direct)) return direct;
    if (metaZh[line]) return locale === 'zh-CN' ? metaZh[line]! : toTraditionalZh(metaZh[line]!);
    const result = clean(localizeStatLine(line, locale, 'poe1'));
    if (valid(result)) return result;
    // Some stat rules only match scalar values. Substitute distinct placeholders.
    if (ranges.length) {
      let n = 0;
      const scalar = line.replace(range, () => String(81001 + n++));
      const restored = clean(localizeStatLine(scalar, locale, 'poe1')).replace(/81\d{3}/g, v => ranges[+v - 81001] ?? v);
      if (valid(restored)) return restored;
    }
    const fallback = extraZh[line.replace(token, '#')];
    if (!fallback) return line;
    const tokens = line.match(token) ?? [];
    let index = 0;
    const text = fallback.replace(/#/g, () => tokens[index++]!);
    return locale === 'zh-CN' ? text : toTraditionalZh(text);
  };
  const zh = translate('zh-CN'), tw = translate('zh-TW');
  const result: [string, string] = [zh, tw === line ? toTraditionalZh(zh) : tw];
  translations.set(line, result);
  return result;
}

const essenceNames: Record<string, string> = {
  Hatred: '憎恨', Woe: '哀痛', Greed: '贪婪', Contempt: '轻视', Sorrow: '悲痛',
  Anger: '愤怒', Torment: '煎熬', Fear: '恐惧', Suffering: '苦难', Rage: '暴怒',
  Wrath: '雷霆', Doubt: '疑惑', Anguish: '苦痛', Loathing: '厌恶', Spite: '怨恨',
  Zeal: '热情', Misery: '凄惨', Dread: '恐怖', Scorn: '蔑视', Envy: '忌妒',
  Hysteria: '浮夸', Insanity: '错乱', Horror: '极恐', Delirium: '谵妄', Trickery: '欺诈',
};
const grades = ['', '低语', '呢喃', '啜泣', '哀嚎', '尖啸', '刺耳', '破空', ''];
const pools: Record<string, ItemModPoolId> = {
  ModExplicit: 'item', ModMaster: 'crafted', ModEldritch: 'eldritch_exarch',
  ModVeiled: 'veiled', ModDelve: 'delve', ModJewel: 'jewel', ModJewelAbyss: 'abyss_jewel',
  ModJewelCluster: 'cluster_jewel', ModFlask: 'flask', ModTincture: 'tincture', ModCorrupted: 'corrupted',
};
function weights(keys: string[], values: number[]): [string, number][] {
  return Array.from(keys, (key, i) => {
    if (!Number.isInteger(values[i])) throw new Error('Missing weight for ' + key);
    return [key, values[i]!];
  });
}
const influence = /_(shaper|elder|crusader|adjudicator|basilisk|eyrie)$/;
function convert(id: string, mod: Lua, pool: ItemModPoolId): CompactItemModEntry {
  // Master recipes have a deterministic item class whitelist, no spawn weights.
  const wk: [string, number][] = pool === 'crafted'
    ? Object.keys(mod.types).filter(k => mod.types[k]).map(k => [k, 1])
    : weights(mod.weightKey, mod.weightVal);
  const positive = wk.filter(([, weight]) => weight > 0);
  if (pool === 'item' && wk.some(([tag]) => influence.test(tag)) && positive.every(([tag]) => influence.test(tag))) pool = 'influence';
  if (mod.type === 'Eater') pool = 'eldritch_eater';
  const s = Object.keys(mod).filter(k => /^\d+$/.test(k)).map(k => clean(locks[mod[k]] ?? mod[k]));
  const translated = s.map(localized);
  return {
    id, p: pool, t: mod.type === 'Prefix' ? 'P' : mod.type === 'Suffix' ? 'S' : 'C',
    ...(mod.affix ? { a: mod.affix } : {}), lv: mod.level ?? 1, g: mod.group || id, s,
    sz: translated.map(v => v[0]), stw: translated.map(v => v[1]),
    w: Object.fromEntries(positive), wk,
    ...(mod.weightMultiplierKey ? { wm: weights(mod.weightMultiplierKey, mod.weightMultiplierVal) } : {}),
    ...(mod.tags?.length ? { at: mod.tags } : {}),
    ...(mod.modTags?.length ? { tags: mod.modTags } : {}),
  };
}

async function main() {
  const index = process.argv.indexOf('--csd-path');
  const csd = index >= 0 ? process.argv[index + 1] : process.env.WEBPOB_POE1_CSD;
  if (csd) {
    try {
      if ((await fs.stat(csd)).isDirectory()) {
        for (const file of (await fs.readdir(csd)).sort()) if (file.endsWith('.csd')) await readCsd(path.join(csd, file));
      } else await readCsd(csd);
    } catch {
      console.warn('Optional CSD unavailable. Using built-in localization.');
    }
  }

  const byId = new Map<string, CompactItemModEntry>();
  const counts: Record<string, number> = {};
  for (const [file, pool] of Object.entries(pools)) {
    for (const [key, lua] of Object.entries(await read(file))) {
      const id = file === 'ModMaster' ? 'Master' + (+key + 1) : key;
      const mod = convert(id, lua, pool);
      const previous = byId.get(id);
      if (previous) {
        const { pools: memberships = [previous.p], ...rest } = previous;
        if (JSON.stringify({ ...mod, p: previous.p }) !== JSON.stringify(rest)) throw new Error('Conflicting mod ' + id);
        previous.pools = [...memberships, mod.p];
      } else byId.set(id, mod);
      counts[mod.p] = (counts[mod.p] ?? 0) + 1;
    }
  }
  const source = 'Path of Building (PoE 1) src/Data, item data © Grinding Gear Games';
  const header = { game: 'poe1', schemaVersion: 1, source, generatedAt: new Date().toISOString() } as const;
  const payload: CompactItemModsPayload = {
    ...header, counts, mods: [...byId.values()],
    essences: Object.entries(await read('Essence')).map(([id, e]) => {
      const type = e.name.split(' of ').pop();
      if (!essenceNames[type]) throw new Error('Unknown essence ' + type);
      const zh = grades[e.tier]! + essenceNames[type] + '精华';
      for (const mod of Object.values(e.mods) as string[]) if (!byId.has(mod)) throw new Error('Missing essence mod ' + mod);
      // The shared tier enum is specific to PoE 2. Preserve all eight grades in lv.
      return { id, en: e.name, zh, zhTw: toTraditionalZh(zh), type, lv: e.tier, mods: e.mods };
    }),
  };
  counts.total = payload.mods.length;
  counts.essences = payload.essences.length;
  // Shared operation categories are coarser than PoE 1 action IDs.
  const operations: Record<string, CraftCurrencyOperation> = {
    alteration: 'chaos', scour: 'annul', blessed: 'divine', veiled_orb: 'chaos',
    eldritch_chaos: 'chaos', eldritch_annul: 'annul', eldritch_exalt: 'exalt', orb_of_conflict: 'divine',
  };
  const meta: CraftMetaPayload = {
    ...header, patchTarget: '3.30', defaultNormalWeight: 1000, modWeights: {}, familyWeights: {},
    currencies: [...POE1_CURRENCY_DEFS, ...POE1_ELDRITCH_CURRENCY_DEFS].map(cur => ({
      ...cur, tier: 'normal', minLevel: 1, operation: operations[cur.id] ?? cur.id as CraftCurrencyOperation,
    })),
    omens: [], bones: [], catalysts: [], fluxes: [],
  };
  const bases: CompactBaseItemsPayload = JSON.parse(await fs.readFile(path.join(OUTPUT, 'poe1-bases.json'), 'utf8'));
  const upstream = await readBases(DATA, 'poe1');
  let enriched = 0;
  for (const [name, entry] of Object.entries(bases.bases)) {
    const base = upstream.get(name) ?? upstream.get(name.replace(/ \([^()]+\)$/, ''));
    if (!base) { console.warn('Missing upstream base', name); continue; }
    const req = base.req ?? {};
    if (base.subType) entry.st = base.subType;
    entry.rq = [req.level ?? 0, req.str ?? 0, req.dex ?? 0, req.int ?? 0];
    entry.sk = base.socketLimit ?? 0;
    const tags = new Set([...entry.g ?? [], ...Object.keys(base.tags ?? {})]);
    if (base.influenceTags?.shaper) tags.add('inf_' + base.influenceTags.shaper.replace(influence, ''));
    entry.tg = [...tags].sort();
    enriched++;
  }
  for (const [file, data] of Object.entries({ 'item-mods': payload, 'craft-meta': meta, bases })) {
    const json = JSON.stringify(data);
    await fs.writeFile(path.join(OUTPUT, 'poe1-' + file + '.json'), json);
    console.log(file, Buffer.byteLength(json));
  }
  console.log({ mods: byId.size, counts, essences: payload.essences.length, enriched });
}
await main();
