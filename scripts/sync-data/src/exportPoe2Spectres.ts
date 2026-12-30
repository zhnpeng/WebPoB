import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KeywordFlag, ModFlag, type DamageType } from '../../../packages/core/src/index.js';
import {
  POE2_SPECTRE_COMPANION_CATALOG,
  type Poe2SpectreCombatMod,
  type Poe2SpectreMonsterData,
  type Poe2SpectreSkillData,
  type Poe2SpectreSkillElement,
  type Poe2SpectreSkillLevelTier,
  type Poe2SpectreSpellDamageRoll,
  type Poe2SpectresPayload,
} from '../../../packages/data/src/index.js';
import { toSimplifiedZh } from '../../../packages/i18n/src/traditional.js';
import { resolveLuaCacheDir } from './exportGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../../..');
const DATA_DIR = path.join(ROOT_DIR, 'apps/web/public/data');
const SPECTRES_JSON_PATH = path.join(DATA_DIR, 'poe2-spectres.json');

// ---------------------------------------------------------------------------
// 1. Pure-TypeScript Lua parser for PoB2 Spectres.lua & Skills/{spectre,minion}.lua
// ---------------------------------------------------------------------------

interface LuaCallNode {
  readonly _call: string;
  readonly args: readonly unknown[];
}

function isLuaCallNode(v: unknown): v is LuaCallNode {
  return typeof v === 'object' && v !== null && '_call' in v && Array.isArray((v as LuaCallNode).args);
}

const MOD_FLAG_BY_NAME: Readonly<Record<string, number>> = {
  Attack: ModFlag.Attack,
  Spell: ModFlag.Spell,
  Hit: ModFlag.Hit,
  Dot: ModFlag.Dot,
  Cast: ModFlag.Cast,
  Melee: ModFlag.Melee,
  Area: ModFlag.Area,
  Projectile: ModFlag.Projectile,
  Ailment: ModFlag.Ailment,
  Weapon1H: ModFlag.Weapon1H,
  Weapon2H: ModFlag.Weapon2H,
  WeaponRanged: ModFlag.WeaponRanged,
  Bow: ModFlag.Bow,
  Wand: ModFlag.Wand,
  Sword: ModFlag.Sword,
  Axe: ModFlag.Axe,
  Mace: ModFlag.Mace,
  Staff: ModFlag.Staff,
  Dagger: ModFlag.Dagger,
  Claw: ModFlag.Claw,
  Crossbow: ModFlag.Crossbow,
  Quarterstaff: ModFlag.Quarterstaff,
  Talisman: ModFlag.Talisman,
  WeaponMelee: ModFlag.WeaponMelee,
  Spear: ModFlag.Spear,
  Flail: ModFlag.Flail,
  TrapTool: ModFlag.TrapTool,
};

const KEYWORD_FLAG_BY_NAME: Readonly<Record<string, number>> = {
  Aura: KeywordFlag.Aura,
  Curse: KeywordFlag.Curse,
  Warcry: KeywordFlag.Warcry,
  Movement: KeywordFlag.Movement,
  Fire: KeywordFlag.Fire,
  Cold: KeywordFlag.Cold,
  Lightning: KeywordFlag.Lightning,
  Chaos: KeywordFlag.Chaos,
  Physical: KeywordFlag.Physical,
  Minion: KeywordFlag.Minion,
  Totem: KeywordFlag.Totem,
  Trap: KeywordFlag.Trap,
  Mine: KeywordFlag.Mine,
  Attack: KeywordFlag.Attack,
  Spell: KeywordFlag.Spell,
  Hit: KeywordFlag.Hit,
  Ailment: KeywordFlag.Ailment,
  Ignite: KeywordFlag.Ignite,
  Bleed: KeywordFlag.Bleed,
  Poison: KeywordFlag.Poison,
  Spirit: KeywordFlag.Spirit,
  PhysicalDot: KeywordFlag.PhysicalDot,
  FireDot: KeywordFlag.FireDot,
  ColdDot: KeywordFlag.ColdDot,
  LightningDot: KeywordFlag.LightningDot,
  ChaosDot: KeywordFlag.ChaosDot,
  Arrow: KeywordFlag.Arrow,
};

export interface LuaAssignmentEntry {
  readonly key: string;
  readonly value: Record<string, unknown>;
}

/**
 * Pure-TypeScript parser for PoB2 assignment-style Lua data files:
 *   minions["Metadata/Monsters/..."] = { ... }
 *   skills["SkillId"] = { ... }
 *
 * Returns entries in exact file order so duplicate assignments can be inspected
 * or merged deterministically.
 */
export function parsePobAssignmentLua(
  source: string,
  targetVar: string,
): LuaAssignmentEntry[] {
  let pos = 0;
  const len = source.length;

  const isIdentStart = (c: number) =>
    (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
  const isIdentChar = (c: number) =>
    isIdentStart(c) || (c >= 48 && c <= 57);

  const skipWhitespaceAndComments = () => {
    while (pos < len) {
      const ch = source.charCodeAt(pos);
      if (ch === 32 || ch === 9 || ch === 13 || ch === 10) {
        pos++;
        continue;
      }
      if (ch === 45 && source.charCodeAt(pos + 1) === 45) {
        pos += 2;
        if (source.charCodeAt(pos) === 91) {
          let eqs = 0;
          let p = pos + 1;
          while (source.charCodeAt(p) === 61) {
            eqs++;
            p++;
          }
          if (source.charCodeAt(p) === 91) {
            pos = p + 1;
            const closer = `]${'='.repeat(eqs)}]`;
            const end = source.indexOf(closer, pos);
            pos = end === -1 ? len : end + closer.length;
            continue;
          }
        }
        while (pos < len && source.charCodeAt(pos) !== 10) pos++;
        continue;
      }
      break;
    }
  };

  const parseString = (): string => {
    const quote = source.charCodeAt(pos);
    if (quote === 91) {
      let eqs = 0;
      let p = pos + 1;
      while (source.charCodeAt(p) === 61) {
        eqs++;
        p++;
      }
      if (source.charCodeAt(p) === 91) {
        pos = p + 1;
        if (source.charCodeAt(pos) === 10) pos++;
        else if (source.charCodeAt(pos) === 13 && source.charCodeAt(pos + 1) === 10) pos += 2;
        const closer = `]${'='.repeat(eqs)}]`;
        const end = source.indexOf(closer, pos);
        const val = end === -1 ? source.slice(pos) : source.slice(pos, end);
        pos = end === -1 ? len : end + closer.length;
        return val;
      }
    }

    pos++; // opening quote
    let out = '';
    while (pos < len) {
      const ch = source.charCodeAt(pos);
      if (ch === quote) {
        pos++;
        return out;
      }
      if (ch === 92) {
        pos++;
        const esc = source.charCodeAt(pos);
        pos++;
        if (esc === 110) out += '\n';
        else if (esc === 114) out += '\r';
        else if (esc === 116) out += '\t';
        else if (esc === 10) out += '\n';
        else if (esc === 13) {
          if (source.charCodeAt(pos) === 10) pos++;
          out += '\n';
        } else {
          out += String.fromCharCode(esc);
        }
      } else {
        out += String.fromCharCode(ch);
        pos++;
      }
    }
    return out;
  };

  const parseNumber = (): number => {
    const start = pos;
    if (source.charCodeAt(pos) === 45) pos++;
    if (
      source.charCodeAt(pos) === 48 &&
      (source.charCodeAt(pos + 1) === 120 || source.charCodeAt(pos + 1) === 88)
    ) {
      pos += 2;
      while (pos < len) {
        const c = source.charCodeAt(pos);
        if (
          (c >= 48 && c <= 57) ||
          (c >= 97 && c <= 102) ||
          (c >= 65 && c <= 70)
        ) {
          pos++;
        } else {
          break;
        }
      }
      return Number(source.slice(start, pos));
    }
    while (pos < len) {
      const c = source.charCodeAt(pos);
      if ((c >= 48 && c <= 57) || c === 46) {
        pos++;
      } else if (c === 101 || c === 69) {
        pos++;
        if (source.charCodeAt(pos) === 43 || source.charCodeAt(pos) === 45) pos++;
      } else {
        break;
      }
    }
    return Number(source.slice(start, pos));
  };

  const parseIdent = (): string => {
    const start = pos;
    while (pos < len && isIdentChar(source.charCodeAt(pos))) pos++;
    return source.slice(start, pos);
  };

  const skipLuaFunctionBody = () => {
    // Expects we just read `function` keyword
    skipWhitespaceAndComments();
    if (source.charCodeAt(pos) === 40) {
      pos++;
      while (pos < len && source.charCodeAt(pos) !== 41) pos++;
      if (source.charCodeAt(pos) === 41) pos++;
    }
    let depth = 1;
    while (pos < len && depth > 0) {
      skipWhitespaceAndComments();
      if (pos >= len) break;
      const ch = source.charCodeAt(pos);
      if (ch === 34 || ch === 39) {
        parseString();
        continue;
      }
      if (isIdentStart(ch)) {
        const kw = parseIdent();
        if (kw === 'function' || kw === 'if' || kw === 'do' || kw === 'repeat') {
          depth++;
        } else if (kw === 'end' || kw === 'until') {
          depth--;
        }
        continue;
      }
      pos++;
    }
  };

  const parseValue = (): unknown => {
    skipWhitespaceAndComments();
    if (pos >= len) return null;
    const ch = source.charCodeAt(pos);

    if (ch === 123) return parseTable();
    if (ch === 34 || ch === 39) return parseString();
    if (ch === 91 && (source.charCodeAt(pos + 1) === 91 || source.charCodeAt(pos + 1) === 61)) {
      return parseString();
    }
    if (
      (ch >= 48 && ch <= 57) ||
      (ch === 45 &&
        source.charCodeAt(pos + 1) >= 48 &&
        source.charCodeAt(pos + 1) <= 57)
    ) {
      return parseNumber();
    }
    if (ch === 40) {
      pos++;
      const inner = parseValue();
      skipWhitespaceAndComments();
      if (source.charCodeAt(pos) === 41) pos++;
      return inner;
    }

    if (isIdentStart(ch)) {
      let ident = parseIdent();
      if (ident === 'true') return true;
      if (ident === 'false') return false;
      if (ident === 'nil') return null;
      if (ident === 'function') {
        skipLuaFunctionBody();
        return null;
      }

      // Dotted access: SkillType.Foo, ModFlag.Attack, bit.bor
      while (pos < len && source.charCodeAt(pos) === 46) {
        pos++;
        const member = parseIdent();
        ident = `${ident}.${member}`;
      }

      skipWhitespaceAndComments();
      // Function call: mod(...), flag(...), skill(...), bit.bor(...)
      if (source.charCodeAt(pos) === 40) {
        pos++; // skip '('
        const args: unknown[] = [];
        while (pos < len) {
          skipWhitespaceAndComments();
          if (source.charCodeAt(pos) === 41) {
            pos++;
            break;
          }
          args.push(parseValue());
          skipWhitespaceAndComments();
          if (source.charCodeAt(pos) === 44) pos++;
        }
        if (ident === 'bit.bor') {
          let acc = 0;
          for (const a of args) {
            if (typeof a === 'number' && Number.isFinite(a)) acc |= a;
          }
          return acc;
        }
        return { _call: ident, args } satisfies LuaCallNode;
      }

      if (ident.startsWith('SkillType.')) {
        return ident.slice('SkillType.'.length);
      }
      if (ident.startsWith('ModFlag.')) {
        return MOD_FLAG_BY_NAME[ident.slice('ModFlag.'.length)] ?? 0;
      }
      if (ident.startsWith('KeywordFlag.')) {
        return KEYWORD_FLAG_BY_NAME[ident.slice('KeywordFlag.'.length)] ?? 0;
      }
      if (ident === 'math.huge') return Infinity;
      return ident;
    }

    // Fallback: advance 1 char to avoid infinite loop
    pos++;
    return null;
  };

  const parseTable = (): unknown => {
    pos++; // skip '{'
    skipWhitespaceAndComments();
    if (source.charCodeAt(pos) === 125) {
      pos++;
      return {};
    }

    const arrayItems: unknown[] = [];
    const obj: Record<string, unknown> = {};
    let hasNamedKeys = false;
    let hasArrayItems = false;

    while (pos < len) {
      skipWhitespaceAndComments();
      if (pos >= len) break;
      if (source.charCodeAt(pos) === 125) {
        pos++;
        break;
      }

      if (
        source.charCodeAt(pos) === 91 &&
        source.charCodeAt(pos + 1) !== 91 &&
        source.charCodeAt(pos + 1) !== 61
      ) {
        // [key] = value
        pos++; // skip '['
        const key = parseValue();
        skipWhitespaceAndComments();
        if (source.charCodeAt(pos) === 93) pos++; // skip ']'
        skipWhitespaceAndComments();
        if (source.charCodeAt(pos) === 61) pos++; // skip '='
        const val = parseValue();
        obj[String(key)] = val;
        hasNamedKeys = true;
      } else {
        const savedPos = pos;
        const firstCh = source.charCodeAt(pos);
        let isKeyValue = false;
        let keyName = '';
        if (isIdentStart(firstCh)) {
          keyName = parseIdent();
          skipWhitespaceAndComments();
          if (
            source.charCodeAt(pos) === 61 &&
            source.charCodeAt(pos + 1) !== 61
          ) {
            isKeyValue = true;
            pos++; // skip '='
          } else {
            pos = savedPos;
          }
        }
        if (isKeyValue) {
          obj[keyName] = parseValue();
          hasNamedKeys = true;
        } else {
          arrayItems.push(parseValue());
          hasArrayItems = true;
        }
      }

      skipWhitespaceAndComments();
      const sep = source.charCodeAt(pos);
      if (sep === 44 || sep === 59) pos++;
    }

    if (hasArrayItems && !hasNamedKeys) return arrayItems;
    if (hasArrayItems && hasNamedKeys) {
      arrayItems.forEach((v, idx) => {
        obj[String(idx + 1)] = v;
      });
    }
    return obj;
  };

  // Scan top-level `<targetVar>["..."] = { ... }` assignments
  const entries: LuaAssignmentEntry[] = [];
  const prefix = `${targetVar}[`;
  while (pos < len) {
    const idx = source.indexOf(prefix, pos);
    if (idx === -1) break;
    // Ensure match is at start of line or after whitespace (not inside another identifier or comment)
    const lineStart = source.lastIndexOf('\n', idx) + 1;
    const beforeOnLine = source.slice(lineStart, idx);
    if (beforeOnLine.trim().length > 0) {
      pos = idx + prefix.length;
      continue;
    }
    pos = idx + targetVar.length;
    if (source.charCodeAt(pos) !== 91) continue;
    pos++; // skip '['
    skipWhitespaceAndComments();
    const key = parseValue();
    skipWhitespaceAndComments();
    if (source.charCodeAt(pos) !== 93) continue;
    pos++; // skip ']'
    skipWhitespaceAndComments();
    if (source.charCodeAt(pos) !== 61) continue;
    pos++; // skip '='
    skipWhitespaceAndComments();
    if (source.charCodeAt(pos) !== 123) continue;
    const value = parseTable();
    if (typeof key === 'string' && value && typeof value === 'object' && !Array.isArray(value)) {
      entries.push({ key, value: value as Record<string, unknown> });
    }
  }
  return entries;
}

// ---------------------------------------------------------------------------
// 2. Traditional -> Simplified Chinese normalization & PoE 2 localization maps
// ---------------------------------------------------------------------------

/** Supplemental Traditional -> Simplified character pairs not yet in `@webpob/i18n` `traditional.ts`. */
const EXTRA_T2S_CHAR_PAIRS = (
  '仆僕 丛叢 剥剝 啮囓 坞塢 坟墳 妪嫗 岖嶇 屿嶼 忏懺 担擔 殇殤 僵殭 污汙 凄淒 泞濘 ' +
  '皑皚 卢盧 祸禍 秃禿 秽穢 绽綻 绯緋 坛罈 肃肅 肤膚 刍芻 芜蕪 蝎蠍 谧謐 艳豔 赎贖 ' +
  '蹒蹣 舆輿 辽遼 丑醜 锈銹 熔鎔 锈鏽 闸閘 阔闊 队隊 隶隸 雏雛 颅顱 饿餓 驼駝 肮骯 ' +
  '脏髒 郁鬱 鲨鯊 鳗鰻 癣癬 叠疊 迹跡 蕴蘊 炼煉 炮砲 锤錘 斩斬 链鏈 镰鐮 锋鋒 针針 ' +
  '雾霧 飙颮 蝇蠅 蚁蟻 兽獸 恶惡 灵靈 灾災 炉爐 炽熾 烂爛 烧燒 独獨 猎獵 猪豬 献獻 ' +
  '环環 盐鹽 监監 盗盜 盘盤 矿礦 砖磚 砾礫 礼禮 禅禪 离離 种種 积積 稳穩 穷窮 窝窩 ' +
  '笼籠 简簡 篮籃 紧緊 红紅 级級 纯純 纱紗 纳納 纷紛 纸紙 纹紋 线線 练練 组組 细細 ' +
  '织織 终終 经經 绑綁 结結 绕繞 绘繪 给給 绚絢 络絡 绝絕 绞絞 统統 继繼 绩績 绪緒 ' +
  '续續 绳繩 维維 绵綿 综綜 绿綠 缓緩 编編 缘緣 缠纏 缝縫 缩縮 网網 罗羅 罚罰 罢罷 ' +
  '耸聳 职職 联聯 聪聰 肠腸 肿腫 胀脹 胁脅 胆膽 胜勝 脉脈 脑腦 脓膿 脚腳 脱脫 脸臉 ' +
  '腊臘 腾騰 舰艦 舱艙 艺藝 节節 苍蒼 苏蘇 范範 茎莖 荣榮 药藥 莲蓮 获獲 莹瑩 萝蘿 ' +
  '营營 萨薩 葱蔥 蓝藍 虑慮 虚虛 虫蟲 虽雖 虾蝦 蚀蝕 蛮蠻 衔銜 袭襲 装裝 补補 见見 ' +
  '观觀 规規 视視 览覽 觉覺 触觸 誉譽 计計 认認 讨討 让讓 训訓 议議 讯訊 记記 讲講 ' +
  '许許 论論 讼訟 讽諷 设設 访訪 诀訣 证證 评評 诅詛 识識 诈詐 诉訴 词詞 译譯 试試 ' +
  '诗詩 诚誠 话話 诞誕 诡詭 询詢 详詳 语語 误誤 说說 请請 诸諸 诺諾 读讀 谁誰 调調 ' +
  '谈談 谊誼 谋謀 谎謊 谐諧 谓謂 谜謎 谦謙 谢謝 谣謠 谨謹 谱譜 贝貝 贞貞 负負 贡貢 ' +
  '财財 责責 贤賢 败敗 账賬 货貨 质質 贪貪 贫貧 贬貶 购購 贯貫 贱賤 贴貼 贵貴 贷貸 ' +
  '贸貿 费費 贺賀 贼賊 资資 赏賞 赐賜 赔賠 赖賴 赚賺 赛賽 赞贊 赠贈 赢贏 趋趨 跃躍 ' +
  '踪蹤 车車 轨軌 轩軒 转轉 轮輪 软軟 轰轟 轻輕 载載 较較 辅輔 辆輛 辈輩 辉輝 辑輯 ' +
  '输輸 辞辭 辟闢 辩辯 辫辮 边邊 达達 迁遷 过過 迈邁 运運 还還 这這 进進 远遠 违違 ' +
  '连連 迟遲 适適 选選 逊遜 递遞 逻邏 遗遺 遥遙 邻鄰 释釋 里裏 鉴鑒 钉釘 钓釣 钝鈍 ' +
  '钢鋼 钥鑰 钦欽 钩鉤 钮鈕 钱錢 钳鉗 钻鑽 铁鐵 铃鈴 铅鉛 铜銅 铭銘 银銀 铸鑄 铺鋪 ' +
  '销銷 锁鎖 锅鍋 错錯 锡錫 锦錦 键鍵 锻鍛 镀鍍 镇鎮 镜鏡 长長 门門 闪閃 闭閉 问問 ' +
  '闯闖 闲閒 间間 闷悶 闹鬧 闻聞 阀閥 阁閣 阅閱 阳陽 阴陰 阵陣 阶階 际際 陆陸 陈陳 ' +
  '险險 隐隱 随隨 韦韋 韧韌 韵韻 页頁 顶頂 项項 顺順 须須 顽頑 顾顧 顿頓 预預 领領 ' +
  '颇頗 颈頸 频頻 颗顆 题題 额額 颜顏 颠顛 颤顫 风風 飘飄 飞飛 饥饑 饭飯 饮飲 饰飾 ' +
  '饱飽 饼餅 馆館 马馬 驱驅 驳駁 驶駛 驻駐 驾駕 骂罵 验驗 骑騎 骗騙 骚騷 骤驟 鱼魚 ' +
  '鲁魯 鲜鮮 鸟鳥 鸡雞 鸣鳴 鸦鴉 鸭鴨 鸿鴻 鹅鵝 鹰鷹 麦麥 齐齊 齿齒 龄齡 龙龍 龟龜'
).split(/\s+/);

const EXTRA_T2S_MAP = new Map<string, string>();
for (const pair of EXTRA_T2S_CHAR_PAIRS) {
  if (pair.length === 2 && !EXTRA_T2S_MAP.has(pair[1]!)) {
    EXTRA_T2S_MAP.set(pair[1]!, pair[0]!);
  }
}

export function toCleanSimplifiedZh(input: string): string {
  if (!input) return input;
  const base = toSimplifiedZh(input);
  let out = '';
  for (const ch of base) {
    if (ch === '．') {
      out += '·';
    } else {
      out += EXTRA_T2S_MAP.get(ch) ?? ch;
    }
  }
  return out;
}

const FALLBACK_WORLD_AREAS: Readonly<Record<string, { zh: string; zhTw: string }>> = {
  'found in maps': { zh: '异界地图', zhTw: '異界地圖' },
  'divine heights': { zh: '神圣高地', zhTw: '神聖高地' },
  marooned: { zh: '搁浅孤岛', zhTw: '擱淺孤島' },
  trail: { zh: '古道小径', zhTw: '古道小徑' },
  'urban park': { zh: '城中公园', zhTw: '城中公園' },
  academy: { zh: '学院', zhTw: '學院' },
  cloister: { zh: '修道院', zhTw: '修道院' },
  mezzanine: { zh: '楼中楼', zhTw: '樓中樓' },
};

export function translateLocationSuffix(suffix: string): { zh: string; zhTw: string } {
  const actMatch = suffix.match(/^Act\s+(\d+)$/i);
  if (actMatch) {
    return { zh: `（第${actMatch[1]}章）`, zhTw: `（第${actMatch[1]}章）` };
  }
  const floorMatch = suffix.match(/^Floor\s+(\d+)$/i);
  if (floorMatch) {
    return { zh: `（第${floorMatch[1]}层）`, zhTw: `（第${floorMatch[1]}層）` };
  }
  if (/^Map$/i.test(suffix)) {
    return { zh: '（地图）', zhTw: '（地圖）' };
  }
  if (/^Interlude$/i.test(suffix)) {
    return { zh: '（间章）', zhTw: '（間章）' };
  }
  if (/^Endgame$/i.test(suffix)) {
    return { zh: '（终局）', zhTw: '（終局）' };
  }
  return { zh: `（${suffix}）`, zhTw: `（${suffix}）` };
}

/** Explicit EN/ZH/ZHTW names for PoB2 skills that have empty `name` in `spectre.lua`. */
const EMPTY_SKILL_NAME_OVERRIDES: Readonly<Record<string, { en: string; zh: string; zhTw: string }>> = {
  EDSPyramidHandLightningLance: { en: 'Lightning Lance', zh: '闪电长枪', zhTw: '閃電長槍' },
  GASaltGolemMelee: { en: 'Salt Golem Strike', zh: '盐魔重击', zhTw: '鹽魔重擊' },
  SkelemancerSkelenado: { en: 'Bone Tornado', zh: '骸骨旋风', zhTw: '骸骨旋風' },
};

/** Curated CN/TW translations for PoB2 monster-only skill names absent from player ActiveSkills. */
const MONSTER_SKILL_NAME_DICT: Readonly<Record<string, { zh: string; zhTw: string }>> = {
  'basic arrow': { zh: '普通箭矢', zhTw: '普通箭矢' },
  'bouncing lightning': { zh: '弹跳闪电', zhTw: '彈跳閃電' },
  'rain of arrows explosion': { zh: '箭雨爆炸', zhTw: '箭雨爆炸' },
  'acid spit': { zh: '酸液喷吐', zhTw: '酸液噴吐' },
  artillery: { zh: '炮击', zhTw: '砲擊' },
  'artillery impact': { zh: '炮击冲击', zhTw: '砲擊衝擊' },
  banner: { zh: '战旗', zhTw: '戰旗' },
  'basic attack': { zh: '普通攻击', zhTw: '普通攻擊' },
  'basic attack (cold)': { zh: '普通攻击（冰霜）', zhTw: '普通攻擊（冰冷）' },
  'basic attack (fire)': { zh: '普通攻击（火焰）', zhTw: '普通攻擊（火焰）' },
  'basic attack (lightning)': { zh: '普通攻击（闪电）', zhTw: '普通攻擊（閃電）' },
  'basic attack (chaos)': { zh: '普通攻击（混沌）', zhTw: '普通攻擊（混沌）' },
  'default attack': { zh: '普通攻击', zhTw: '普通攻擊' },
  'default attack (cold)': { zh: '普通攻击（冰霜）', zhTw: '普通攻擊（冰冷）' },
  'default attack (fire)': { zh: '普通攻击（火焰）', zhTw: '普通攻擊（火焰）' },
  'default attack (lightning)': { zh: '普通攻击（闪电）', zhTw: '普通攻擊（閃電）' },
  'basic spell': { zh: '基础法术', zhTw: '基礎法術' },
  'basic spell (chaos)': { zh: '基础法术（混沌）', zhTw: '基礎法術（混沌）' },
  'basic spell (cold)': { zh: '基础法术（冰霜）', zhTw: '基礎法術（冰冷）' },
  'basic spell (fire)': { zh: '基础法术（火焰）', zhTw: '基礎法術（火焰）' },
  'basic spell (lightning)': { zh: '基础法术（闪电）', zhTw: '基礎法術（閃電）' },
  'basic spell (physical)': { zh: '基础法术（物理）', zhTw: '基礎法術（物理）' },
  beam: { zh: '射线', zhTw: '射線' },
  'beam impact': { zh: '射线冲击', zhTw: '射線衝擊' },
  'big slam': { zh: '重型猛击', zhTw: '重型猛擊' },
  bite: { zh: '撕咬', zhTw: '撕咬' },
  'blood projectile': { zh: '血弹', zhTw: '血彈' },
  'blood spit': { zh: '鲜血喷吐', zhTw: '鮮血噴吐' },
  'blood spit impact': { zh: '鲜血喷吐冲击', zhTw: '鮮血噴吐衝擊' },
  'blood spray': { zh: '鲜血喷溅', zhTw: '鮮血噴濺' },
  'blood spray impact': { zh: '鲜血喷溅冲击', zhTw: '鮮血噴濺衝擊' },
  'blow dart': { zh: '吹箭', zhTw: '吹箭' },
  'boiling blood': { zh: '沸血', zhTw: '沸血' },
  'bolt impact': { zh: '魔弹冲击', zhTw: '魔彈衝擊' },
  'burning arrow': { zh: '燃烧箭矢', zhTw: '燃燒箭矢' },
  'burning ground': { zh: '燃烧地面', zhTw: '燃燒地面' },
  cannon: { zh: '加农炮', zhTw: '加農砲' },
  'caustic ground': { zh: '腐蚀地面', zhTw: '腐蝕地面' },
  'chaos bolt': { zh: '混沌矢', zhTw: '混沌矢' },
  charge: { zh: '冲锋', zhTw: '衝鋒' },
  'charge impact': { zh: '冲锋冲击', zhTw: '衝鋒衝擊' },
  'charged sunder': { zh: '蓄力裂地', zhTw: '蓄力裂地' },
  dash: { zh: '冲刺', zhTw: '衝刺' },
  'death explosion': { zh: '死亡爆炸', zhTw: '死亡爆炸' },
  'death mortar': { zh: '死亡迫击', zhTw: '死亡迫擊' },
  dive: { zh: '潜袭', zhTw: '潛襲' },
  'dual strike': { zh: '双重打击', zhTw: '雙重打擊' },
  'empowered headbutt': { zh: '强化头槌', zhTw: '強化頭槌' },
  'empowered punch': { zh: '强化重拳', zhTw: '強化重拳' },
  'empowered slam': { zh: '强化猛击', zhTw: '強化猛擊' },
  'enraged kick': { zh: '狂怒飞踢', zhTw: '狂怒飛踢' },
  'enraged leap slam': { zh: '狂怒跃击', zhTw: '狂怒躍擊' },
  firehose: { zh: '烈焰喷流', zhTw: '烈焰噴流' },
  fissure: { zh: '裂隙', zhTw: '裂隙' },
  'fissure explosion': { zh: '裂隙爆炸', zhTw: '裂隙爆炸' },
  flamethrower: { zh: '火焰喷射', zhTw: '火焰噴射' },
  'goop ball': { zh: '黏液球', zhTw: '黏液球' },
  'goop ball impact': { zh: '黏液球冲击', zhTw: '黏液球衝擊' },
  'goop explosion': { zh: '黏液爆炸', zhTw: '黏液爆炸' },
  'grenade explosion': { zh: '榴弹爆炸', zhTw: '榴彈爆炸' },
  'ground laser': { zh: '地面激光', zhTw: '地面雷射' },
  'ground slash': { zh: '裂地斩', zhTw: '裂地斬' },
  'head slam': { zh: '头颅猛击', zhTw: '頭顱猛擊' },
  headbutt: { zh: '头槌', zhTw: '頭槌' },
  'ice beam': { zh: '寒冰射线', zhTw: '寒冰射線' },
  'ice projectile': { zh: '寒冰弹', zhTw: '寒冰彈' },
  'large ball flame geyser': { zh: '巨球烈焰喷泉', zhTw: '巨球烈焰噴泉' },
  'large ball impact': { zh: '巨球冲击', zhTw: '巨球衝擊' },
  'large ball spit': { zh: '巨球喷吐', zhTw: '巨球噴吐' },
  'large goop ball': { zh: '大型黏液球', zhTw: '大型黏液球' },
  laser: { zh: '激光', zhTw: '雷射' },
  leap: { zh: '飞跃', zhTw: '飛躍' },
  'leap attach': { zh: '飞跃附着', zhTw: '飛躍附著' },
  'left cleave': { zh: '左劈斩', zhTw: '左劈斬' },
  'lightning blast': { zh: '闪电冲击波', zhTw: '閃電衝擊波' },
  'lightning bolt': { zh: '闪电箭', zhTw: '閃電箭' },
  'lightning ground slash': { zh: '闪电裂地斩', zhTw: '閃電裂地斬' },
  'lightning nova': { zh: '闪电新星', zhTw: '閃電新星' },
  'lightning storm': { zh: '闪电风暴', zhTw: '閃電風暴' },
  'mass mortar': { zh: '齐射迫击', zhTw: '齊射迫擊' },
  mortar: { zh: '迫击弹', zhTw: '迫擊彈' },
  'napalm cannon': { zh: '凝固汽油炮', zhTw: '凝固汽油砲' },
  'omega beam': { zh: '终极射线', zhTw: '終極射線' },
  'orb charge': { zh: '法球冲锋', zhTw: '法球衝鋒' },
  'orb donut explosion': { zh: '环形法球爆炸', zhTw: '環形法球爆炸' },
  'orb explosion': { zh: '法球爆炸', zhTw: '法球爆炸' },
  'overhead slam': { zh: '过顶重击', zhTw: '過頂重擊' },
  'pillar slam': { zh: '石柱猛击', zhTw: '石柱猛擊' },
  'poison spray': { zh: '毒雾喷吐', zhTw: '毒霧噴吐' },
  punch: { zh: '重拳', zhTw: '重拳' },
  'pus ground': { zh: '脓液地面', zhTw: '膿液地面' },
  pustule: { zh: '脓疱爆裂', zhTw: '膿疱爆裂' },
  'pyramid beam': { zh: '金字塔射线', zhTw: '金字塔射線' },
  'rail gun': { zh: '磁轨炮', zhTw: '磁軌砲' },
  'rail shot': { zh: '磁轨射击', zhTw: '磁軌射擊' },
  railgun: { zh: '磁轨炮', zhTw: '磁軌砲' },
  'raise bugs': { zh: '召唤虫群', zhTw: '召喚蟲群' },
  rend: { zh: '撕裂', zhTw: '撕裂' },
  'right cleave': { zh: '右劈斩', zhTw: '右劈斬' },
  'rock throw': { zh: '投石', zhTw: '投石' },
  'rune blast': { zh: '符文爆破', zhTw: '符文爆破' },
  screech: { zh: '尖啸', zhTw: '尖嘯' },
  'shock rifle': { zh: '电击步枪', zhTw: '電擊步槍' },
  shockwave: { zh: '震荡波', zhTw: '震盪波' },
  'skull throw': { zh: '投掷颅骨', zhTw: '投擲顱骨' },
  slam: { zh: '猛击', zhTw: '猛擊' },
  'sling rock': { zh: '投石索', zhTw: '投石索' },
  'small ball impact': { zh: '小球冲击', zhTw: '小球衝擊' },
  'small ball spit': { zh: '小球喷吐', zhTw: '小球噴吐' },
  smite: { zh: '惩击', zhTw: '懲擊' },
  snowball: { zh: '雪球', zhTw: '雪球' },
  'snowball impact': { zh: '雪球冲击', zhTw: '雪球衝擊' },
  'sonic projectile': { zh: '音波弹', zhTw: '音波彈' },
  'sonic pulse': { zh: '音波脉冲', zhTw: '音波脈衝' },
  'spark nova': { zh: '电球新星', zhTw: '電球新星' },
  'spear stab': { zh: '长矛突刺', zhTw: '長矛突刺' },
  'spear throw': { zh: '投矛', zhTw: '投矛' },
  'spike burst': { zh: '尖刺迸发', zhTw: '尖刺迸發' },
  'spike mortar': { zh: '尖刺迫击', zhTw: '尖刺迫擊' },
  'spike nova': { zh: '尖刺新星', zhTw: '尖刺新星' },
  'spike shrapnel': { zh: '尖刺破片', zhTw: '尖刺破片' },
  spit: { zh: '喷吐', zhTw: '噴吐' },
  stab: { zh: '刺击', zhTw: '刺擊' },
  'stab attack': { zh: '突刺攻击', zhTw: '突刺攻擊' },
  stomp: { zh: '践踏', zhTw: '踐踏' },
  'sulphur gas': { zh: '硫磺毒气', zhTw: '硫磺毒氣' },
  'summon maggots': { zh: '召唤蛆虫', zhTw: '召喚蛆蟲' },
  'summon minions': { zh: '召唤爪牙', zhTw: '召喚爪牙' },
  swipe: { zh: '横扫', zhTw: '橫掃' },
  'sword barrage': { zh: '剑刃齐射', zhTw: '劍刃齊射' },
  'tail slam': { zh: '尾击', zhTw: '尾擊' },
  'tail swipe': { zh: '甩尾横扫', zhTw: '甩尾橫掃' },
  'tail whip': { zh: '尾鞭', zhTw: '尾鞭' },
  'triple mortar': { zh: '三重迫击', zhTw: '三重迫擊' },
  'volatile mote': { zh: '爆裂微粒', zhTw: '爆裂微粒' },
  vomit: { zh: '呕吐', zhTw: '嘔吐' },
  'vomit ground': { zh: '毒液地面', zhTw: '毒液地面' },
  'vomit impact': { zh: '毒液冲击', zhTw: '毒液衝擊' },
  wave: { zh: '冲击波', zhTw: '衝擊波' },
  'web ground': { zh: '蛛网地面', zhTw: '蛛網地面' },
  'web impact': { zh: '蛛网冲击', zhTw: '蛛網衝擊' },
  'web projectile': { zh: '蛛网弹', zhTw: '蛛網彈' },
  zap: { zh: '电击', zhTw: '電擊' },
};

// ---------------------------------------------------------------------------
// 3. Field extractors (monsters & skills)
// ---------------------------------------------------------------------------

const NOISY_TAG_RE =
  /(?:_onhit_audio|_faction)$|^(?:red_blood|mud_blood|black_blood|green_blood|blue_blood|white_blood|no_blood|not_str|not_dex|not_int|no_minion_revival|monster_has_on_death_mechanic)$/i;

function filterMonsterTags(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const t of raw) {
    if (typeof t === 'string' && t.length > 0 && !NOISY_TAG_RE.test(t)) {
      out.push(t);
    }
  }
  return out.length > 0 ? out : undefined;
}

function formatMonsterMod(node: unknown): string | undefined {
  if (!isLuaCallNode(node) || node._call !== 'mod') return undefined;
  const [name, mtype, val] = node.args;
  if (typeof name !== 'string' || typeof mtype !== 'string') return undefined;
  if (name === 'StunDuration' || name === 'BlockEffect' || name === 'MeleeWeaponRange') {
    return undefined;
  }
  const num = typeof val === 'number' ? val : Number(val);
  if (mtype === 'FLAG') {
    switch (name) {
      case 'StunImmune':
        return 'Cannot be Stunned';
      case 'CurseImmune':
        return 'Unaffected by Curses';
      case 'KnockbackImmune':
        return 'Cannot be Knocked Back';
      case 'PhysicalCanFreeze':
        return 'Physical Damage can contribute to Freeze Buildup';
      case 'PhysicalCanShock':
        return 'Physical Damage can contribute to Shock Chance';
      case 'Condition:CanArmourBreak':
        return 'Hits can Break Armour';
      case 'NoEnergyShieldRecharge':
        return 'Energy Shield Recharge does not occur';
      case 'ChaosNotDoubleESDamage':
        return 'Chaos Damage does not deal double damage to Energy Shield';
      default:
        return undefined;
    }
  }
  if (!Number.isFinite(num) || num === 0) return undefined;
  switch (name) {
    case 'BlockChance':
      return `+${num}% Chance to Block`;
    case 'BlockChanceMax':
      return `+${num}% to maximum Chance to Block`;
    case 'BleedChance':
      return `${num}% chance to inflict Bleeding on Hit`;
    case 'PoisonChance':
      return `${num}% chance to Poison on Hit`;
    case 'SkillPhysicalDamageConvertToCold':
      return `${num}% of Physical Damage Converted to Cold Damage`;
    case 'DamageGainAsCold':
      return `Gain ${num}% of Damage as Extra Cold Damage`;
    case 'DamageGainAsLightning':
      return `Gain ${num}% of Damage as Extra Lightning Damage`;
    case 'DamageGainAsChaos':
      return `Gain ${num}% of Damage as Extra Chaos Damage`;
    case 'PhysicalDamage':
      if (mtype === 'MORE') return `${num}% more Physical Damage`;
      return `${num}% increased Physical Damage`;
    case 'Speed':
      if (mtype === 'MORE') {
        return `${Math.abs(num)}% ${num > 0 ? 'more' : 'less'} Attack and Cast Speed`;
      }
      return undefined;
    case 'AilmentMagnitude':
      return `${num}% more Magnitude of Ailments inflicted`;
    case 'EnemyFreezeBuildup':
      return `${num}% more Freeze Buildup`;
    case 'EnemyShockMagnitude':
      return `${num}% increased Magnitude of Shock inflicted`;
    case 'EnemyHeavyStunBuildup':
      return `${num}% more Stun Buildup`;
    case 'EnemyCurseLimit':
      return `Can apply ${num} additional Curses`;
    case 'PhysicalDamageLifeLeech':
      return `Leech ${num}% of Physical Damage as Life`;
    default:
      return undefined;
  }
}

function roundClean(n: number, decimals = 6): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

const MONSTER_COMBAT_MOD_TYPES: Readonly<Record<string, ReadonlySet<'BASE' | 'INC' | 'MORE'>>> = {
  PhysicalDamage: new Set(['INC', 'MORE']),
  Speed: new Set(['INC', 'MORE']),
  Damage: new Set(['INC', 'MORE']),
  DamageGainAsChaos: new Set(['BASE', 'INC', 'MORE']),
  DamageGainAsCold: new Set(['BASE', 'INC', 'MORE']),
  DamageGainAsLightning: new Set(['BASE', 'INC', 'MORE']),
  DamageGainAsFire: new Set(['BASE', 'INC', 'MORE']),
  SkillPhysicalDamageConvertToCold: new Set(['BASE', 'INC', 'MORE']),
  SkillPhysicalDamageConvertToFire: new Set(['BASE', 'INC', 'MORE']),
  SkillPhysicalDamageConvertToLightning: new Set(['BASE', 'INC', 'MORE']),
  SkillPhysicalDamageConvertToChaos: new Set(['BASE', 'INC', 'MORE']),
};

export function extractMonsterCombatMod(node: unknown): Poe2SpectreCombatMod | undefined {
  if (!isLuaCallNode(node) || node._call !== 'mod') return undefined;
  const [name, mtype, val, flags] = node.args;
  if (typeof name !== 'string' || typeof mtype !== 'string') return undefined;
  const allowedTypes = MONSTER_COMBAT_MOD_TYPES[name];
  if (!allowedTypes || !allowedTypes.has(mtype as 'BASE' | 'INC' | 'MORE')) return undefined;
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num) || num === 0) return undefined;
  const flagNum =
    typeof flags === 'number' && Number.isFinite(flags) && flags !== 0 ? flags : undefined;
  return {
    n: name,
    t: mtype as 'BASE' | 'INC' | 'MORE',
    v: roundClean(num, 4),
    ...(flagNum !== undefined ? { f: flagNum } : {}),
  };
}

const SPELL_DAMAGE_ELEMENTS: readonly DamageType[] = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'];

function capitalizeElement(raw: string): DamageType {
  return (raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase()) as DamageType;
}

function combineMorePct(existing: number | undefined, next: number): number {
  if (existing === undefined) return roundClean(next, 4);
  const combined = ((1 + existing / 100) * (1 + next / 100) - 1) * 100;
  return roundClean(combined, 4);
}

function inferSpellElement(
  stats: readonly string[],
  skillTypes: readonly string[],
  conversions?: Readonly<Partial<Record<string, number>>>,
): Poe2SpectreSkillElement | undefined {
  const statHas = (s: string) => stats.includes(s);
  if (statHas('spell_minimum_base_fire_damage') || statHas('base_fire_damage_to_deal_per_minute')) {
    return 'Fire';
  }
  if (statHas('spell_minimum_base_cold_damage') || statHas('base_cold_damage_to_deal_per_minute')) {
    return 'Cold';
  }
  if (
    statHas('spell_minimum_base_lightning_damage') ||
    statHas('base_lightning_damage_to_deal_per_minute')
  ) {
    return 'Lightning';
  }
  if (statHas('spell_minimum_base_chaos_damage') || statHas('base_chaos_damage_to_deal_per_minute')) {
    return 'Chaos';
  }
  if (
    statHas('spell_minimum_base_physical_damage') ||
    statHas('base_physical_damage_to_deal_per_minute')
  ) {
    return 'Physical';
  }
  if (skillTypes.includes('Fire')) return 'Fire';
  if (skillTypes.includes('Cold')) return 'Cold';
  if (skillTypes.includes('Lightning')) return 'Lightning';
  if (skillTypes.includes('Chaos')) return 'Chaos';
  if (skillTypes.includes('Physical')) return 'Physical';
  if (conversions) {
    const keys = Object.keys(conversions);
    if (keys.some((k) => k.endsWith('ToFire') && conversions[k])) return 'Fire';
    if (keys.some((k) => k.endsWith('ToCold') && conversions[k])) return 'Cold';
    if (keys.some((k) => k.endsWith('ToLightning') && conversions[k])) return 'Lightning';
    if (keys.some((k) => k.endsWith('ToChaos') && conversions[k])) return 'Chaos';
  }
  return undefined;
}

export function extractSkillData(
  skillId: string,
  raw: Record<string, unknown>,
  activeSkillsZhByName: ReadonlyMap<string, string>,
  activeSkillsTwByName: ReadonlyMap<string, string>,
): Poe2SpectreSkillData {
  const rawSkillTypes = (raw.skillTypes ?? {}) as Record<string, unknown>;
  const skillTypes = Object.entries(rawSkillTypes)
    .filter(([, v]) => v === true)
    .map(([k]) => k)
    .sort();

  const levelsObj = (raw.levels ?? {}) as Record<string, Record<string, unknown>>;
  const sortedLevelEntries = Object.entries(levelsObj)
    .filter(([k, v]) => /^\d+$/.test(k) && v && typeof v === 'object')
    .sort(([a], [b]) => Number(a) - Number(b));
  const level1 = levelsObj['1'] ?? sortedLevelEntries[0]?.[1] ?? Object.values(levelsObj)[0] ?? {};

  const statSetsObj = (raw.statSets ?? {}) as Record<string, Record<string, unknown>>;
  const statSet1 = statSetsObj['1'] ?? Object.values(statSetsObj)[0] ?? {};

  const baseFlags = (statSet1.baseFlags ?? {}) as Record<string, unknown>;
  const rawStats = Array.isArray(statSet1.stats)
    ? (statSet1.stats as unknown[]).filter((s): s is string => typeof s === 'string')
    : [];
  const rawConstStats = Array.isArray(statSet1.constantStats)
    ? (statSet1.constantStats as unknown[])
    : [];

  const conversions: Partial<Record<string, number>> = {};
  const gainAs: Partial<Record<string, number>> = {};
  let damageMorePct: number | undefined;
  let speedMorePct: number | undefined;
  let speedIncPct: number | undefined;
  let hitTimeOverride: number | undefined;

  for (const item of rawConstStats) {
    if (!Array.isArray(item) || typeof item[0] !== 'string' || typeof item[1] !== 'number') {
      continue;
    }
    const [statName, statVal] = item;
    if (!Number.isFinite(statVal) || statVal === 0) continue;

    if (statName === 'ball_lightning_base_hit_frequency_ms' && statVal > 0) {
      hitTimeOverride = statVal / 1000;
      continue;
    }

    // Intentionally ignore `monster_penalty_against_minions_damage_+%_final_vs_player_minions`
    // (only affects hostile monsters hitting player minions, not player spectres hitting enemies).
    const convMatch = statName.match(
      /^(?:active_skill_base|skill)_(physical|fire|cold|lightning|chaos)_damage_%_to_convert_to_(physical|fire|cold|lightning|chaos)$/,
    );
    if (convMatch) {
      const key = `${capitalizeElement(convMatch[1]!)}To${capitalizeElement(convMatch[2]!)}`;
      conversions[key] = roundClean((conversions[key] ?? 0) + statVal, 4);
      continue;
    }

    // Upstream PoB2 `SkillStatMap.lua` only maps `non_skill_base_<elem>_damage_%_to_gain_as_chaos`
    // (NOT `non_skill_base_physical_damage_%_to_gain_as_fire`, which upstream ignores).
    const gainMatch = statName.match(
      /^non_skill_base_(physical|fire|cold|lightning)_damage_%_to_gain_as_(chaos)$/,
    );
    if (gainMatch) {
      const key = `${capitalizeElement(gainMatch[1]!)}As${capitalizeElement(gainMatch[2]!)}`;
      gainAs[key] = roundClean((gainAs[key] ?? 0) + statVal, 4);
      continue;
    }

    if (
      statName === 'active_skill_attack_speed_+%_final' ||
      statName === 'active_skill_cast_speed_+%_final'
    ) {
      speedMorePct = combineMorePct(speedMorePct, statVal);
      continue;
    }

    if (statName === 'skill_speed_+%') {
      speedIncPct = roundClean((speedIncPct ?? 0) + statVal, 4);
      continue;
    }

    if (statName === 'active_skill_projectile_damage_+%_final') {
      damageMorePct = combineMorePct(damageMorePct, statVal);
      continue;
    }
  }
  const hasConversions = Object.keys(conversions).length > 0;
  const hasGainAs = Object.keys(gainAs).length > 0;

  const hasSpellBaseDamage = rawStats.some((s) =>
    /^spell_minimum_base_(?:physical|fire|cold|lightning|chaos)_damage$/.test(s),
  );

  let isSpell: boolean;
  let isAttack: boolean;
  if (baseFlags.spell === true && baseFlags.attack !== true) {
    isSpell = true;
    isAttack = false;
  } else if (baseFlags.attack === true && baseFlags.spell !== true) {
    isAttack = true;
    isSpell = false;
  } else {
    isSpell = Boolean(baseFlags.spell || skillTypes.includes('Spell'));
    isAttack = Boolean(baseFlags.attack || skillTypes.includes('Attack'));
  }
  if (hasSpellBaseDamage && baseFlags.attack !== true) {
    isSpell = true;
  }

  const isMelee = Boolean(baseFlags.melee || skillTypes.includes('Melee'));
  const isProjectile = Boolean(baseFlags.projectile || skillTypes.includes('Projectile'));
  const isArea = Boolean(
    baseFlags.area || skillTypes.includes('Area') || skillTypes.includes('AreaSpell'),
  );
  const isAura = Boolean(
    skillTypes.includes('Aura') || rawStats.includes('curse_apply_as_aura'),
  );
  const isDot = Boolean(
    skillTypes.includes('DamageOverTime') ||
      rawStats.some((s) => s.endsWith('_damage_to_deal_per_minute')),
  );
  // Matches upstream PoB2 CalcActiveSkill.lua:190-191 (`hit = false` explicitly suppresses hits;
  // otherwise hits require SkillType.Attack / Hit / Damage / Projectile).
  const isHit =
    baseFlags.hit === false
      ? false
      : baseFlags.hit === true
        ? true
        : Boolean(
            skillTypes.includes('Attack') ||
              skillTypes.includes('Hit') ||
              skillTypes.includes('Damage') ||
              skillTypes.includes('Projectile'),
          );

  // Extract multi-element spell base damage rolls / static flat values
  const statSet1LevelsObj = (statSet1.levels ?? {}) as Record<string, Record<string, unknown>>;
  const statSet1Level1 = statSet1LevelsObj['1'] ?? Object.values(statSet1LevelsObj)[0] ?? {};
  const statInterpolation = Array.isArray(statSet1Level1.statInterpolation)
    ? (statSet1Level1.statInterpolation as unknown[])
    : [];

  const spellDamages: Partial<Record<DamageType, Poe2SpectreSpellDamageRoll>> = {};
  let firstSpellDamageElement: DamageType | undefined;
  let spellMinRoll: number | undefined;
  let spellMaxRoll: number | undefined;
  let spellStaticMin: number | undefined;
  let spellStaticMax: number | undefined;
  let usesEffectivenessScaling = false;

  for (const elem of SPELL_DAMAGE_ELEMENTS) {
    const elemLower = elem.toLowerCase();
    const minIdx = rawStats.indexOf(`spell_minimum_base_${elemLower}_damage`);
    const maxIdx = rawStats.indexOf(`spell_maximum_base_${elemLower}_damage`);
    if (minIdx === -1 || maxIdx === -1) continue;
    const minInterp =
      typeof statInterpolation[minIdx] === 'number' ? statInterpolation[minIdx] : 1;
    const maxInterp =
      typeof statInterpolation[maxIdx] === 'number' ? statInterpolation[maxIdx] : 1;
    const minVal = statSet1Level1[String(minIdx + 1)];
    const maxVal = statSet1Level1[String(maxIdx + 1)];
    if (
      typeof minVal !== 'number' ||
      !Number.isFinite(minVal) ||
      typeof maxVal !== 'number' ||
      !Number.isFinite(maxVal)
    ) {
      continue;
    }
    if (minInterp === 3 && maxInterp === 3) {
      const roll: Poe2SpectreSpellDamageRoll = {
        minRoll: roundClean(minVal, 4),
        maxRoll: roundClean(maxVal, 4),
      };
      spellDamages[elem] = roll;
      usesEffectivenessScaling = true;
      if (!firstSpellDamageElement) {
        firstSpellDamageElement = elem;
        spellMinRoll = roll.minRoll;
        spellMaxRoll = roll.maxRoll;
      }
    } else if (minInterp === 1 && maxInterp === 1) {
      const roll: Poe2SpectreSpellDamageRoll = {
        staticMin: roundClean(minVal, 4),
        staticMax: roundClean(maxVal, 4),
      };
      spellDamages[elem] = roll;
      if (!firstSpellDamageElement) {
        firstSpellDamageElement = elem;
        spellStaticMin = roll.staticMin;
        spellStaticMax = roll.staticMax;
      }
    }
  }
  const hasSpellDamages = Object.keys(spellDamages).length > 0;

  // Derive ModFlag bitmask
  let modFlags = 0;
  if (isAttack) modFlags |= ModFlag.Attack;
  if (isSpell) modFlags |= ModFlag.Spell | ModFlag.Cast;
  if (isHit) modFlags |= ModFlag.Hit;
  if (isDot) modFlags |= ModFlag.Dot;
  if (isMelee) modFlags |= ModFlag.Melee;
  if (isArea) modFlags |= ModFlag.Area;
  if (isProjectile) modFlags |= ModFlag.Projectile;

  // Derive KeywordFlag bitmask
  const spellElement =
    firstSpellDamageElement ??
    inferSpellElement(rawStats, skillTypes, hasConversions ? conversions : undefined);
  let keywordFlags = KeywordFlag.Minion;
  if (isAttack) keywordFlags |= KeywordFlag.Attack;
  if (isSpell) keywordFlags |= KeywordFlag.Spell;
  if (isHit) keywordFlags |= KeywordFlag.Hit;
  if (isAura) keywordFlags |= KeywordFlag.Aura;
  if (skillTypes.includes('AppliesCurse')) keywordFlags |= KeywordFlag.Curse;
  if (skillTypes.includes('Movement')) keywordFlags |= KeywordFlag.Movement;
  const convKeys = Object.keys(conversions);
  const gainKeys = Object.keys(gainAs);
  if (
    spellElement === 'Fire' ||
    spellDamages.Fire ||
    convKeys.some((k) => k.endsWith('ToFire')) ||
    gainKeys.some((k) => k.endsWith('AsFire'))
  ) {
    keywordFlags |= KeywordFlag.Fire;
  }
  if (
    spellElement === 'Cold' ||
    spellDamages.Cold ||
    convKeys.some((k) => k.endsWith('ToCold')) ||
    gainKeys.some((k) => k.endsWith('AsCold'))
  ) {
    keywordFlags |= KeywordFlag.Cold;
  }
  if (
    spellElement === 'Lightning' ||
    spellDamages.Lightning ||
    convKeys.some((k) => k.endsWith('ToLightning')) ||
    gainKeys.some((k) => k.endsWith('AsLightning'))
  ) {
    keywordFlags |= KeywordFlag.Lightning;
  }
  if (
    spellElement === 'Chaos' ||
    spellDamages.Chaos ||
    convKeys.some((k) => k.endsWith('ToChaos')) ||
    gainKeys.some((k) => k.endsWith('AsChaos'))
  ) {
    keywordFlags |= KeywordFlag.Chaos;
  }
  if (spellElement === 'Physical' || spellDamages.Physical || (isAttack && !hasConversions)) {
    keywordFlags |= KeywordFlag.Physical;
  }

  // Resolve trilingual skill display name
  let name = typeof raw.name === 'string' ? raw.name.trim() : '';
  let nameZh: string | undefined;
  let nameZhTw: string | undefined;

  const emptyOverride = EMPTY_SKILL_NAME_OVERRIDES[skillId];
  if (emptyOverride) {
    name = emptyOverride.en;
    nameZh = emptyOverride.zh;
    nameZhTw = emptyOverride.zhTw;
  } else if (/^MeleeAtAnimationSpeed/i.test(skillId)) {
    if (/Fire/i.test(skillId)) {
      name = 'Default Attack (Fire)';
      nameZh = '普通攻击（火焰）';
      nameZhTw = '普通攻擊（火焰）';
    } else if (/Cold/i.test(skillId)) {
      name = 'Default Attack (Cold)';
      nameZh = '普通攻击（冰霜）';
      nameZhTw = '普通攻擊（冰冷）';
    } else if (/Lightning/i.test(skillId)) {
      name = 'Default Attack (Lightning)';
      nameZh = '普通攻击（闪电）';
      nameZhTw = '普通攻擊（閃電）';
    } else {
      name = 'Default Attack';
      nameZh = '普通攻击';
      nameZhTw = '普通攻擊';
    }
  } else {
    if (!name) {
      name = skillId.replace(/^[A-Z]{2,4}(?=[A-Z][a-z])/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
    }
    const lower = name.toLowerCase();
    const dictHit = MONSTER_SKILL_NAME_DICT[lower];
    const activeZh = activeSkillsZhByName.get(lower);
    const activeTw = activeSkillsTwByName.get(lower);
    nameZh = activeZh ?? dictHit?.zh ?? (activeTw ? toCleanSimplifiedZh(activeTw) : undefined);
    nameZhTw = activeTw ?? dictHit?.zhTw ?? nameZh;
  }

  const castTime =
    typeof raw.castTime === 'number' && Number.isFinite(raw.castTime) ? raw.castTime : 1;
  const critChance =
    typeof level1.critChance === 'number' && Number.isFinite(level1.critChance)
      ? level1.critChance
      : undefined;
  const baseMultiplier =
    typeof level1.baseMultiplier === 'number' && Number.isFinite(level1.baseMultiplier)
      ? roundClean(level1.baseMultiplier, 4)
      : undefined;
  const damageEffectiveness =
    typeof level1.damageEffectiveness === 'number' && Number.isFinite(level1.damageEffectiveness)
      ? roundClean(level1.damageEffectiveness, 4)
      : undefined;
  const attackSpeedMultiplier =
    typeof level1.attackSpeedMultiplier === 'number' &&
    Number.isFinite(level1.attackSpeedMultiplier) &&
    level1.attackSpeedMultiplier !== 0
      ? roundClean(level1.attackSpeedMultiplier, 4)
      : undefined;
  let cooldown =
    typeof level1.cooldown === 'number' && Number.isFinite(level1.cooldown) && level1.cooldown > 0
      ? roundClean(level1.cooldown, 4)
      : undefined;

  // Extract skill("cooldown", X) and mod("Damage", "MORE", X) from baseMods.
  // Upstream PoB2 `CalcActiveSkill.lua` applies `SkillData` mods AFTER level data, so
  // `skill("cooldown", X)` overrides `levels[n].cooldown` (e.g., `GATwilightOfficerSmite`: 12 overrides 5.5).
  let baseModsCooldownOverride: number | undefined;
  const allBaseMods: unknown[] = [
    ...(Array.isArray(raw.baseMods) ? raw.baseMods : []),
    ...(Array.isArray(statSet1.baseMods) ? statSet1.baseMods : []),
  ];
  for (const node of allBaseMods) {
    if (!isLuaCallNode(node)) continue;
    if (node._call === 'skill' && node.args[0] === 'cooldown') {
      const cdVal = node.args[1];
      if (typeof cdVal === 'number' && Number.isFinite(cdVal) && cdVal > 0) {
        baseModsCooldownOverride = roundClean(cdVal, 4);
        cooldown = baseModsCooldownOverride;
      }
    } else if (
      node._call === 'mod' &&
      node.args[0] === 'Damage' &&
      node.args[1] === 'MORE'
    ) {
      const dmgVal = node.args[2];
      if (typeof dmgVal === 'number' && Number.isFinite(dmgVal) && dmgVal !== 0) {
        damageMorePct = combineMorePct(damageMorePct, dmgVal);
      }
    }
  }

  // Export multi-tier `levels` when > 1 levels exist and any combat field differs across tiers
  let levels: Poe2SpectreSkillLevelTier[] | undefined;
  if (sortedLevelEntries.length > 1) {
    const rawLevelObjs = sortedLevelEntries.map(([, lv]) => lv);
    const hasAnyBm = rawLevelObjs.some(
      (lv) => typeof lv.baseMultiplier === 'number' && Number.isFinite(lv.baseMultiplier),
    );
    const hasAnyCd = rawLevelObjs.some(
      (lv) => typeof lv.cooldown === 'number' && Number.isFinite(lv.cooldown) && lv.cooldown > 0,
    );
    const hasAnyAspd = rawLevelObjs.some(
      (lv) =>
        typeof lv.attackSpeedMultiplier === 'number' &&
        Number.isFinite(lv.attackSpeedMultiplier) &&
        lv.attackSpeedMultiplier !== 0,
    );
    const candidateLevels: Poe2SpectreSkillLevelTier[] = rawLevelObjs.map((lv) => {
      const req =
        typeof lv.levelRequirement === 'number' && Number.isFinite(lv.levelRequirement)
          ? lv.levelRequirement
          : 0;
      const bm =
        typeof lv.baseMultiplier === 'number' && Number.isFinite(lv.baseMultiplier)
          ? roundClean(lv.baseMultiplier, 4)
          : hasAnyBm
            ? 1
            : undefined;
      const cc =
        typeof lv.critChance === 'number' && Number.isFinite(lv.critChance)
          ? roundClean(lv.critChance, 4)
          : undefined;
      const cd =
        baseModsCooldownOverride !== undefined
          ? baseModsCooldownOverride
          : typeof lv.cooldown === 'number' && Number.isFinite(lv.cooldown) && lv.cooldown > 0
            ? roundClean(lv.cooldown, 4)
            : hasAnyCd
              ? 0
              : undefined;
      const aspd =
        typeof lv.attackSpeedMultiplier === 'number' &&
        Number.isFinite(lv.attackSpeedMultiplier) &&
        lv.attackSpeedMultiplier !== 0
          ? roundClean(lv.attackSpeedMultiplier, 4)
          : hasAnyAspd
            ? 0
            : undefined;
      return {
        req,
        ...(bm !== undefined ? { bm } : {}),
        ...(cc !== undefined ? { cc } : {}),
        ...(cd !== undefined ? { cd } : {}),
        ...(aspd !== undefined ? { aspd } : {}),
      };
    });
    const first = candidateLevels[0]!;
    const differsAcrossLevels = candidateLevels.some(
      (lv) =>
        lv.bm !== first.bm ||
        lv.cc !== first.cc ||
        lv.cd !== first.cd ||
        lv.aspd !== first.aspd,
    );
    if (differsAcrossLevels) {
      levels = candidateLevels;
    }
  }

  // PoB2 SkillStatMap maps base_deal_no_damage to DealNoDamage even on skills with hit damage rolls.
  const dealsNoDamage = rawStats.includes('base_deal_no_damage') ||
    !isHit || (!isAttack && !hasSpellBaseDamage);

  const isSpellOrSpellDamage = isSpell || hasSpellBaseDamage;
  const rawBaseEff =
    typeof statSet1.baseEffectiveness === 'number' &&
    Number.isFinite(statSet1.baseEffectiveness) &&
    statSet1.baseEffectiveness > 0
      ? roundClean(statSet1.baseEffectiveness, 4)
      : usesEffectivenessScaling && statSet1.baseEffectiveness === undefined
        ? 1
        : undefined;
  const spellLinearEff =
    typeof statSet1.incrementalEffectiveness === 'number' &&
    Number.isFinite(statSet1.incrementalEffectiveness)
      ? roundClean(statSet1.incrementalEffectiveness, 6)
      : undefined;
  const spellDmgIncEff =
    typeof statSet1.damageIncrementalEffectiveness === 'number' &&
    Number.isFinite(statSet1.damageIncrementalEffectiveness)
      ? roundClean(statSet1.damageIncrementalEffectiveness, 6)
      : undefined;
  const rawIncEff =
    spellDmgIncEff !== undefined
      ? spellDmgIncEff
      : spellLinearEff !== undefined && rawBaseEff !== undefined
        ? spellLinearEff
        : undefined;

  return {
    id: skillId,
    name,
    ...(nameZh ? { nameZh } : {}),
    ...(nameZhTw ? { nameZhTw } : {}),
    castTime,
    ...(isSpell ? { isSpell: true } : {}),
    ...(isAttack ? { isAttack: true } : {}),
    ...(isMelee ? { isMelee: true } : {}),
    ...(isProjectile ? { isProjectile: true } : {}),
    ...(isArea ? { isArea: true } : {}),
    ...(isAura ? { isAura: true } : {}),
    ...(critChance !== undefined ? { critChance } : {}),
    ...(damageEffectiveness !== undefined ? { damageEffectiveness } : {}),
    ...(baseMultiplier !== undefined ? { baseMultiplier } : {}),
    ...(attackSpeedMultiplier !== undefined ? { attackSpeedMultiplier } : {}),
    ...(damageMorePct !== undefined ? { damageMorePct } : {}),
    ...(speedMorePct !== undefined ? { speedMorePct } : {}),
    ...(speedIncPct !== undefined ? { speedIncPct } : {}),
    ...(isSpellOrSpellDamage && rawBaseEff !== undefined
      ? { spellBaseEffectiveness: rawBaseEff }
      : {}),
    ...(isSpellOrSpellDamage && rawIncEff !== undefined
      ? { spellIncrementalEffectiveness: rawIncEff }
      : {}),
    ...(isSpellOrSpellDamage &&
    spellLinearEff !== undefined &&
    (rawBaseEff !== undefined || usesEffectivenessScaling)
      ? { spellLinearEffectiveness: spellLinearEff }
      : {}),
    ...(isSpellOrSpellDamage && spellDmgIncEff !== undefined
      ? { spellDamageIncrementalEffectiveness: spellDmgIncEff }
      : {}),
    ...(isSpellOrSpellDamage && spellMinRoll !== undefined ? { spellMinRoll } : {}),
    ...(isSpellOrSpellDamage && spellMaxRoll !== undefined ? { spellMaxRoll } : {}),
    ...(isSpellOrSpellDamage && spellStaticMin !== undefined ? { spellStaticMin } : {}),
    ...(isSpellOrSpellDamage && spellStaticMax !== undefined ? { spellStaticMax } : {}),
    ...(isSpellOrSpellDamage && spellElement ? { spellElement } : {}),
    ...(isSpellOrSpellDamage && hasSpellDamages ? { spellDamages } : {}),
    ...(levels ? { levels } : {}),
    ...(dealsNoDamage ? { dealsNoDamage: true } : {}),
    ...(hasConversions ? { conversions } : {}),
    ...(hasGainAs ? { gainAs } : {}),
    skillTypes,
    modFlags,
    keywordFlags,
    ...(cooldown !== undefined ? { cooldown } : {}),
    ...(hitTimeOverride !== undefined ? { hitTimeOverride } : {}),
  };
}

// ---------------------------------------------------------------------------
// 4. Decoded GGG / CN table loaders
// ---------------------------------------------------------------------------

async function tryReadJson<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function isChineseLocalization(text?: string): boolean {
  return Boolean(text && /[\u4e00-\u9fff]/.test(text));
}

interface DecodedMonsterVariety {
  Id?: string;
  Name?: string;
}

interface DecodedWorldArea {
  Name?: string;
}

interface DecodedActiveSkill {
  DisplayedName?: string;
}

async function loadMonsterTwMap(gggDecodedDir?: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!gggDecodedDir) return map;
  const en = await tryReadJson<DecodedMonsterVariety[]>(
    path.join(gggDecodedDir, 'MonsterVarieties.json'),
  );
  const tw = await tryReadJson<DecodedMonsterVariety[]>(
    path.join(gggDecodedDir, 'MonsterVarieties.Traditional Chinese.json'),
  );
  if (!en || !tw) return map;
  const len = Math.min(en.length, tw.length);
  for (let i = 0; i < len; i++) {
    const id = en[i]?.Id;
    const twName = tw[i]?.Name?.trim();
    if (id && twName) {
      map.set(id.toLowerCase(), twName);
    }
  }
  return map;
}

async function loadWorldAreasTwMap(gggDecodedDir?: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!gggDecodedDir) return map;
  const en = await tryReadJson<DecodedWorldArea[]>(path.join(gggDecodedDir, 'WorldAreas.json'));
  const tw = await tryReadJson<DecodedWorldArea[]>(
    path.join(gggDecodedDir, 'WorldAreas.Traditional Chinese.json'),
  );
  if (!en || !tw) return map;
  const len = Math.min(en.length, tw.length);
  for (let i = 0; i < len; i++) {
    const enName = en[i]?.Name?.trim();
    const twName = tw[i]?.Name?.trim();
    if (enName && twName && !map.has(enName.toLowerCase())) {
      map.set(enName.toLowerCase(), twName);
    }
  }
  return map;
}

async function loadActiveSkillsLocaleMaps(
  gggSkillsDecodedDir?: string,
  cnDecodedDir?: string,
): Promise<{ zhByName: Map<string, string>; twByName: Map<string, string> }> {
  const zhByName = new Map<string, string>();
  const twByName = new Map<string, string>();

  if (gggSkillsDecodedDir) {
    const en = await tryReadJson<DecodedActiveSkill[]>(
      path.join(gggSkillsDecodedDir, 'ActiveSkills.json'),
    );
    const tw = await tryReadJson<DecodedActiveSkill[]>(
      path.join(gggSkillsDecodedDir, 'ActiveSkills.Traditional Chinese.json'),
    );
    if (en && tw) {
      const len = Math.min(en.length, tw.length);
      for (let i = 0; i < len; i++) {
        const enName = en[i]?.DisplayedName?.trim();
        const twName = tw[i]?.DisplayedName?.trim();
        if (enName && twName && !twByName.has(enName.toLowerCase())) {
          twByName.set(enName.toLowerCase(), twName);
        }
      }
    }
  }

  if (cnDecodedDir) {
    const en = await tryReadJson<DecodedActiveSkill[]>(
      path.join(cnDecodedDir, 'ActiveSkills.json'),
    );
    const zh = await tryReadJson<DecodedActiveSkill[]>(
      path.join(cnDecodedDir, 'ActiveSkills.Simplified Chinese.json'),
    );
    if (en && zh) {
      const len = Math.min(en.length, zh.length);
      for (let i = 0; i < len; i++) {
        const enName = en[i]?.DisplayedName?.trim();
        const zhName = zh[i]?.DisplayedName?.trim();
        if (enName && zhName && !zhByName.has(enName.toLowerCase())) {
          zhByName.set(enName.toLowerCase(), zhName);
        }
      }
    }
  }

  return { zhByName, twByName };
}

function localizeSpawnLocations(
  locs: readonly string[],
  worldAreasTwByEn: ReadonlyMap<string, string>,
): { locsZh: string[]; locsZhTw: string[] } {
  const locsZh: string[] = [];
  const locsZhTw: string[] = [];
  for (const loc of locs) {
    const m = loc.match(/^(.+?)\s*\(([^)]+)\)$/);
    const baseEn = m ? m[1]!.trim() : loc.trim();
    const suffix = m ? m[2]!.trim() : '';
    const fallback = FALLBACK_WORLD_AREAS[baseEn.toLowerCase()] ?? FALLBACK_WORLD_AREAS[loc.toLowerCase()];
    const twBase = worldAreasTwByEn.get(baseEn.toLowerCase()) ?? worldAreasTwByEn.get(loc.toLowerCase());

    let zhBase: string;
    let zhTwBase: string;
    if (twBase) {
      zhTwBase = twBase;
      zhBase = toCleanSimplifiedZh(twBase);
    } else if (fallback) {
      zhBase = fallback.zh;
      zhTwBase = fallback.zhTw;
    } else {
      zhBase = baseEn;
      zhTwBase = baseEn;
    }

    if (suffix && !FALLBACK_WORLD_AREAS[loc.toLowerCase()]) {
      const sfx = translateLocationSuffix(suffix);
      locsZh.push(`${zhBase}${sfx.zh}`);
      locsZhTw.push(`${zhTwBase}${sfx.zhTw}`);
    } else {
      locsZh.push(zhBase);
      locsZhTw.push(zhTwBase);
    }
  }
  return { locsZh, locsZhTw };
}

// ---------------------------------------------------------------------------
// 5. Main exporter pipeline
// ---------------------------------------------------------------------------

export interface ExportPoe2SpectresOptions {
  readonly pob2DataDir: string;
  readonly gggDecodedDir?: string;
  readonly gggSkillsDecodedDir?: string;
  readonly cnDecodedDir?: string;
  readonly version?: string;
  /** Allow missing localization when neither decoded tables nor the published catalog cover the input. */
  readonly allowPartialLocale?: boolean;
}

export interface ExportPoe2SpectresResult {
  readonly payload: Poe2SpectresPayload;
  readonly reservations: Record<string, { spectre: number; companion: number }>;
  readonly stats: {
    readonly rawLuaBlocks: number;
    readonly uniqueMonsters: number;
    readonly beastCount: number;
    readonly recommendedSpectreCount: number;
    readonly recommendedBeastCount: number;
    readonly skillCount: number;
    readonly monsterZhTwMatched: number;
    readonly monsterZhMatched: number;
    readonly skillZhMatched: number;
    readonly skillZhTwMatched: number;
    readonly uniqueLocations: number;
    readonly locationsLocalized: number;
  };
}

export async function buildPoe2SpectresPayload(
  opts: ExportPoe2SpectresOptions,
): Promise<ExportPoe2SpectresResult> {
  const [spectresSrc, spectreSkillsSrc, minionSkillsSrc] = await Promise.all([
    fs.readFile(path.join(opts.pob2DataDir, 'Spectres.lua'), 'utf-8'),
    fs.readFile(path.join(opts.pob2DataDir, 'Skills/spectre.lua'), 'utf-8'),
    fs.readFile(path.join(opts.pob2DataDir, 'Skills/minion.lua'), 'utf-8'),
  ]);

  const rawMinionEntries = parsePobAssignmentLua(spectresSrc, 'minions');
  const rawSpectreSkills = parsePobAssignmentLua(spectreSkillsSrc, 'skills');
  const rawMinionSkills = parsePobAssignmentLua(minionSkillsSrc, 'skills');

  // Deduplicate monsters by ID while preserving first-seen order and merging extraFlags
  const mergedMinions = new Map<string, Record<string, unknown>>();
  for (const { key, value } of rawMinionEntries) {
    const prev = mergedMinions.get(key);
    if (!prev) {
      mergedMinions.set(key, value);
    } else {
      const prevFlags = (prev.extraFlags ?? {}) as Record<string, unknown>;
      const nextFlags = (value.extraFlags ?? {}) as Record<string, unknown>;
      const combinedFlags = { ...prevFlags, ...nextFlags };
      mergedMinions.set(key, {
        ...value,
        ...(Object.keys(combinedFlags).length > 0 ? { extraFlags: combinedFlags } : {}),
      });
    }
  }

  // Merge available skill definitions (spectre.lua + minion.lua)
  const rawSkillsById = new Map<string, Record<string, unknown>>();
  for (const { key, value } of rawMinionSkills) rawSkillsById.set(key, value);
  for (const { key, value } of rawSpectreSkills) rawSkillsById.set(key, value);

  // Load localization tables
  const [monsterTwById, worldAreasTwByEn, activeSkillsLocales, previous, gems] = await Promise.all([
    loadMonsterTwMap(opts.gggDecodedDir),
    loadWorldAreasTwMap(opts.gggDecodedDir),
    loadActiveSkillsLocaleMaps(opts.gggSkillsDecodedDir, opts.cnDecodedDir),
    tryReadJson<Poe2SpectresPayload>(SPECTRES_JSON_PATH),
    tryReadJson<{ gems: { en: string; zh?: string; zhTw?: string }[] }>(
      path.join(DATA_DIR, 'poe2-gems.json'),
    ),
  ]);

  if (opts.gggDecodedDir && !opts.allowPartialLocale && monsterTwById.size === 0) {
    throw new Error(
      `Failed to load MonsterVarieties Chinese localization tables from "${opts.gggDecodedDir}". Verify --ggg-decoded points to decoded GGG tables, or pass --allow-partial-locale to explicitly allow partial export.`,
    );
  }

  const previousMonsters = new Map(previous?.monsters.map((monster) => [monster.id, monster]));
  const { zhByName, twByName } = activeSkillsLocales;
  for (const gem of gems?.gems ?? []) {
    const key = gem.en.toLowerCase();
    if (gem.zh && !zhByName.has(key)) zhByName.set(key, gem.zh);
    if (gem.zhTw && !twByName.has(key)) twByName.set(key, gem.zhTw);
  }

  // Curated CN base names from `@webpob/data` (stripped of parenthetical role tags)
  const curatedCnById = new Map<string, string>();
  for (const entry of POE2_SPECTRE_COMPANION_CATALOG) {
    const strippedZh = entry.name.zh.replace(/\s*（[^）]*）\s*$/, '').trim();
    if (strippedZh) {
      curatedCnById.set(entry.id.toLowerCase(), strippedZh);
    }
  }

  // Collect referenced skill IDs that resolve in spectre.lua / minion.lua
  const referencedSkillIds = new Set<string>();
  for (const raw of mergedMinions.values()) {
    const skillList = Array.isArray(raw.skillList) ? raw.skillList : [];
    for (const s of skillList) {
      if (typeof s === 'string' && rawSkillsById.has(s)) {
        referencedSkillIds.add(s);
      }
    }
  }

  // Extract referenced skills in deterministic sorted key order
  const skills: Record<string, Poe2SpectreSkillData> = {};
  let skillZhMatched = 0;
  let skillZhTwMatched = 0;
  for (const sid of [...referencedSkillIds].sort()) {
    const rawSkill = rawSkillsById.get(sid)!;
    const extracted = extractSkillData(sid, rawSkill, zhByName, twByName);
    const prior = previous?.skills[sid];
    const sk = {
      ...extracted,
      ...(!opts.cnDecodedDir && prior?.nameZh ? { nameZh: prior.nameZh } : {}),
      ...(!opts.gggSkillsDecodedDir && prior?.nameZhTw ? { nameZhTw: prior.nameZhTw } : {}),
    };
    skills[sid] = sk;
    if (isChineseLocalization(sk.nameZh)) skillZhMatched++;
    if (isChineseLocalization(sk.nameZhTw)) skillZhTwMatched++;
  }

  // Build monster records and reservation table
  const monsters: Poe2SpectreMonsterData[] = [];
  const reservationsUnsorted: Array<[string, { spectre: number; companion: number }]> = [];
  let beastCount = 0;
  let recommendedSpectreCount = 0;
  let recommendedBeastCount = 0;
  let monsterZhTwMatched = 0;
  let monsterZhMatched = 0;
  const uniqueLocSet = new Set<string>();
  const localizedLocSet = new Set<string>();

  for (const [id, m] of mergedMinions) {
    const en = typeof m.name === 'string' ? m.name.trim() : id.split('/').pop() ?? id;
    const prior = previousMonsters.get(id);
    const zhTw = monsterTwById.get(id.toLowerCase()) ?? prior?.zhTw;
    if (isChineseLocalization(zhTw)) monsterZhTwMatched++;
    const curatedZh = curatedCnById.get(id.toLowerCase());
    const zh = (!opts.gggDecodedDir ? prior?.zh : undefined) ??
      curatedZh ?? (zhTw ? toCleanSimplifiedZh(zhTw) : en);
    if (isChineseLocalization(zh)) monsterZhMatched++;

    const cat = typeof m.monsterCategory === 'string' ? m.monsterCategory : 'Humanoid';
    if (cat === 'Beast') beastCount++;

    const extraFlags = (m.extraFlags ?? {}) as Record<string, unknown>;
    const recS = extraFlags.recommendedSpectre === true;
    const recB = extraFlags.recommendedBeast === true;
    if (recS) recommendedSpectreCount++;
    if (recB) recommendedBeastCount++;

    const sRes = typeof m.spectreReservation === 'number' ? m.spectreReservation : 50;
    const cRes = typeof m.companionReservation === 'number' ? m.companionReservation : 30;
    reservationsUnsorted.push([id, { spectre: sRes, companion: cRes }]);

    const res: [number, number, number, number] = [
      typeof m.fireResist === 'number' ? m.fireResist : 0,
      typeof m.coldResist === 'number' ? m.coldResist : 0,
      typeof m.lightningResist === 'number' ? m.lightningResist : 0,
      typeof m.chaosResist === 'number' ? m.chaosResist : 0,
    ];
    const cResistsCandidate: [number, number, number, number] = [
      typeof m.companionFireResist === 'number' ? m.companionFireResist : res[0],
      typeof m.companionColdResist === 'number' ? m.companionColdResist : res[1],
      typeof m.companionLightningResist === 'number' ? m.companionLightningResist : res[2],
      typeof m.companionChaosResist === 'number' ? m.companionChaosResist : res[3],
    ];
    const cResistsDiffers =
      cResistsCandidate[0] !== res[0] ||
      cResistsCandidate[1] !== res[1] ||
      cResistsCandidate[2] !== res[2] ||
      cResistsCandidate[3] !== res[3];

    const rawSkillList = Array.isArray(m.skillList) ? m.skillList : [];
    const resolvedSkillIds = rawSkillList.filter(
      (s): s is string => typeof s === 'string' && Object.hasOwn(skills, s),
    );

    const locs = Array.isArray(m.spawnLocation)
      ? (m.spawnLocation as unknown[]).filter(
          (l): l is string => typeof l === 'string' && l.trim().length > 0,
        )
      : [];
    const { locsZh, locsZhTw } = localizeSpawnLocations(locs, worldAreasTwByEn);
    locs.forEach((loc, idx) => {
      if (!opts.gggDecodedDir) {
        const previousIndex = prior?.locs?.indexOf(loc) ?? -1;
        const priorZh = prior?.locsZh?.[previousIndex];
        const priorTw = prior?.locsZhTw?.[previousIndex];
        if (priorZh && !/[A-Za-z]{2,}/.test(priorZh)) locsZh[idx] = priorZh;
        if (priorTw && !/[A-Za-z]{2,}/.test(priorTw)) locsZhTw[idx] = priorTw;
      }
      uniqueLocSet.add(loc);
      if (
        isChineseLocalization(locsZh[idx]) &&
        !/[A-Za-z]{2,}/.test(locsZh[idx]!) &&
        isChineseLocalization(locsZhTw[idx]) &&
        !/[A-Za-z]{2,}/.test(locsZhTw[idx]!)
      ) {
        localizedLocSet.add(loc);
      }
    });

    const tags = filterMonsterTags(m.monsterTags);
    const w1 =
      typeof m.weaponType1 === 'string' && m.weaponType1 !== 'None' ? m.weaponType1 : undefined;
    const w2 =
      typeof m.weaponType2 === 'string' && m.weaponType2 !== 'None' ? m.weaponType2 : undefined;

    const rawMods = Array.isArray(m.modList) ? m.modList : [];
    const mods: string[] = [];
    const mMods: Poe2SpectreCombatMod[] = [];
    for (const md of rawMods) {
      const formatted = formatMonsterMod(md);
      if (formatted && !mods.includes(formatted)) mods.push(formatted);
      const combatMod = extractMonsterCombatMod(md);
      if (combatMod) mMods.push(combatMod);
    }
    const atkSpdDmg = m.baseDamageIgnoresAttackSpeed !== true;

    const monster: Poe2SpectreMonsterData = {
      id,
      en,
      zh,
      ...(zhTw ? { zhTw } : {}),
      cat,
      ...(tags ? { tags } : {}),
      sRes,
      cRes,
      ...(recS ? { recS: true } : {}),
      ...(recB ? { recB: true } : {}),
      life: typeof m.life === 'number' ? m.life : 1,
      dmg: typeof m.damage === 'number' ? m.damage : 1,
      ...(typeof m.damageSpread === 'number' ? { dmgSpread: m.damageSpread } : {}),
      atkTime: typeof m.attackTime === 'number' ? m.attackTime : 1.5,
      ...(typeof m.attackRange === 'number' ? { atkRange: m.attackRange } : {}),
      ...(typeof m.accuracy === 'number' ? { acc: m.accuracy } : {}),
      crit: typeof m.critChance === 'number' ? m.critChance : 5,
      ...(typeof m.baseMovementSpeed === 'number' ? { ms: m.baseMovementSpeed } : {}),
      ...(typeof m.armour === 'number' && m.armour > 0 ? { armour: m.armour } : {}),
      ...(typeof m.evasion === 'number' && m.evasion > 0 ? { evasion: m.evasion } : {}),
      ...(typeof m.energyShield === 'number' && m.energyShield > 0 ? { es: m.energyShield } : {}),
      res,
      ...(cResistsDiffers ? { cResists: cResistsCandidate } : {}),
      ...(w1 ? { w1 } : {}),
      ...(w2 ? { w2 } : {}),
      skills: resolvedSkillIds,
      ...(locs.length > 0 ? { locs, locsZh, locsZhTw } : {}),
      ...(mods.length > 0 ? { mods } : {}),
      ...(atkSpdDmg ? { atkSpdDmg: true } : {}),
      ...(mMods.length > 0 ? { mMods } : {}),
    };
    monsters.push(monster);
  }

  if (
    !opts.gggDecodedDir && !opts.allowPartialLocale &&
    (monsterZhMatched < monsters.length ||
      monsterZhTwMatched < monsters.length ||
      skillZhMatched < referencedSkillIds.size ||
      skillZhTwMatched < referencedSkillIds.size ||
      monsters.some((m) => m.locs?.some((_, idx) =>
        !isChineseLocalization(m.locsZh?.[idx]) ||
        /[A-Za-z]{2,}/.test(m.locsZh?.[idx] ?? '') ||
        !isChineseLocalization(m.locsZhTw?.[idx]) ||
        /[A-Za-z]{2,}/.test(m.locsZhTw?.[idx] ?? ''),
      )))
  ) {
    throw new Error(
      'Published PoE 2 localization does not cover the upstream catalog. Supply decoded locale tables or pass --allow-partial-locale.',
    );
  }

  // Sort reservations deterministically by ID
  reservationsUnsorted.sort(([a], [b]) => a.localeCompare(b));
  const reservations: Record<string, { spectre: number; companion: number }> = {};
  for (const [id, r] of reservationsUnsorted) {
    reservations[id] = r;
  }

  const payload: Poe2SpectresPayload = {
    game: 'poe2',
    version: opts.version ?? '1_0',
    count: monsters.length,
    monsters,
    skills,
  };

  return {
    payload,
    reservations,
    stats: {
      rawLuaBlocks: rawMinionEntries.length,
      uniqueMonsters: monsters.length,
      beastCount,
      recommendedSpectreCount,
      recommendedBeastCount,
      skillCount: Object.keys(skills).length,
      monsterZhTwMatched,
      monsterZhMatched,
      skillZhMatched,
      skillZhTwMatched,
      uniqueLocations: uniqueLocSet.size,
      locationsLocalized: localizedLocSet.size,
    },
  };
}

function parseCliArgs(argv: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        out[key] = next;
        i++;
      } else {
        out[key] = 'true';
      }
    }
  }
  return out;
}

function formatReservationsJson(
  reservations: Record<string, { spectre: number; companion: number }>,
): string {
  const lines = Object.entries(reservations).map(
    ([id, r]) => `  ${JSON.stringify(id)}: {"spectre":${r.spectre},"companion":${r.companion}}`,
  );
  return `{\n${lines.join(',\n')}\n}\n`;
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const pob2DataDir = path.resolve(
    args['pob2-data'] ??
      process.env.POB2_DATA_DIR ??
      path.join(resolveLuaCacheDir(ROOT_DIR), 'upstream-pob2/src/Data'),
  );
  const gggDecodedDir =
    args['ggg-decoded'] ?? process.env.WEBPOB_GGG_DECODED_DIR ?? process.env.GGG_DECODED_DIR;
  const gggSkillsDecodedDir =
    args['ggg-skills-decoded'] ??
    process.env.WEBPOB_GGG_SKILLS_DECODED_DIR ??
    process.env.GGG_SKILLS_DECODED_DIR;
  const cnDecodedDir =
    args['cn-decoded'] ?? process.env.WEBPOB_CN_DECODED_DIR ?? process.env.CN_DECODED_DIR;
  const allowPartialLocale = args['allow-partial-locale'] === 'true';
  const outSpectresPath = path.resolve(
    args['out'] ??
      args['out-spectres'] ??
      SPECTRES_JSON_PATH,
  );
  const outReservationsPath = path.resolve(
    args['reservations-out'] ??
      args['out-reservations'] ??
      path.join(ROOT_DIR, 'packages/calc/src/poe2/poe2MonsterReservations.json'),
  );
  const manifestPath = args['manifest'] ? path.resolve(args['manifest']) : undefined;

  const result = await buildPoe2SpectresPayload({
    pob2DataDir,
    gggDecodedDir: gggDecodedDir ? path.resolve(gggDecodedDir) : undefined,
    gggSkillsDecodedDir: gggSkillsDecodedDir ? path.resolve(gggSkillsDecodedDir) : undefined,
    cnDecodedDir: cnDecodedDir ? path.resolve(cnDecodedDir) : undefined,
    version: args.version ?? '1_0',
    allowPartialLocale,
  });

  const spectresJson = JSON.stringify(result.payload);
  await fs.writeFile(outSpectresPath, spectresJson, 'utf-8');
  await fs.writeFile(outReservationsPath, formatReservationsJson(result.reservations), 'utf-8');

  if (manifestPath) {
    const manifestRaw = await fs.readFile(manifestPath, 'utf-8');
    const manifest = JSON.parse(manifestRaw) as { hashes?: Record<string, string> };
    const hash = crypto.createHash('sha256').update(spectresJson, 'utf-8').digest('hex').slice(0, 10);
    manifest.hashes = {
      ...(manifest.hashes ?? {}),
      [path.basename(outSpectresPath)]: hash,
    };
    await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8');
  }

  const rawKb = Math.round((Buffer.byteLength(spectresJson, 'utf-8') / 1024) * 10) / 10;
  console.log(`Exported PoE 2 Spectres & Companions catalog:`);
  console.log(`  Raw Lua blocks:       ${result.stats.rawLuaBlocks}`);
  console.log(`  Unique monsters:      ${result.stats.uniqueMonsters}`);
  console.log(`  Beasts:               ${result.stats.beastCount}`);
  console.log(`  Recommended Spectres: ${result.stats.recommendedSpectreCount}`);
  console.log(`  Recommended Beasts:   ${result.stats.recommendedBeastCount}`);
  console.log(`  Resolved skills:      ${result.stats.skillCount}`);
  console.log(
    `  Monster localization: zhTw=${result.stats.monsterZhTwMatched}/${result.stats.uniqueMonsters}, zh=${result.stats.monsterZhMatched}/${result.stats.uniqueMonsters}`,
  );
  console.log(
    `  Skill localization:   zh=${result.stats.skillZhMatched}/${result.stats.skillCount}, zhTw=${result.stats.skillZhTwMatched}/${result.stats.skillCount}`,
  );
  console.log(
    `  Spawn locations:      ${result.stats.locationsLocalized}/${result.stats.uniqueLocations} localized`,
  );
  console.log(`  Output JSON size:     ${rawKb} KB (${outSpectresPath})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
