#!/usr/bin/env node
/**
 * Builds and enriches WebPoB's static PoE 2 crafting data contracts for 1.0:
 *   1. `apps/web/public/data/poe2-bases.json`
 *      - Adds `st` (subType), `rq` ([lvl,str,dex,int]), `sk` (socket cap), and `tg` (full PoB2 crafting tags)
 *      - Preserves existing viewer stats, `g` tags, names, and exact 1,831 base contract untouched
 *   2. `apps/web/public/data/poe2-item-mods.json`
 *      - Preserves ordered `wk` (`[tag, weight][]` including 0-weight exclusions, first-match-wins)
 *      - Adds dynamic runtime `at` (`addsTags` from `ModItem.lua` `tags = { ... }`)
 *      - Includes `Alloy*` mods (`p: "alloy"`) and full trilingual `zh` / `zhTw` names for all 82 Essences
 *   3. `apps/web/public/data/poe2-craft-meta.json`
 *      - Empirical Prohibited Library / PoE2DB / Craft of Exile family weight curves with `confidence` tags
 *      - Complete trilingual PoE 2 Currency, Omen, Abyssal Bone, Catalyst, Resistance Flux, and craftable `extraBases` (Flasks) definitions
 *
 * Usage:
 *   node scripts/sync-data/build-poe2-crafting-data.mjs \
 *     --pob2-dir <upstream-pob2-checkout> \
 *     --trade-dir <trade2-localization-cache> \
 *     --live-dir <Tencent-poe2-cache> \
 *     --cdn-dir <GGG-1.0.0.1-decoded-tables> \
 *     [--data-dir apps/web/public/data]
 * Input directories can also be supplied via WEBPOB_POB2_DIR, WEBPOB_TRADE2_DIR,
 * WEBPOB_POE2_LIVE_DIR and WEBPOB_POE2_CDN_DIR. The manifest is managed separately.
 * For 1.0.1, include ModType, Incursion2MutatedUniqueModsClient, Essences
 * and EssenceMods in the decoded GGG tables. With --cultivation-only the
 * existing item and craft data is preserved and --trade-dir is optional.
 * To refresh only the radius grant prefixes on an existing localized contract:
 *   node scripts/sync-data/build-poe2-crafting-data.mjs --pob2-dir <checkout> --radius-only
 */
import { applyCultivation } from './poe2/cultivation.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { register } from 'tsx/esm/api';

// Reuse the application's maintained client templates, including numeric ranges.
register();
const { localizeStatLine } = await import('../../packages/i18n/src/normalizer.ts');
const { toTraditionalZh } = await import('../../packages/i18n/src/traditional.ts');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function parseArgs(argv) {
  const opts = {
    pob2Dir: process.env.WEBPOB_POB2_DIR,
    tradeDir: process.env.WEBPOB_TRADE2_DIR,
    liveDir: process.env.WEBPOB_POE2_LIVE_DIR,
    cdnDir: process.env.WEBPOB_POE2_CDN_DIR,
    dataDir: path.resolve(REPO_ROOT, 'apps/web/public/data'),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--pob2-dir' && argv[i + 1]) opts.pob2Dir = path.resolve(REPO_ROOT, argv[++i]);
    else if (a === '--trade-dir' && argv[i + 1]) opts.tradeDir = path.resolve(REPO_ROOT, argv[++i]);
    else if (a === '--live-dir' && argv[i + 1]) opts.liveDir = path.resolve(REPO_ROOT, argv[++i]);
    else if (a === '--cdn-dir' && argv[i + 1]) opts.cdnDir = path.resolve(REPO_ROOT, argv[++i]);
    else if (a === '--data-dir' && argv[i + 1]) opts.dataDir = path.resolve(REPO_ROOT, argv[++i]);
    else if (a === '--cultivation-only') opts.cultivationOnly = true;
    else if (a === '--radius-only') opts.radiusOnly = true;
    else throw new Error(`Unknown or incomplete argument: ${a}`);
  }
  if (!opts.pob2Dir || (!opts.radiusOnly && ((!opts.tradeDir && !opts.cultivationOnly) || !opts.liveDir || !opts.cdnDir))) {
    throw new Error('Required: --pob2-dir <checkout> --trade-dir <cache> --live-dir <Tencent poe2 cache containing decoded/ and csd/> --cdn-dir <GGG decoded tables>; alternatively set WEBPOB_POB2_DIR, WEBPOB_TRADE2_DIR, WEBPOB_POE2_LIVE_DIR, WEBPOB_POE2_CDN_DIR.');
  }
  return opts;
}

/* ========================= Minimal Lua Table Parser ========================= */

class LuaParser {
  constructor(src) {
    this.src = src;
    this.i = 0;
    this.len = src.length;
  }

  skipWs() {
    while (this.i < this.len) {
      const ch = this.src.charCodeAt(this.i);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
        this.i += 1;
        continue;
      }
      if (ch === 45 && this.src.charCodeAt(this.i + 1) === 45) {
        if (this.src.charCodeAt(this.i + 2) === 91 && this.src.charCodeAt(this.i + 3) === 91) {
          const end = this.src.indexOf(']]', this.i + 4);
          this.i = end === -1 ? this.len : end + 2;
        } else {
          const end = this.src.indexOf('\n', this.i + 2);
          this.i = end === -1 ? this.len : end + 1;
        }
        continue;
      }
      break;
    }
  }

  parseString() {
    const quote = this.src[this.i];
    if (quote === '[' && this.src[this.i + 1] === '[') {
      this.i += 2;
      if (this.src[this.i] === '\n') this.i += 1;
      const end = this.src.indexOf(']]', this.i);
      const out = this.src.slice(this.i, end === -1 ? this.len : end);
      this.i = end === -1 ? this.len : end + 2;
      return out;
    }
    this.i += 1;
    let out = '';
    while (this.i < this.len) {
      const c = this.src[this.i];
      if (c === quote) {
        this.i += 1;
        return out;
      }
      if (c === '\\') {
        this.i += 1;
        const esc = this.src[this.i++];
        if (esc === 'n') out += '\n';
        else if (esc === 'r') out += '\r';
        else if (esc === 't') out += '\t';
        else out += esc ?? '';
      } else {
        out += c;
        this.i += 1;
      }
    }
    return out;
  }

  parseNumber() {
    const start = this.i;
    if (this.src[this.i] === '-') this.i += 1;
    while (this.i < this.len && /[0-9.eE+-]/.test(this.src[this.i])) {
      if ((this.src[this.i] === '-' || this.src[this.i] === '+') && !/[eE]/.test(this.src[this.i - 1] ?? '')) {
        break;
      }
      this.i += 1;
    }
    return Number(this.src.slice(start, this.i));
  }

  parseIdent() {
    const start = this.i;
    while (this.i < this.len && /[A-Za-z0-9_]/.test(this.src[this.i])) this.i += 1;
    return this.src.slice(start, this.i);
  }

  parseValue() {
    this.skipWs();
    const ch = this.src[this.i];
    if (ch === '{') return this.parseTable();
    if (ch === '"' || ch === "'" || (ch === '[' && this.src[this.i + 1] === '[')) return this.parseString();
    if (ch === '-' || (ch >= '0' && ch <= '9')) return this.parseNumber();
    const ident = this.parseIdent();
    if (ident === 'true') return true;
    if (ident === 'false') return false;
    if (ident === 'nil') return null;
    return ident;
  }

  parseTable() {
    this.skipWs();
    if (this.src[this.i] !== '{') throw new Error(`Expected '{' at ${this.i}`);
    this.i += 1;
    const arr = [];
    const map = {};
    while (this.i < this.len) {
      this.skipWs();
      if (this.src[this.i] === '}') {
        this.i += 1;
        return { arr, map };
      }
      if (this.src[this.i] === '[' && this.src[this.i + 1] !== '[') {
        this.i += 1;
        this.skipWs();
        const k = this.parseValue();
        this.skipWs();
        if (this.src[this.i] === ']') this.i += 1;
        this.skipWs();
        if (this.src[this.i] === '=') this.i += 1;
        map[String(k)] = this.parseValue();
      } else {
        const save = this.i;
        if (/[A-Za-z_]/.test(this.src[this.i] ?? '')) {
          const ident = this.parseIdent();
          this.skipWs();
          if (this.src[this.i] === '=' && this.src[this.i + 1] !== '=') {
            this.i += 1;
            map[ident] = this.parseValue();
          } else {
            this.i = save;
            arr.push(this.parseValue());
          }
        } else {
          arr.push(this.parseValue());
        }
      }
      this.skipWs();
      if (this.src[this.i] === ',' || this.src[this.i] === ';') this.i += 1;
    }
    return { arr, map };
  }

  parseReturnTable() {
    const idx = this.src.indexOf('return');
    if (idx === -1) throw new Error('No return statement in Lua file');
    this.i = idx + 6;
    return this.parseTable();
  }
}

function parseItemBasesLua(src) {
  const out = {};
  const re = /itemBases\["([^"]+)"\]\s*=\s*\{/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const braceIdx = src.indexOf('{', m.index);
    const parser = new LuaParser(src);
    parser.i = braceIdx;
    const entry = parser.parseTable();
    out[entry.map.name || m[1]] = entry;
  }
  return out;
}

function isLuaTable(v) {
  return Boolean(v && typeof v === 'object' && 'arr' in v && 'map' in v);
}

function stripLuaTags(line) {
  return line.replace(/\{[^}]+\}/g, '').replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1').replace(/\s+/g, ' ').trim();
}

// PoB2 Data.lua applies nodeType after loading ModJewel and ModVeiled. Localize
// the stat body first so it can still match the ordinary client templates.
const radiusGrantPrefix = /^(?:(?:Small|Notable) Passive Skills in Radius also grant|范围内的(?:小型|核心)天赋(?:同时提供|还会赋予|还提供)|範圍內的(?:小型|核心)天賦(?:同時賦予|也會賦予))[：:]?\s*/i;

function applyRadiusGrant(mod, nodeType) {
  if (!/JewelRadius|AbyssModRadiusJewel/.test(mod.id) || (nodeType !== 1 && nodeType !== 2)) return;
  const small = nodeType === 1;
  const prefixes = {
    s: `${small ? 'Small' : 'Notable'} Passive Skills in Radius also grant `,
    sz: `范围内的${small ? '小型' : '核心'}天赋同时提供 `,
    stw: `範圍內的${small ? '小型' : '核心'}天賦同時賦予 `,
  };
  for (const [key, prefix] of Object.entries(prefixes)) {
    mod[key] = mod[key].map(line => prefix + line.replace(radiusGrantPrefix, ''));
  }
}

function loadJsonIfExists(p) {
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
}

/* ========================= Essence Trilingual Localization ========================= */

const ESSENCE_TIER_PREFIX = [
  ['Lesser Essence of ', '次级', '次級'],
  ['Greater Essence of ', '高阶', '高階'],
  ['Perfect Essence of ', '完美', '完美'],
  ['Essence of ', '', ''],
];

const ESSENCE_CORE_NAMES = {
  'the Body': ['肉体精髓', '肉體精髓'],
  'the Mind': ['心智精髓', '心智精髓'],
  Enhancement: ['强化精髓', '強化精髓'],
  Abrasion: ['磨砺精髓', '磨礪精髓'],
  Flames: ['烈焰精髓', '烈焰精髓'],
  Ice: ['寒冰精髓', '寒冰精髓'],
  Electricity: ['雷电精髓', '雷電精髓'],
  Ruin: ['毁灭精髓', '毀滅精髓'],
  Battle: ['战斗精髓', '戰鬥精髓'],
  Sorcery: ['巫术精髓', '巫術精髓'],
  Haste: ['急速精髓', '急速精髓'],
  'the Infinite': ['无限精髓', '無限精髓'],
  Seeking: ['索敌精髓', '索敵精髓'],
  Insulation: ['隔热精髓', '隔熱精髓'],
  Thawing: ['融冰精髓', '融冰精髓'],
  Grounding: ['接地精髓', '接地精髓'],
  Alacrity: ['迅捷精髓', '迅捷精髓'],
  Opulence: ['丰裕精髓', '豐裕精髓'],
  Command: ['统御精髓', '統御精髓'],
  Hysteria: ['狂妄精髓', '狂妄精髓'],
  Delirium: ['谵妄精髓', '譫妄精髓'],
  Horror: ['极恐精髓', '極恐精髓'],
  Insanity: ['错乱精髓', '錯亂精髓'],
  'the Abyss': ['深渊精髓', '深淵精髓'],
  'the Breach': ['裂隙精髓', '裂隙精髓'],
};

function translateEssenceName(en) {
  for (const [prefix, zhPre, twPre] of ESSENCE_TIER_PREFIX) {
    if (en.startsWith(prefix)) {
      const rest = en.slice(prefix.length);
      const hit = ESSENCE_CORE_NAMES[rest];
      if (hit) {
        return { zh: `${zhPre}${hit[0]}`, zhTw: `${twPre}${hit[1]}` };
      }
    }
  }
  return null;
}

const MISSING_BASE_CN_FALLBACK = {
  Ruby: ['红玉', '紅玉'],
  Emerald: ['翠绿碧云', '翠綠碧雲'],
  Sapphire: ['蓝玉', '藍玉'],
  Diamond: ['宝钻', '寶鑽'],
  'Time-Lost Ruby': ['失落的红玉', '時光消逝紅玉'],
  'Time-Lost Emerald': ['失落的翠绿', '時光消逝翠綠'],
  'Time-Lost Sapphire': ['失落的蓝玉', '時光消逝藍玉'],
  'Time-Lost Diamond': ['失落的宝钻', '時光消逝鑽石'],
  'Thawing Charm': ['融冰护符', '融冰護符'],
  'Staunching Charm': ['止血护符', '止血護符'],
  'Antidote Charm': ['解毒护符', '解毒護符'],
  'Dousing Charm': ['灭火护符', '滅火護符'],
  'Grounding Charm': ['接地护符', '接地護符'],
  'Stone Charm': ['磐石护符', '磐石護符'],
  'Silver Charm': ['真银护符', '真銀護符'],
  'Ruby Charm': ['红玉护符', '紅玉護符'],
  'Sapphire Charm': ['蓝玉护符', '藍玉護符'],
  'Topaz Charm': ['黄玉护符', '黃玉護符'],
  'Amethyst Charm': ['紫晶护符', '紫晶護符'],
  'Golden Charm': ['黄金护符', '黃金護符'],
  'Lesser Life Flask': ['次级生命药剂', '低階生命藥劑'],
  'Medium Life Flask': ['中型生命药剂', '中型生命藥劑'],
  'Greater Life Flask': ['良质生命药剂', '良質生命藥劑'],
  'Grand Life Flask': ['优质生命药剂', '優質生命藥劑'],
  'Giant Life Flask': ['巨型生命药剂', '巨型生命藥劑'],
  'Colossal Life Flask': ['高阶生命药剂', '高階生命藥劑'],
  'Gargantuan Life Flask': ['恢弘生命药剂', '巨大生命藥劑'],
  'Transcendent Life Flask': ['非凡生命药剂', '卓越生命藥劑'],
  'Ultimate Life Flask': ['终极生命药剂', '終極生命藥劑'],
  'Lesser Mana Flask': ['次级魔力药剂', '低階魔力藥劑'],
  'Medium Mana Flask': ['中型魔力药剂', '中型魔力藥劑'],
  'Greater Mana Flask': ['良质魔力药剂', '良質魔力藥劑'],
  'Grand Mana Flask': ['优质魔力药剂', '優質魔力藥劑'],
  'Giant Mana Flask': ['巨型魔力药剂', '巨型魔力藥劑'],
  'Colossal Mana Flask': ['高阶魔力药剂', '高階魔力藥劑'],
  'Gargantuan Mana Flask': ['恢弘魔力药剂', '巨大魔力藥劑'],
  'Transcendent Mana Flask': ['非凡魔力药剂', '卓越魔力藥劑'],
  'Ultimate Mana Flask': ['终极魔力药剂', '終極魔力藥劑'],
};

function resolveEssenceItemClass(rawType, subType, tags) {
  if (rawType === 'Staff' && subType === 'Warstaff') return 'Warstaff';
  if (rawType === 'Shield' && tags.includes('buckler')) return 'Buckler';
  if (rawType === 'Flask') {
    if (subType === 'Life') return 'Life Flask';
    if (subType === 'Mana') return 'Mana Flask';
  }
  return rawType;
}

function resolveDefaultRuneSockets(itemClass, implicitText) {
  if (typeof implicitText === 'string') {
    const m = implicitText.match(/Has (\d+) Sockets?/i);
    if (m) return Number(m[1]);
  }
  if (
    [
      'Body Armour',
      'Bow',
      'Crossbow',
      'Staff',
      'Warstaff',
      'Quarterstaff',
      'Trap',
      'TrapTool',
      'Two Hand Mace',
      'Two Hand Sword',
      'Two Hand Axe',
      'Talisman',
    ].includes(itemClass)
  ) {
    return 2;
  }
  if (
    [
      'Helmet',
      'Gloves',
      'Boots',
      'Shield',
      'Buckler',
      'Targe',
      'Crest Shield',
      'Tower Shield',
      'Focus',
      'One Hand Mace',
      'One Hand Sword',
      'One Hand Axe',
      'Sceptre',
      'Wand',
      'Spear',
      'Dagger',
      'Claw',
      'Flail',
    ].includes(itemClass)
  ) {
    return 1;
  }
  return 0;
}

/* ========================= Template Interpolation for Alloy Mods ========================= */

// Verified PoE 2 1.0 Verisium Alloy target-category spawn-weight rules.
// Upstream ModItem.lua leaves Alloy mods with `default = 0` because Alloys apply via
// Essences / EssenceMods / EssenceTargetItemCategories rather than natural rolling.
const ALLOY_CATEGORY_WK = {
  Ring: [['armour', 0], ['ring', 1000], ['default', 0]],
  Amulet: [['amulet', 1000], ['default', 0]],
  Belt: [['belt', 1000], ['default', 0]],
  Staff: [['staff', 1000], ['default', 0]],
  Wand: [['wand', 1000], ['default', 0]],
  Sceptre: [['sceptre', 1000], ['default', 0]],
  Gloves: [['gloves', 1000], ['default', 0]],
  BodyArmour: [['body_armour', 1000], ['default', 0]],
  Helmet: [['helmet', 1000], ['default', 0]],
  Boots: [['boots', 1000], ['default', 0]],
  Quiver: [['quiver', 1000], ['default', 0]],
  Bow: [['bow', 1000], ['default', 0]],
  Crossbow: [['crossbow', 1000], ['default', 0]],
  Quarterstaff: [['warstaff', 1000], ['quarterstaff', 1000], ['default', 0]],
  Spear: [['spear', 1000], ['default', 0]],
  Talisman: [['talisman', 1000], ['default', 0]],
  Maces: [['mace', 1000], ['one_hand_mace', 1000], ['two_hand_mace', 1000], ['default', 0]],
  Shield: [['shield', 1000], ['default', 0]],
  ShieldFocus: [['shield', 1000], ['focus', 1000], ['default', 0]],
  StaffWand: [['staff', 1000], ['wand', 1000], ['focus', 1000], ['default', 0]],
  StaffWandNoFocus: [['staff', 1000], ['wand', 1000], ['default', 0]],
  FocusWand: [['focus', 1000], ['wand', 1000], ['default', 0]],
  Caster: [['staff', 1000], ['wand', 1000], ['sceptre', 1000], ['default', 0]],
  Weapons: [['claw', 0], ['weapon', 1000], ['one_hand_sword', 1000], ['two_hand_sword', 1000], ['dagger', 1000], ['default', 0]],
  AllWeapons: [['claw', 0], ['weapon', 1000], ['staff', 1000], ['wand', 1000], ['sceptre', 1000], ['one_hand_sword', 1000], ['two_hand_sword', 1000], ['dagger', 1000], ['default', 0]],
  Armour: [['armour', 1000], ['default', 0]],
  Jewellery: [['armour', 0], ['ring', 1000], ['amulet', 1000], ['belt', 1000], ['default', 0]],
};

const ALLOY_MOD_CATEGORY = {
  AlloyAccuracyCritChanceHybrid1: 'Weapons',
  AlloyAilmentMagnitude1: 'Weapons',
  AlloyArchonDuration1: 'Helmet',
  AlloyAttackAreaOfEffect1: 'Gloves',
  AlloyAttackSpeedIfMissingWardRecently1: 'Gloves',
  AlloyAttackSpeedRing1: 'Ring',
  AlloyAttributeIncreasedLocalPhysicalDamageHybrid1: 'Weapons',
  AlloyBallistaLimit1: 'Crossbow',
  AlloyBellLimit1: 'Quarterstaff',
  AlloyCastSpeedDamageAsExtraColdHybrid1: 'Staff',
  AlloyCastSpeedDamageAsExtraColdHybridOneHand1: 'FocusWand',
  AlloyCastSpeedGloves1: 'Gloves',
  AlloyChanceToChain1: 'Quiver',
  AlloyDamageAsExtraFireTwoHandWhileMissingRunicWard1: 'Staff',
  AlloyDamageAsExtraFireWhileMissingRunicWard1: 'Wand',
  AlloyDamagingAilmentDuration1: 'Gloves',
  AlloyEffectOfResistanceMods1: 'Jewellery',
  AlloyEffectOfSocketedAugments1: 'AllWeapons',
  AlloyElementalPenetration1: 'Gloves',
  AlloyElementalSkillLimit1: 'Wand',
  AlloyExposureEffect1: 'StaffWand',
  AlloyLightningDamageIgnites1: 'Talisman',
  AlloyLocalWardIncreasePercent1: 'Armour',
  AlloyManaCostEfficiency1: 'Helmet',
  AlloyMarkEffect: 'Bow',
  AlloyMaximumElementalInfusions1: 'Caster',
  AlloyMaximumRunicWard1: 'Ring',
  AlloyMaximumRunicWardPercent1: 'Amulet',
  AlloyMaximumRunicWardWeapon1: 'AllWeapons',
  AlloyMeleeStrikeRange1: 'Spear',
  AlloyMinionDamagingAilmentMagnitude1: 'Sceptre',
  AlloyNaturesArchon1: 'Staff',
  AlloyPresenceAreaOfEffect1: 'BodyArmour',
  AlloyPuppeteerStacks1: 'Sceptre',
  AlloyRecoverRunicWardOnCharmUse1: 'Belt',
  AlloyReducedSlowPotency1: 'BodyArmour',
  AlloyRemnantPickupRange1: 'Gloves',
  AlloyRetainGlory1: 'Maces',
  AlloyRunicWardOnBlock1: 'Shield',
  AlloyRunicWardRechargeRate1: 'Belt',
  AlloySkillEffectDuration1: 'Boots',
  AlloySpellAreaOfEffect1: 'Helmet',
  AlloySpellLevelManaHybrid1: 'StaffWandNoFocus',
  AlloySpiritOnBoots1: 'Boots',
  AlloyTemporaryMinionSkillLimit1: 'Boots',
  AlloyTotemPlacementSpeed1: 'ShieldFocus',
};

function extractNumericTokens(enLine) {
  const tokens = [];
  const re = /\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)|[+-]?\d+(?:\.\d+)?/g;
  let m;
  while ((m = re.exec(enLine)) !== null) tokens.push(m[0]);
  return tokens;
}

function interpolateTradeTemplate(tmpl, enLine) {
  const clean = tmpl.replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1');
  const placeholders = clean.match(/#/g) ?? [];
  const tokens = extractNumericTokens(enLine);
  if (placeholders.length === 0) return clean;
  if (placeholders.length !== tokens.length) return null;
  let i = 0;
  return clean.replace(/([+-])?#/g, (_m, sign) => {
    let tok = tokens[i++] ?? '#';
    if (sign === '+' && tok.startsWith('+')) tok = tok.slice(1);
    if (sign === '-' && tok.startsWith('-')) tok = tok.slice(1);
    return (sign ?? '') + tok;
  });
}

function buildTradeHashMap(tradeStatsJson) {
  const out = new Map();
  for (const g of tradeStatsJson?.result ?? []) {
    for (const e of g.entries ?? []) {
      if (typeof e.id === 'string' && typeof e.text === 'string') {
        const m = e.id.match(/\.stat_(\d+)$/);
        if (m && !out.has(m[1])) out.set(m[1], e.text);
      }
    }
  }
  return out;
}

/* ========================= Craft Meta Catalog (Currencies, Omens, Weights) ========================= */

function buildCraftMetaPayload() {
  /**
   * Calibrated PoE 2 modifier family weights:
   * - `recomb_verified`: Reverse-engineered from official GGG server Recombinator success UI
   *   (Prohibited Library / Krakenbul dataset, cross-checked against PoE2DB & Craft of Exile).
   * - `tiersFromTop`: weight array indexed by `[T1 (highest lv), T2, T3, ...]`; last element repeats for lower tiers.
   */
  const familyWeights = {
    // Attributes & Resistances
    AllAttributes: { w: [800], c: 'recomb_verified' },
    AllResistances: { w: [800], c: 'recomb_verified' },
    ChaosResistance: { w: [250], c: 'recomb_verified' },
    FireAndChaosDamageResistance: { w: [250], c: 'recomb_verified' },
    ColdAndChaosDamageResistance: { w: [250], c: 'recomb_verified' },
    LightningAndChaosDamageResistance: { w: [250], c: 'recomb_verified' },
    MaximumFireResist: { w: [100, 200, 300], c: 'recomb_verified' },
    MaximumColdResist: { w: [100, 200, 300], c: 'recomb_verified' },
    MaximumLightningResistance: { w: [100, 200, 300], c: 'recomb_verified' },
    MaximumChaosResistance: { w: [100, 200, 300], c: 'recomb_verified' },
    MaximumElementalResistance: { w: [50, 100], c: 'recomb_verified' },

    // Spirit, % Life, % Mana, Rarity, Movement Speed
    BaseSpirit: { w: [400, 500], c: 'recomb_verified' },
    LocalIncreasedSpiritPercent: { w: [250, 500, 1000], c: 'recomb_verified' },
    LocalIncreasedSpiritAndMana: { w: [500, 1000], c: 'recomb_verified' },
    MaximumLifeIncreasePercent: { w: [300], c: 'recomb_verified' },
    MaximumManaIncreasePercent: { w: [300], c: 'recomb_verified' },
    DamageTakenGainedAsLife: { w: [500], c: 'recomb_verified' },
    DamageRemovedFromManaBeforeLife: { w: [500], c: 'recomb_verified' },
    ItemFoundRarityIncrease: { w: [500], c: 'recomb_verified' },
    ItemFoundRarityIncreasePrefix: { w: [500], c: 'recomb_verified' },
    MovementVelocity: { w: [100, 250, 500, 500, 1000], c: 'recomb_verified' },
    MovementVelocitySlowPotencyHybrid: { w: [250, 500], c: 'recomb_verified' },

    // Gem / Skill Levels (Scarce chase tiers)
    GlobalIncreaseSpellSkillGemLevel: { w: [100, 250, 500], c: 'recomb_verified' },
    GlobalIncreaseSpellSkillGemLevelWeapon: { w: [50, 100, 250, 500, 1000], c: 'recomb_verified' },
    GlobalIncreaseFireSpellSkillGemLevel: { w: [100, 250, 500], c: 'recomb_verified' },
    GlobalIncreaseFireSpellSkillGemLevelWeapon: { w: [50, 100, 250, 500, 1000], c: 'recomb_verified' },
    GlobalIncreaseColdSpellSkillGemLevel: { w: [100, 250, 500], c: 'recomb_verified' },
    GlobalIncreaseColdSpellSkillGemLevelWeapon: { w: [50, 100, 250, 500, 1000], c: 'recomb_verified' },
    GlobalIncreaseLightningSpellSkillGemLevel: { w: [100, 250, 500], c: 'recomb_verified' },
    GlobalIncreaseLightningSpellSkillGemLevelWeapon: { w: [50, 100, 250, 500, 1000], c: 'recomb_verified' },
    GlobalIncreaseChaosSpellSkillGemLevel: { w: [100, 250, 500], c: 'recomb_verified' },
    GlobalIncreaseChaosSpellSkillGemLevelWeapon: { w: [50, 100, 250, 500, 1000], c: 'recomb_verified' },
    GlobalIncreasePhysicalSpellSkillGemLevel: { w: [100, 250, 500], c: 'recomb_verified' },
    GlobalIncreasePhysicalSpellSkillGemLevelWeapon: { w: [50, 100, 250, 500, 1000], c: 'recomb_verified' },
    GlobalIncreaseMeleeSkillGemLevel: { w: [100, 250, 500], c: 'recomb_verified' },
    GlobalIncreaseMeleeSkillGemLevelWeapon: { w: [50, 100, 250, 500], c: 'recomb_verified' },
    GlobalIncreaseProjectileSkillGemLevel: { w: [100, 250, 500], c: 'recomb_verified' },
    GlobalIncreaseProjectileSkillGemLevelWeapon: { w: [50, 100, 250, 500, 1000], c: 'recomb_verified' },
    GlobalIncreaseMinionSpellSkillGemLevel: { w: [100, 250, 500], c: 'recomb_verified' },
    GlobalIncreaseMinionSpellSkillGemLevelWeapon: { w: [50, 100, 250, 500], c: 'recomb_verified' },
    GlobalIncreaseTrapSkillGemLevel: { w: [100, 250, 500], c: 'recomb_verified' },
    GlobalIncreaseTrapSkillGemLevelWeapon: { w: [50, 100, 250, 500], c: 'recomb_verified' },

    // Weapon Physical, Crit & Speed
    LocalPhysicalDamagePercent: { w: [50, 100, 250, 500, 1000], c: 'recomb_verified' },
    LocalIncreasedPhysicalDamagePercentAndAccuracyRating: { w: [100, 250, 500, 1000], c: 'recomb_verified' },
    LocalPhysicalDamage: { w: [250, 500, 750, 1000], c: 'recomb_verified' },
    LocalIncreasedAttackSpeed: { w: [250, 500, 750, 1000], c: 'recomb_verified' },
    IncreasedAttackSpeed: { w: [250, 500, 1000], c: 'recomb_verified' },
    IncreasedCastSpeed: { w: [250, 500, 750, 1000], c: 'recomb_verified' },
    AttackAndCastSpeed: { w: [250, 500], c: 'recomb_verified' },
    LocalBaseCriticalStrikeChance: { w: [125, 250, 500, 1000], c: 'recomb_verified' },
    LocalCriticalStrikeMultiplier: { w: [125, 250, 500, 1000], c: 'recomb_verified' },
    CriticalStrikeChance: { w: [125, 250, 500, 1000], c: 'recomb_verified' },
    CriticalStrikeMultiplier: { w: [125, 250, 500, 1000], c: 'recomb_verified' },
    SpellCriticalStrikeChance: { w: [125, 250, 500, 1000], c: 'recomb_verified' },
    SpellCriticalStrikeMultiplier: { w: [125, 250, 500, 1000], c: 'recomb_verified' },
    AttackCriticalStrikeChance: { w: [125, 250, 500, 1000], c: 'recomb_verified' },
    AttackCriticalStrikeMultiplier: { w: [125, 250, 500, 1000], c: 'recomb_verified' },
    IncreasedAccuracy: { w: [400, 800], c: 'recomb_verified' },
    DamageasExtraFire: { w: [250, 500], c: 'recomb_verified' },
    DamageasExtraCold: { w: [250, 500], c: 'recomb_verified' },
    DamageasExtraLightning: { w: [250, 500], c: 'recomb_verified' },
    DamageasExtraPhysical: { w: [250, 500], c: 'recomb_verified' },
  };

  const currencies = [
    {
      id: 'OrbofTransmutation',
      tier: 'normal',
      operation: 'transmute',
      minLevel: 0,
      en: 'Orb of Transmutation',
      zh: '蜕变石',
      zhTw: '蛻變石',
      descEn: 'Upgrades a Normal item to a Magic item with 1 random modifier.',
      descZh: '将一件普通物品升级为具有 1 条随机词缀的魔法物品。',
      descZhTw: '將一件普通物品升級為具有 1 條隨機詞綴的魔法物品。',
    },
    {
      id: 'GreaterOrbofTransmutation',
      tier: 'greater',
      operation: 'transmute',
      minLevel: 44,
      en: 'Greater Orb of Transmutation',
      zh: '高阶蜕变石',
      zhTw: '高階蛻變石',
      descEn: 'Upgrades a Normal item to a Magic item with 1 modifier (Minimum Modifier Level: 44).',
      descZh: '将普通物品升级为具有 1 条词缀的魔法物品（最低词缀等级：44）。',
      descZhTw: '將普通物品升級為具有 1 條詞綴的魔法物品（最低詞綴等級：44）。',
    },
    {
      id: 'PerfectOrbofTransmutation',
      tier: 'perfect',
      operation: 'transmute',
      minLevel: 70,
      en: 'Perfect Orb of Transmutation',
      zh: '完美蜕变石',
      zhTw: '完美蛻變石',
      descEn: 'Upgrades a Normal item to a Magic item with 1 modifier (Minimum Modifier Level: 70).',
      descZh: '将普通物品升级为具有 1 条词缀的魔法物品（最低词缀等级：70）。',
      descZhTw: '將普通物品升級為具有 1 條詞綴的魔法物品（最低詞綴等級：70）。',
    },
    {
      id: 'OrbofAugmentation',
      tier: 'normal',
      operation: 'augment',
      minLevel: 0,
      en: 'Orb of Augmentation',
      zh: '增幅石',
      zhTw: '增幅石',
      descEn: 'Augments a Magic item with 1 new random modifier.',
      descZh: '为一件魔法物品随机添加 1 条新词缀。',
      descZhTw: '為一件魔法物品隨機添加 1 條新詞綴。',
    },
    {
      id: 'GreaterOrbofAugmentation',
      tier: 'greater',
      operation: 'augment',
      minLevel: 44,
      en: 'Greater Orb of Augmentation',
      zh: '高阶增幅石',
      zhTw: '高階增幅石',
      descEn: 'Augments a Magic item with 1 new modifier (Minimum Modifier Level: 44).',
      descZh: '为魔法物品随机添加 1 条新词缀（最低词缀等级：44）。',
      descZhTw: '為魔法物品隨機添加 1 條新詞綴（最低詞綴等級：44）。',
    },
    {
      id: 'PerfectOrbofAugmentation',
      tier: 'perfect',
      operation: 'augment',
      minLevel: 70,
      en: 'Perfect Orb of Augmentation',
      zh: '完美增幅石',
      zhTw: '完美增幅石',
      descEn: 'Augments a Magic item with 1 new modifier (Minimum Modifier Level: 70).',
      descZh: '为魔法物品随机添加 1 条新词缀（最低词缀等级：70）。',
      descZhTw: '為魔法物品隨機添加 1 條新詞綴（最低詞綴等級：70）。',
    },
    {
      id: 'RegalOrb',
      tier: 'normal',
      operation: 'regal',
      minLevel: 0,
      en: 'Regal Orb',
      zh: '富豪石',
      zhTw: '富豪石',
      descEn: 'Upgrades a Magic item to a Rare item, adding 1 random modifier.',
      descZh: '将魔法物品升级为稀有物品，并随机添加 1 条新词缀。',
      descZhTw: '將魔法物品升級為稀有物品，並隨機添加 1 條新詞綴。',
    },
    {
      id: 'GreaterRegalOrb',
      tier: 'greater',
      operation: 'regal',
      minLevel: 35,
      en: 'Greater Regal Orb',
      zh: '高阶富豪石',
      zhTw: '高階富豪石',
      descEn: 'Upgrades a Magic item to a Rare item, adding 1 modifier (Minimum Modifier Level: 35).',
      descZh: '将魔法物品升级为稀有物品并添加 1 条词缀（最低词缀等级：35）。',
      descZhTw: '將魔法物品升級為稀有物品並添加 1 條詞綴（最低詞綴等級：35）。',
    },
    {
      id: 'PerfectRegalOrb',
      tier: 'perfect',
      operation: 'regal',
      minLevel: 50,
      en: 'Perfect Regal Orb',
      zh: '完美富豪石',
      zhTw: '完美富豪石',
      descEn: 'Upgrades a Magic item to a Rare item, adding 1 modifier (Minimum Modifier Level: 50).',
      descZh: '将魔法物品升级为稀有物品并添加 1 条词缀（最低词缀等级：50）。',
      descZhTw: '將魔法物品升級為稀有物品並添加 1 條詞綴（最低詞綴等級：50）。',
    },
    {
      id: 'ExaltedOrb',
      tier: 'normal',
      operation: 'exalt',
      minLevel: 0,
      en: 'Exalted Orb',
      zh: '崇高石',
      zhTw: '崇高石',
      descEn: 'Augments a Rare item with 1 new random modifier.',
      descZh: '为一件稀有物品随机添加 1 条新词缀。',
      descZhTw: '為一件稀有物品隨機添加 1 條新詞綴。',
    },
    {
      id: 'GreaterExaltedOrb',
      tier: 'greater',
      operation: 'exalt',
      minLevel: 35,
      en: 'Greater Exalted Orb',
      zh: '高阶崇高石',
      zhTw: '高階崇高石',
      descEn: 'Augments a Rare item with 1 new modifier (Minimum Modifier Level: 35).',
      descZh: '为稀有物品随机添加 1 条新词缀（最低词缀等级：35）。',
      descZhTw: '為稀有物品隨機添加 1 條新詞綴（最低詞綴等級：35）。',
    },
    {
      id: 'PerfectExaltedOrb',
      tier: 'perfect',
      operation: 'exalt',
      minLevel: 50,
      en: 'Perfect Exalted Orb',
      zh: '完美崇高石',
      zhTw: '完美崇高石',
      descEn: 'Augments a Rare item with 1 new modifier (Minimum Modifier Level: 50).',
      descZh: '为稀有物品随机添加 1 条新词缀（最低词缀等级：50）。',
      descZhTw: '為稀有物品隨機添加 1 條新詞綴（最低詞綴等級：50）。',
    },
    {
      id: 'ChaosOrb',
      tier: 'normal',
      operation: 'chaos',
      minLevel: 0,
      en: 'Chaos Orb',
      zh: '混沌石',
      zhTw: '混沌石',
      descEn: 'Removes 1 random non-fractured modifier and adds 1 new random modifier on a Rare item.',
      descZh: '随机移除稀有物品上的 1 条非分裂词缀，并随机添加 1 条新词缀。',
      descZhTw: '隨機移除稀有物品上的 1 條非分裂詞綴，並隨機添加 1 條新詞綴。',
    },
    {
      id: 'GreaterChaosOrb',
      tier: 'greater',
      operation: 'chaos',
      minLevel: 35,
      en: 'Greater Chaos Orb',
      zh: '高阶混沌石',
      zhTw: '高階混沌石',
      descEn: 'Removes 1 random modifier and adds 1 new modifier on a Rare item (Minimum Modifier Level: 35).',
      descZh: '移除稀有物品 1 条随机词缀并添加 1 条新词缀（最低词缀等级：35）。',
      descZhTw: '移除稀有物品 1 條隨機詞綴並添加 1 條新詞綴（最低詞綴等級：35）。',
    },
    {
      id: 'PerfectChaosOrb',
      tier: 'perfect',
      operation: 'chaos',
      minLevel: 50,
      en: 'Perfect Chaos Orb',
      zh: '完美混沌石',
      zhTw: '完美混沌石',
      descEn: 'Removes 1 random modifier and adds 1 new modifier on a Rare item (Minimum Modifier Level: 50).',
      descZh: '移除稀有物品 1 条随机词缀并添加 1 条新词缀（最低词缀等级：50）。',
      descZhTw: '移除稀有物品 1 條隨機詞綴並添加 1 條新詞綴（最低詞綴等級：50）。',
    },
    {
      id: 'OrbofAlchemy',
      tier: 'normal',
      operation: 'alchemy',
      minLevel: 0,
      en: 'Orb of Alchemy',
      zh: '点金石',
      zhTw: '點金石',
      descEn: 'Upgrades a Normal item to a Rare item with 4 random modifiers.',
      descZh: '将一件普通物品升级为具有 4 条随机词缀的稀有物品。',
      descZhTw: '將一件普通物品升級為具有 4 條隨機詞綴的稀有物品。',
    },
    {
      id: 'OrbofAnnulment',
      tier: 'normal',
      operation: 'annul',
      minLevel: 0,
      en: 'Orb of Annulment',
      zh: '剥离石',
      zhTw: '剝離石',
      descEn: 'Removes 1 random non-fractured modifier from a Magic or Rare item.',
      descZh: '从魔法或稀有物品上随机移除 1 条非分裂词缀。',
      descZhTw: '從魔法或稀有物品上隨機移除 1 條非分裂詞綴。',
    },
    {
      id: 'DivineOrb',
      tier: 'normal',
      operation: 'divine',
      minLevel: 0,
      en: 'Divine Orb',
      zh: '神圣石',
      zhTw: '神聖石',
      descEn: 'Randomises the numeric values of explicit non-fractured modifiers within their current tiers.',
      descZh: '在当前词缀阶级范围内随机重置所有非分裂外延词缀的数值。',
      descZhTw: '在當前詞綴階級範圍內隨機重置所有非分裂外延詞綴的數值。',
    },
    {
      id: 'FracturingOrb',
      tier: 'special',
      operation: 'fracture',
      minLevel: 0,
      en: 'Fracturing Orb',
      zh: '破裂石',
      zhTw: '破裂石',
      descEn: 'Fractures 1 random modifier on a Rare item with at least 4 modifiers, locking it permanently.',
      descZh: '随机分裂一件拥有至少 4 条词缀的稀有物品上的 1 条词缀，将其永久锁定。',
      descZhTw: '隨機分裂一件擁有至少 4 條詞綴的稀有物品上的 1 條詞綴，將其永久鎖定。',
    },
    {
      id: 'ArtificersOrb',
      tier: 'utility',
      operation: 'socket',
      minLevel: 0,
      en: "Artificer's Orb",
      zh: '工匠石',
      zhTw: '工匠石',
      descEn: 'Adds 1 rune/augment socket to weapons or armour up to its socket limit.',
      descZh: '为武器或护甲增加 1 个镶嵌孔（不超过底材孔数上限）。',
      descZhTw: '為武器或護甲增加 1 個鑲嵌孔（不超過基底孔數上限）。',
    },
  ];

  const omens = [
    {
      id: 'OmenofSinistralExaltation',
      group: 'equipment',
      operation: 'exalt',
      exclusiveGroup: 'exalt-side',
      addSide: 'P',
      en: 'Omen of Sinistral Exaltation',
      zh: '左旋崇高之兆',
      zhTw: '左旋崇高之兆',
      descEn: 'Your next Exalted Orb will add only Prefix modifiers.',
      descZh: '你的下一个崇高石只会添加前缀词缀。',
      descZhTw: '你的下一個崇高石只會添加前綴詞綴。',
    },
    {
      id: 'OmenofDextralExaltation',
      group: 'equipment',
      operation: 'exalt',
      exclusiveGroup: 'exalt-side',
      addSide: 'S',
      en: 'Omen of Dextral Exaltation',
      zh: '右旋崇高之兆',
      zhTw: '右旋崇高之兆',
      descEn: 'Your next Exalted Orb will add only Suffix modifiers.',
      descZh: '你的下一个崇高石只会添加后缀词缀。',
      descZhTw: '你的下一個崇高石只會添加後綴詞綴。',
    },
    {
      id: 'OmenofGreaterExaltation',
      group: 'equipment',
      operation: 'exalt',
      exclusiveGroup: 'exalt-count',
      addCount: 2,
      en: 'Omen of Greater Exaltation',
      zh: '强效崇高之兆',
      zhTw: '強效崇高之兆',
      descEn: 'Your next Exalted Orb will add 2 random modifiers.',
      descZh: '你的下一个崇高石会连续添加 2 条随机词缀。',
      descZhTw: '你的下一個崇高石會連續添加 2 條隨機詞綴。',
    },
    {
      id: 'OmenofCatalysingExaltation',
      group: 'equipment',
      operation: 'exalt',
      exclusiveGroup: 'exalt-weighting',
      catalystWeightPerPct: 0.1,
      en: 'Omen of Catalysing Exaltation',
      zh: '催化崇高之兆',
      zhTw: '催化崇高之兆',
      descEn: 'Consumes Catalyst Quality on Rings/Amulets; +10% matching tag weight per 1% Quality.',
      descZh: '消耗戒指或项链上的催化剂品质，每 1% 品质使匹配标签词缀权重提高 10%。',
      descZhTw: '消耗戒指或項鍊上的催化劑品質，每 1% 品質使匹配標籤詞綴權重提高 10%。',
    },
    {
      id: 'OmenofWhittling',
      group: 'equipment',
      operation: 'chaos',
      exclusiveGroup: 'chaos-level',
      removeLowestLevel: true,
      en: 'Omen of Whittling',
      zh: '削切之兆',
      zhTw: '削切之兆',
      descEn: 'Your next Chaos Orb will remove the lowest-level removable modifier.',
      descZh: '你的下一个混沌石会移除需求等级最低的可移除词缀。',
      descZhTw: '你的下一個混沌石會移除需求等級最低的可移除詞綴。',
    },
    {
      id: 'OmenofSinistralErasure',
      group: 'equipment',
      operation: 'chaos',
      exclusiveGroup: 'chaos-side',
      removeSide: 'P',
      en: 'Omen of Sinistral Erasure',
      zh: '左旋消抹之兆',
      zhTw: '左旋消抹之兆',
      descEn: 'Your next Chaos Orb will remove only Prefix modifiers.',
      descZh: '你的下一个混沌石只会移除前缀词缀。',
      descZhTw: '你的下一個混沌石只會移除前綴詞綴。',
    },
    {
      id: 'OmenofDextralErasure',
      group: 'equipment',
      operation: 'chaos',
      exclusiveGroup: 'chaos-side',
      removeSide: 'S',
      en: 'Omen of Dextral Erasure',
      zh: '右旋消抹之兆',
      zhTw: '右旋消抹之兆',
      descEn: 'Your next Chaos Orb will remove only Suffix modifiers.',
      descZh: '你的下一个混沌石只会移除后缀词缀。',
      descZhTw: '你的下一個混沌石只會移除後綴詞綴。',
    },
    {
      id: 'OmenofSinistralAnnulment',
      group: 'equipment',
      operation: 'annul',
      exclusiveGroup: 'annul-side',
      removeSide: 'P',
      en: 'Omen of Sinistral Annulment',
      zh: '左旋剥离之兆',
      zhTw: '左旋剝離之兆',
      descEn: 'Your next Orb of Annulment will remove only Prefix modifiers.',
      descZh: '你的下一个剥离石只会移除前缀词缀。',
      descZhTw: '你的下一個剝離石只會移除前綴詞綴。',
    },
    {
      id: 'OmenofDextralAnnulment',
      group: 'equipment',
      operation: 'annul',
      exclusiveGroup: 'annul-side',
      removeSide: 'S',
      en: 'Omen of Dextral Annulment',
      zh: '右旋剥离之兆',
      zhTw: '右旋剝離之兆',
      descEn: 'Your next Orb of Annulment will remove only Suffix modifiers.',
      descZh: '你的下一个剥离石只会移除后缀词缀。',
      descZhTw: '你的下一個剝離石只會移除後綴詞綴。',
    },
    {
      id: 'OmenofLight',
      group: 'abyss',
      operation: 'annul',
      exclusiveGroup: 'annul-source',
      desecratedOnly: true,
      en: 'Omen of Light',
      zh: '光明之兆',
      zhTw: '光明之兆',
      descEn: 'Your next Orb of Annulment will remove only Desecrated modifiers.',
      descZh: '你的下一个剥离石只会移除亵渎（深渊）词缀。',
      descZhTw: '你的下一個剝離石只會移除褻瀆（深淵）詞綴。',
    },
    {
      id: 'OmenofSinistralCrystallisation',
      group: 'equipment',
      operation: 'perfect_essence',
      exclusiveGroup: 'crystallisation-side',
      removeSide: 'P',
      en: 'Omen of Sinistral Crystallisation',
      zh: '左旋结晶之兆',
      zhTw: '左旋結晶之兆',
      descEn: 'Your next Perfect or Corrupted Essence will remove only Prefix modifiers.',
      descZh: '你的下一个完美或腐化精髓只会移除前缀词缀。',
      descZhTw: '你的下一個完美或腐化精髓只會移除前綴詞綴。',
    },
    {
      id: 'OmenofDextralCrystallisation',
      group: 'equipment',
      operation: 'perfect_essence',
      exclusiveGroup: 'crystallisation-side',
      removeSide: 'S',
      en: 'Omen of Dextral Crystallisation',
      zh: '右旋结晶之兆',
      zhTw: '右旋結晶之兆',
      descEn: 'Your next Perfect or Corrupted Essence will remove only Suffix modifiers.',
      descZh: '你的下一个完美或腐化精髓只会移除后缀词缀。',
      descZhTw: '你的下一個完美或腐化精髓只會移除後綴詞綴。',
    },
    {
      id: 'OmenofSinistralNecromancy',
      group: 'abyss',
      operation: 'desecrate',
      exclusiveGroup: 'desecration-side',
      addSide: 'P',
      en: 'Omen of Sinistral Necromancy',
      zh: '左旋死灵术之兆',
      zhTw: '左旋死靈術之兆',
      descEn: 'Your next Desecration attempt will add only a Prefix modifier.',
      descZh: '你的下一次亵渎只会添加前缀词缀。',
      descZhTw: '你的下一次褻瀆只會添加前綴詞綴。',
    },
    {
      id: 'OmenofDextralNecromancy',
      group: 'abyss',
      operation: 'desecrate',
      exclusiveGroup: 'desecration-side',
      addSide: 'S',
      en: 'Omen of Dextral Necromancy',
      zh: '右旋死灵术之兆',
      zhTw: '右旋死靈術之兆',
      descEn: 'Your next Desecration attempt will add only a Suffix modifier.',
      descZh: '你的下一次亵渎只会添加后缀词缀。',
      descZhTw: '你的下一次褻瀆只會添加後綴詞綴。',
    },
    {
      id: 'OmenofAbyssalEchoes',
      group: 'abyss',
      operation: 'reveal',
      exclusiveGroup: 'reveal-reroll',
      revealRerolls: 1,
      en: 'Omen of Abyssal Echoes',
      zh: '深渊回响之兆',
      zhTw: '深淵迴響之兆',
      descEn: 'When revealing a Desecrated modifier at the Well of Souls, you may reroll the 3 choices once.',
      descZh: '下次揭露亵渎词缀时，可以重新抽取一次三选一候选。',
      descZhTw: '下次揭露褻瀆詞綴時，可以重新抽取一次三選一候選。',
    },
    {
      id: 'OmenoftheLiege',
      group: 'abyss',
      operation: 'desecrate',
      exclusiveGroup: 'desecration-source',
      desecrationTag: 'amanamu_mod',
      targetGroups: ['weapon', 'accessory'],
      en: 'Omen of the Liege',
      zh: '封君之兆',
      zhTw: '封君之兆',
      descEn: 'Weapon or Jewellery Desecration guarantees an Amanamu modifier.',
      descZh: '武器或饰品的下一次亵渎必定获得阿曼娜姆词缀。',
      descZhTw: '武器或飾品的下一次褻瀆必定獲得阿曼娜姆詞綴。',
    },
    {
      id: 'OmenoftheSovereign',
      group: 'abyss',
      operation: 'desecrate',
      exclusiveGroup: 'desecration-source',
      desecrationTag: 'ulaman_mod',
      targetGroups: ['weapon', 'accessory'],
      en: 'Omen of the Sovereign',
      zh: '主宰之兆',
      zhTw: '主宰之兆',
      descEn: 'Weapon or Jewellery Desecration guarantees an Ulaman modifier.',
      descZh: '武器或饰品的下一次亵渎必定获得乌拉曼词缀。',
      descZhTw: '武器或飾品的下一次褻瀆必定獲得烏拉曼詞綴。',
    },
    {
      id: 'OmenoftheBlackblooded',
      group: 'abyss',
      operation: 'desecrate',
      exclusiveGroup: 'desecration-source',
      desecrationTag: 'kurgal_mod',
      targetGroups: ['weapon', 'accessory'],
      en: 'Omen of the Blackblooded',
      zh: '黑血之兆',
      zhTw: '黑血之兆',
      descEn: 'Weapon or Jewellery Desecration guarantees a Kurgal modifier.',
      descZh: '武器或饰品的下一次亵渎必定获得古加尔词缀。',
      descZhTw: '武器或飾品的下一次褻瀆必定獲得古加爾詞綴。',
    },
    {
      id: 'OmenofHomogenisingExaltation',
      group: 'equipment',
      operation: 'exalt',
      exclusiveGroup: 'exalt-homogenising',
      homogenising: true,
      legacy: true,
      en: 'Omen of Homogenising Exaltation (Legacy)',
      zh: '同质崇高之兆（标准服遗产）',
      zhTw: '同質崇高之兆（標準服遺產）',
      descEn: 'Legacy Standard Omen: Next Exalted Orb adds a modifier sharing a tag with an existing modifier.',
      descZh: '标准服遗产预兆：下一个崇高石只会添加与现有词缀拥有相同标签的词缀。',
      descZhTw: '標準服遺產預兆：下一個崇高石只會添加與現有詞綴擁有相同標籤的詞綴。',
    },
    {
      id: 'OmenofHomogenisingCoronation',
      group: 'equipment',
      operation: 'regal',
      exclusiveGroup: 'regal-homogenising',
      homogenising: true,
      legacy: true,
      en: 'Omen of Homogenising Coronation (Legacy)',
      zh: '同质加冕之兆（标准服遗产）',
      zhTw: '同質加冕之兆（標準服遺產）',
      descEn: 'Legacy Standard Omen: Next Regal Orb adds a modifier sharing a tag with an existing modifier.',
      descZh: '标准服遗产预兆：下一个富豪石只会添加与现有词缀拥有相同标签的词缀。',
      descZhTw: '標準服遺產預兆：下一個富豪石只會添加與現有詞綴擁有相同標籤的詞綴。',
    },
  ];

  const bones = [
    {
      id: 'GnawedJawbone',
      targetGroup: 'weapon',
      minLevel: 0,
      maxItemLevel: 64,
      en: 'Gnawed Jawbone',
      zh: '啃噬颚骨',
      zhTw: '啃噬顎骨',
      descEn: 'Desecrates a Weapon or Quiver (up to Item Level 64), adding an unrevealed Abyss modifier.',
      descZh: '亵渎一件武器或箭袋（最高物等 64），添加一条待揭露的深渊词缀。',
      descZhTw: '褻瀆一件武器或箭袋（最高物等 64），添加一條待揭露的深淵詞綴。',
    },
    {
      id: 'PreservedJawbone',
      targetGroup: 'weapon',
      minLevel: 0,
      en: 'Preserved Jawbone',
      zh: '完好颚骨',
      zhTw: '完好顎骨',
      descEn: 'Desecrates a Weapon or Quiver, adding an unrevealed Abyss modifier.',
      descZh: '亵渎一件武器或箭袋，添加一条待揭露的深渊词缀。',
      descZhTw: '褻瀆一件武器或箭袋，添加一條待揭露的深淵詞綴。',
    },
    {
      id: 'AncientJawbone',
      targetGroup: 'weapon',
      minLevel: 40,
      en: 'Ancient Jawbone',
      zh: '远古颚骨',
      zhTw: '遠古顎骨',
      descEn: 'Desecrates a Weapon or Quiver (Minimum Modifier Level: 40).',
      descZh: '亵渎一件武器或箭袋（最低词缀等级：40）。',
      descZhTw: '褻瀆一件武器或箭袋（最低詞綴等級：40）。',
    },
    {
      id: 'GnawedRib',
      targetGroup: 'armour',
      minLevel: 0,
      maxItemLevel: 64,
      en: 'Gnawed Rib',
      zh: '啃噬肋骨',
      zhTw: '啃噬肋骨',
      descEn: 'Desecrates Armour, Shield, Buckler or Focus (up to Item Level 64).',
      descZh: '亵渎一件护甲、盾牌、轻盾或法器（最高物等 64）。',
      descZhTw: '褻瀆一件護甲、盾牌、輕盾或法器（最高物等 64）。',
    },
    {
      id: 'PreservedRib',
      targetGroup: 'armour',
      minLevel: 0,
      en: 'Preserved Rib',
      zh: '完好肋骨',
      zhTw: '完好肋骨',
      descEn: 'Desecrates Armour, Shield, Buckler or Focus, adding an unrevealed Abyss modifier.',
      descZh: '亵渎一件护甲、盾牌、轻盾或法器，添加一条待揭露的深渊词缀。',
      descZhTw: '褻瀆一件護甲、盾牌、輕盾或法器，添加一條待揭露的深淵詞綴。',
    },
    {
      id: 'AncientRib',
      targetGroup: 'armour',
      minLevel: 40,
      en: 'Ancient Rib',
      zh: '远古肋骨',
      zhTw: '遠古肋骨',
      descEn: 'Desecrates Armour, Shield, Buckler or Focus (Minimum Modifier Level: 40).',
      descZh: '亵渎一件护甲、盾牌、轻盾或法器（最低词缀等级：40）。',
      descZhTw: '褻瀆一件護甲、盾牌、輕盾或法器（最低詞綴等級：40）。',
    },
    {
      id: 'GnawedCollarbone',
      targetGroup: 'accessory',
      minLevel: 0,
      maxItemLevel: 64,
      en: 'Gnawed Collarbone',
      zh: '啃噬锁骨',
      zhTw: '啃噬鎖骨',
      descEn: 'Desecrates a Ring, Amulet or Belt (up to Item Level 64).',
      descZh: '亵渎一件戒指、项链或腰带（最高物等 64）。',
      descZhTw: '褻瀆一件戒指、項鍊或腰帶（最高物等 64）。',
    },
    {
      id: 'PreservedCollarbone',
      targetGroup: 'accessory',
      minLevel: 0,
      en: 'Preserved Collarbone',
      zh: '完好锁骨',
      zhTw: '完好鎖骨',
      descEn: 'Desecrates a Ring, Amulet or Belt, adding an unrevealed Abyss modifier.',
      descZh: '亵渎一件戒指、项链或腰带，添加一条待揭露的深渊词缀。',
      descZhTw: '褻瀆一件戒指、項鍊或腰帶，添加一條待揭露的深淵詞綴。',
    },
    {
      id: 'AncientCollarbone',
      targetGroup: 'accessory',
      minLevel: 40,
      en: 'Ancient Collarbone',
      zh: '远古锁骨',
      zhTw: '遠古鎖骨',
      descEn: 'Desecrates a Ring, Amulet or Belt (Minimum Modifier Level: 40).',
      descZh: '亵渎一件戒指、项链或腰带（最低词缀等级：40）。',
      descZhTw: '褻瀆一件戒指、項鍊或腰帶（最低詞綴等級：40）。',
    },
    {
      id: 'PreservedCranium',
      targetGroup: 'jewel',
      minLevel: 0,
      en: 'Preserved Cranium',
      zh: '完好颅骨',
      zhTw: '完好顱骨',
      descEn: 'Desecrates a Jewel, adding an unrevealed Abyss modifier.',
      descZh: '亵渎一颗珠宝，添加一条待揭露的深渊词缀。',
      descZhTw: '褻瀆一顆珠寶，添加一條待揭露的深淵詞綴。',
    },
  ];

  const catalysts = [
    { id: 'FleshCatalyst', qualityTag: 'life', matchTags: ['life'], en: 'Flesh Catalyst', zh: '血肉催化剂', zhTw: '血肉催化劑' },
    { id: 'NeuralCatalyst', qualityTag: 'mana', matchTags: ['mana'], en: 'Neural Catalyst', zh: '神经催化剂', zhTw: '神經催化劑' },
    { id: 'CarapaceCatalyst', qualityTag: 'defences', matchTags: ['defences', 'armour', 'evasion', 'energy_shield'], en: 'Carapace Catalyst', zh: '甲壳催化剂', zhTw: '甲殼催化劑' },
    { id: 'UulNetolsCatalyst', qualityTag: 'physical', matchTags: ['physical', 'physical_damage'], en: "Uul-Netol's Catalyst", zh: '乌尔尼多催化剂', zhTw: '烏爾尼多催化劑' },
    { id: 'XophsCatalyst', qualityTag: 'fire', matchTags: ['fire', 'fire_damage', 'fire_resistance'], en: "Xoph's Catalyst", zh: '索伏催化剂', zhTw: '索伏催化劑' },
    { id: 'TulsCatalyst', qualityTag: 'cold', matchTags: ['cold', 'cold_damage', 'cold_resistance'], en: "Tul's Catalyst", zh: '托沃催化剂', zhTw: '托沃催化劑' },
    { id: 'EshsCatalyst', qualityTag: 'lightning', matchTags: ['lightning', 'lightning_damage', 'lightning_resistance'], en: "Esh's Catalyst", zh: '艾许催化剂', zhTw: '艾許催化劑' },
    { id: 'ChayulasCatalyst', qualityTag: 'chaos', matchTags: ['chaos', 'chaos_damage', 'chaos_resistance'], en: "Chayula's Catalyst", zh: '夏乌拉催化剂', zhTw: '夏烏拉催化劑' },
    { id: 'ReaverCatalyst', qualityTag: 'attack', matchTags: ['attack'], en: 'Reaver Catalyst', zh: '掠夺催化剂', zhTw: '掠奪催化劑' },
    { id: 'SibilantCatalyst', qualityTag: 'caster', matchTags: ['caster'], en: 'Sibilant Catalyst', zh: '嘶鸣催化剂', zhTw: '嘶鳴催化劑' },
    { id: 'SkitteringCatalyst', qualityTag: 'speed', matchTags: ['speed', 'caster_speed'], en: 'Skittering Catalyst', zh: '疾掠催化剂', zhTw: '疾掠催化劑' },
    { id: 'AdaptiveCatalyst', qualityTag: 'attribute', matchTags: ['attribute'], en: 'Adaptive Catalyst', zh: '适应催化剂', zhTw: '適應催化劑' },
    { id: 'NecroticCatalyst', qualityTag: 'minion', matchTags: ['minion'], en: 'Necrotic Catalyst', zh: '死灵催化剂', zhTw: '死靈催化劑' },
  ];

  const fluxes = [
    {
      id: 'BlazingFlux',
      targetResist: 'fire',
      en: 'Blazing Flux',
      zh: '烈焰溶剂',
      zhTw: '烈焰溶劑',
      descEn: 'Transforms Cold or Lightning Resistance explicit modifiers into equivalent-tier Fire Resistance.',
      descZh: '将物品上的冰霜或闪电抗性外延词缀转换为同阶级的火焰抗性词缀。',
      descZhTw: '將物品上的冰冷或閃電抗性外延詞綴轉換為同階級的火焰抗性詞綴。',
    },
    {
      id: 'ChillingFlux',
      targetResist: 'cold',
      en: 'Chilling Flux',
      zh: '冰冷溶剂',
      zhTw: '冰冷溶劑',
      descEn: 'Transforms Fire or Lightning Resistance explicit modifiers into equivalent-tier Cold Resistance.',
      descZh: '将物品上的火焰或闪电抗性外延词缀转换为同阶级的冰霜抗性词缀。',
      descZhTw: '將物品上的火焰或閃電抗性外延詞綴轉換為同階級的冰冷抗性詞綴。',
    },
    {
      id: 'CracklingFlux',
      targetResist: 'lightning',
      en: 'Crackling Flux',
      zh: '雷鸣溶剂',
      zhTw: '雷鳴溶劑',
      descEn: 'Transforms Fire or Cold Resistance explicit modifiers into equivalent-tier Lightning Resistance.',
      descZh: '将物品上的火焰或冰霜抗性外延词缀转换为同阶级的闪电抗性词缀。',
      descZhTw: '將物品上的火焰或冰冷抗性外延詞綴轉換為同階級的閃電抗性詞綴。',
    },
    {
      id: 'VoidFlux',
      targetResist: 'chaos',
      en: 'Void Flux',
      zh: '虚空溶剂',
      zhTw: '虛空溶劑',
      descEn: 'Transforms Fire, Cold, or Lightning Resistance explicit modifiers into equivalent-tier Chaos Resistance.',
      descZh: '将物品上的火焰、冰霜或闪电抗性外延词缀转换为同阶级的混沌抗性词缀。',
      descZhTw: '將物品上的火焰、冰冷或閃電抗性外延詞綴轉換為同階級的混沌抗性詞綴。',
    },
  ];

  return {
    game: 'poe2',
    schemaVersion: 1,
    patchTarget: '1.0',
    source: 'ggg-ggpk+prohibited-library-recomb+poe2db-verified',
    generatedAt: new Date().toISOString(),
    defaultNormalWeight: 1000,
    familyWeights,
    currencies,
    omens,
    bones,
    catalysts,
    fluxes,
  };
}

/* ========================= Live 1.0 Client Descriptions ========================= */

const RANGE_TOKEN = /\([+-]?\d+(?:\.\d+)?-[+-]?\d+(?:\.\d+)?\)/g;
const rangeCount = text => (text.match(RANGE_TOKEN) ?? []).length;
const hasMarkup = text => /\{\d+(?::[^}]*)?\}|\[[^\]]+\]/.test(text);
const cleanClient = text => text.replace(/\\n/g, ' ').replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1').replace(/\s+/g, ' ').trim();
const validTranslation = (text, source) => Boolean(text && !hasMarkup(text) && rangeCount(text) === rangeCount(source));
const sha256 = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function readRequiredJson(file) {
  const data = loadJsonIfExists(file);
  if (!data) throw new Error(`Missing required source: ${path.basename(file)}`);
  return data;
}

function loadClientData(opts) {
  const read = name => readRequiredJson(path.join(opts.liveDir, 'decoded', `${name}.json`));
  const client = {
    mods: read('Mods'), cnMods: read('Mods.Simplified Chinese'), stats: read('Stats'), tags: read('Tags'),
    bases: read('BaseItemTypes'), cnBases: read('BaseItemTypes.Simplified Chinese'), currencies: read('CurrencyItems'),
    cdnMods: readRequiredJson(path.join(opts.cdnDir, 'Mods.json')),
    twBases: readRequiredJson(path.join(opts.cdnDir, 'BaseItemTypes.Traditional Chinese.json')),
    descriptions: [],
  };
  client.modById = new Map(client.mods.map(row => [row.Id, row]));
  client.cnModById = new Map(client.cnMods.map(row => [row.Id, row]));
  client.cdnModById = new Map(client.cdnMods.map(row => [row.Id, row]));
  client.baseById = new Map(client.bases.map(row => [row.Id.split('/').at(-1), row]));
  client.cnBaseById = new Map(client.cnBases.map(row => [row.Id, row]));
  client.twBaseById = new Map(client.twBases.map(row => [row.Id, row]));
  const csdDir = path.join(opts.liveDir, 'csd');
  for (const file of fs.readdirSync(csdDir).filter(file => file.endsWith('.csd')).sort()) {
    const text = fs.readFileSync(path.join(csdDir, file), 'utf8').replace(/\r/g, '');
    for (const block of text.split(/^description\s*\n/m).slice(1)) {
      const header = block.match(/^\s*(\d+)\s+([^\n]+)\n/);
      if (!header) continue;
      const ids = header[2].trim().split(/\s+/);
      if (ids.length !== Number(header[1])) continue;
      const languages = { English: [] };
      let language = 'English';
      for (const line of block.slice(header[0].length).split('\n')) {
        const lang = line.match(/^\s*lang "([^"]+)"/);
        if (lang) { language = lang[1]; languages[language] = []; continue; }
        const entry = line.match(/^\s*([^"\n]+?)\s+"((?:\\.|[^"\\])*)"(.*)$/);
        if (!entry) continue;
        languages[language].push({ selectors: entry[1].trim().split(/\s+/), text: cleanClient(entry[2].replace(/\\"/g, '"')), flags: entry[3] });
      }
      client.descriptions.push({ ids, languages, file });
    }
  }
  return client;
}

function selectorMatches(selector, value) {
  if (selector === '#') return true;
  if (selector.includes('|')) {
    const [lo, hi] = selector.split('|');
    return (lo === '#' || value >= Number(lo)) && (hi === '#' || value <= Number(hi));
  }
  return value === Number(selector);
}

function renderDescription(entry, ranges) {
  return entry.text.replace(/\{(\d+)(?::([^}]+))?\}/g, (_, index, format) => {
    let values = [...ranges[Number(index)]];
    for (const flag of entry.flags.matchAll(/(negate|divide_by_one_hundred|per_minute_to_per_second|milliseconds_to_seconds_2dp_if_required)\s+(\d+)/g)) {
      if (Number(flag[2]) !== Number(index) + 1) continue;
      const scale = { negate: -1, divide_by_one_hundred: 0.01, per_minute_to_per_second: 1 / 60, milliseconds_to_seconds_2dp_if_required: 0.001 }[flag[1]];
      values = values.map(value => Number((value * scale).toFixed(6)));
    }
    values.sort((a, b) => a - b);
    const token = values[0] === values[1] ? String(values[0]) : `(${values[0]}-${values[1]})`;
    return format?.startsWith('+') && values[0] >= 0 ? `+${token}` : token;
  });
}

function describeClientMod(row, client, language) {
  const values = new Map();
  for (let i = 1; i <= 8; i++) {
    if (row[`Stat${i}`] !== null) values.set(client.stats[row[`Stat${i}`]].Id, row[`Stat${i}Value`]);
  }
  const used = new Set();
  const lines = [];
  // Hybrid descriptions must consume their complete stat tuple before single-stat descriptions.
  for (const desc of client.descriptions.filter(desc => desc.file === 'stat_descriptions.csd').sort((a, b) => b.ids.length - a.ids.length)) {
    if (!desc.ids.every(id => values.has(id) && !used.has(id))) continue;
    const ranges = desc.ids.map(id => values.get(id));
    const entries = desc.languages[language] ?? desc.languages['Simplified Chinese'];
    const choose = candidates => candidates?.find(entry => entry.selectors.every((selector, i) => selectorMatches(selector, ranges[i]?.[1])))
      // Disabled zero-valued rows still need a faithful description in the catalog.
      ?? candidates?.find(entry => entry.selectors.every(selector => selector === '#' || selector === '1|#'));
    const entry = choose(entries);
    if (!entry) continue;
    if (/mages_legacy_index/.test(entry.flags)) {
      // This is an enum of named Mage legacies, not a numeric stat multiplier.
      lines.push(language === 'English' ? "Grants a Mage's Legacy" : language === 'Traditional Chinese' ? '賦予一位法師的傳承' : '赋予一位法师的传承');
    } else {
      let line = renderDescription(entry, ranges);
      if (language === 'Traditional Chinese' && !desc.languages[language]) line = toTraditionalZh(line);
      lines.push(line.replace(/觸發觸發/g, '觸發'));
    }
    desc.ids.forEach(id => used.add(id));
  }
  const missing = [...values.keys()].filter(id => !used.has(id));
  if (missing.length) {
    if (missing.every(id => id === 'dummy_stat_display_nothing')) {
      lines.push(language === 'English' ? 'No displayed effect (disabled modifier)' : language === 'Traditional Chinese' ? '無顯示效果（停用詞綴）' : '无显示效果（停用词缀）');
    } else throw new Error(`Missing ${language} client description: ${row.Id}: ${missing.join(', ')}`);
  }
  return lines;
}

function buildClientTemplateTranslator(client) {
  const templates = [];
  const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
  const token = '([+-]?(?:\\([+-]?\\d+(?:\\.\\d+)?-[+-]?\\d+(?:\\.\\d+)?\\)|\\d+(?:\\.\\d+)?))';
  for (const desc of client.descriptions) {
    for (const [i, en] of desc.languages.English.entries()) {
      const indices = [];
      let offset = 0;
      let pattern = '';
      for (const match of en.text.matchAll(/\{(\d+)(?::[^}]+)?\}/g)) {
        pattern += escape(en.text.slice(offset, match.index)) + token;
        indices.push(Number(match[1])); offset = match.index + match[0].length;
      }
      pattern += escape(en.text.slice(offset));
      templates.push({ pattern: new RegExp(`^${pattern}$`, 'i'), indices, en, cn: desc.languages['Simplified Chinese']?.[i], tw: desc.languages['Traditional Chinese']?.[i] });
    }
  }
  return (source, language) => {
    for (const template of templates) {
      const match = source.match(template.pattern);
      if (!match) continue;
      const localized = language === 'Traditional Chinese' ? template.tw ?? template.cn : template.cn;
      if (!localized) continue;
      // English and localized rows must express the same selector branch and scaling.
      if (localized.selectors.join(' ') !== template.en.selectors.join(' ')) continue;
      const tokens = new Map(template.indices.map((index, i) => [index, match[i + 1]]));
      let result = localized.text.replace(/\{(\d+)(?::[^}]+)?\}/g, (_, index) => tokens.get(Number(index)) ?? `{${index}}`);
      if (language === 'Traditional Chinese' && !template.tw) result = toTraditionalZh(result);
      if (validTranslation(result, source)) return result;
    }
    return undefined;
  };
}


// Read live Mods by ID. Numeric row indexes are local to a particular patch.
function enrichCultivation(opts, payload, meta, client, translate) {
  const cdn = table => readRequiredJson(path.join(opts.cdnDir, table + '.json'));
  const stats = cdn('Stats'), tags = cdn('Tags'), types = cdn('ModType');
  const lua = new LuaParser(fs.readFileSync(path.join(opts.pob2Dir, 'src/Data/ModItemExclusive.lua'), 'utf8')).parseReturnTable().map;
  const originals = new Map();
  for (const index of cdn('Incursion2MutatedUniqueModsClient').find(row => row.Id === 'OriginalMods').Mods) {
    const id = client.cdnMods[index].Id;
    if (!lua[id] && !id.includes('HiddenNonStat')) throw new Error(`Missing original mod: ${id}`);
    if (lua[id]) originals.set(id, lua[id].arr.map(stripLuaTags));
  }
  const cultivated = [];
  for (const row of client.cdnMods) {
    const id = row.Id;
    if (!id.startsWith('UniqueMutated') || id.includes('HiddenNonStat')) continue;
    // The single-stat self-sacrifice row references a skill-only description
    // whose second parameter (duration) is absent on the item.
    const [lo, hi] = row.Stat1Value;
    const special = id === 'UniqueMutatedVaalSelfSacrificedGainedAsEnergyShield1'
      ? [`Recover (${lo}-${hi})% of Sacrificed Life as Energy Shield`]
      : id === 'UniqueMutatedVaalRandomKeystoneFromTable'
        ? [`Allocates a random Keystone Passive Skill (${lo}-${hi})`] : undefined;
    const source = special ?? lua[id]?.arr.map(stripLuaTags) ?? describeClientMod(row, { ...client, stats }, 'English');
    // Preserve independent lines on hybrid modifiers, joining only prose wraps.
    const s = source.reduce((lines, text) => {
      if (lines.length && /^[a-z]/.test(text)) lines[lines.length - 1] += ' ' + text;
      else lines.push(text.replace('as extra Chaos Damage', 'as Extra Chaos Damage'));
      return lines;
    }, []);
    const localized = (language, locale) => s.map(line => {
      const rendered = translate(line, language) ?? localizeStatLine(line, locale, 'poe2');
      if (!validTranslation(rendered, line) || /[a-z]/i.test(rendered)) throw new Error(`Missing ${language} for ${id}: ${line}`);
      return rendered;
    });
    cultivated.push({
      id, p: 'cultivated', t: 'E', lv: row.Level, g: types[row.ModType].Id, s,
      sz: localized('Simplified Chinese', 'zh-CN'), stw: localized('Traditional Chinese', 'zh-TW'),
      w: {}, wk: [['default', 0]], tags: row.ImplicitTags.map(i => tags[i].Id),
    });
  }
  const uniqueFile = path.join(opts.dataDir, 'poe2-uniques.json');
  const uniqueData = readRequiredJson(uniqueFile);
  applyCultivation(uniqueData.uniques, cultivated, originals);
  payload.mods = [...payload.mods.filter(mod => mod.p !== 'cultivated'), ...cultivated];
  payload.counts.total = payload.mods.length;
  payload.counts.cultivated = cultivated.length;

  const id = 'VaalCultivationOrb';
  meta.currencies = meta.currencies.filter(currency => currency.id !== id);
  meta.currencies.push({
    id, operation: 'vaal_cultivate', tier: 'special', minLevel: 0,
    en: 'Vaal Cultivation Orb', zh: '瓦尔培育宝珠', zhTw: '瓦爾栽培寶珠',
    descEn: 'On a Corrupted Vaal Unique without a Vaal Unique Modifier, replaces 1–2 eligible explicit modifiers with Cultivated Vaal Unique Modifiers. Replaces an uncorrupted or non-Vaal Unique with a random Corrupted Unique of the same item class.',
    descZh: '对没有瓦尔传奇词缀的已腐化瓦尔传奇物品使用时，将 1–2 条可替换的外延词缀替换为培育的瓦尔传奇词缀。对未腐化或非瓦尔的传奇物品使用时，将其替换为同一物品类别的随机已腐化传奇物品。',
    descZhTw: '對沒有瓦爾傳奇詞綴的已腐化瓦爾傳奇物品使用時，將 1–2 條可替換的變動詞綴替換為栽培的瓦爾傳奇詞綴。對未腐化或非瓦爾的傳奇物品使用時，將其替換為相同物品種類的隨機已腐化傳奇物品。',
  });
  const names = ['符文合金', '适应合金', '防护合金', '扩张合金', '迅捷合金', '旋风合金', '棱镜合金',
    '神秘合金', '君王合金', '天体合金', '超越合金', '缚符者合金', '符文之父的合金'];
  const bases = cdn('BaseItemTypes'), outcomes = cdn('EssenceMods');
  meta.alloyCurrencies = cdn('Essences').flatMap(essence => {
    const base = bases[essence.BaseItemType];
    const number = base.Id.match(/CurrencyVerisiumAlloy(\d+)$/)?.[1];
    if (!number) return [];
    const mods = outcomes.filter(outcome => outcome.Essence === essence._index)
      .map(outcome => client.cdnMods[outcome.Mod]?.Id).filter(id => Object.hasOwn(ALLOY_MOD_CATEGORY, id));
    return [{ id: base.Id.split('/').at(-1), en: base.Name, zh: names[Number(number) - 1],
      zhTw: client.twBaseById.get(base.Id).Name, mods }];
  });
  if (meta.alloyCurrencies.length !== 13 || new Set(meta.alloyCurrencies.flatMap(c => c.mods)).size !== 46) {
    throw new Error('Incomplete Verisium Alloy currency mapping');
  }
  fs.writeFileSync(uniqueFile, JSON.stringify(uniqueData));
}

function enrichLiveCraftMeta(meta, client, pobDataDir) {
  const omenIds = {
    OmenofSinistralAlchemy: 'OmenOnAlchemyMaximumPrefixes', OmenofDextralAlchemy: 'OmenOnAlchemyMaximumSuffixes',
    OmenofSinistralCoronation: 'OmenOnRegalPrefix', OmenofDextralCoronation: 'OmenOnRegalSuffix',
    OmenofGreaterAnnulment: 'OmenOnAnnulRemoveTwoMods', OmenoftheBlessed: 'OmenOnDivineRerollImplicits',
    OmenofSanctification: 'OmenOnDivineSanctify', OmenofPutrefaction: 'OmenOnAbyssVeilAllAndCorrupt',
    OmenofCorruption: 'OmenOnVaalRemoveDoNothingOutcome',
  };
  const names = id => {
    const catalogName = meta.omens.find(omen => omen.id === id)?.en.replace(' (Legacy)', '');
    const base = client.baseById.get(omenIds[id] ?? id) ?? client.bases.find(base => base.Name === catalogName);
    if (!base) throw new Error(`Missing live currency base: ${id}`);
    const zh = client.cnBaseById.get(base.Id)?.Name;
    if (!zh) throw new Error(`Missing Tencent currency name: ${id}`);
    return { en: base.Name, zh, zhTw: client.twBaseById.get(base.Id)?.Name ?? toTraditionalZh(zh) };
  };
  meta.currencies.push({ id: 'CurrencyCorrupt', tier: 'special', operation: 'vaal', minLevel: 0,
    ...names('CurrencyCorrupt'), descEn: 'Corrupts an item, modifying it unpredictably.', descZh: '腐化一件物品，使其发生不可预测的变化。', descZhTw: '腐化一件物品，使其發生不可預測的變化。' });
  for (const [id, qualityTarget] of [['CurrencyWeaponQuality', 'weapon'], ['CurrencyArmourQuality', 'armour'], ['CurrencyMagicQuality', 'caster'], ['CurrencyFlaskQuality', 'flask']]) {
    const { en, zh, zhTw } = names(id);
    meta.currencies.push({ id, tier: 'utility', operation: 'quality', minLevel: 0, qualityTarget, en, zh, zhTw,
      descEn: `Improves the quality of ${qualityTarget === 'caster' ? 'a wand, staff or sceptre' : qualityTarget === 'flask' ? 'a flask' : qualityTarget === 'weapon' ? 'a martial weapon' : 'armour'} (fills to 20% and deducts the exact count needed).`,
      descZh: `提高${{ weapon: '战技武器', armour: '护甲', caster: '法杖、长杖或权杖', flask: '药剂' }[qualityTarget]}的品质（一键打满至 20%，按实际提升点数扣除对应数量）。`,
      descZhTw: `提高${{ weapon: '戰技武器', armour: '護甲', caster: '法杖、長杖或權杖', flask: '藥劑' }[qualityTarget]}的品質（一鍵打滿至 20%，依實際提升點數扣除對應數量）。` });
  }
  const newOmens = [
    ['OmenofSinistralAlchemy', 'alchemy', { alchemyMaxSide: 'P' }, 'Your next Orb of Alchemy adds the maximum number of Prefix modifiers.', '下一个点金石添加最大数量的前缀词缀。'],
    ['OmenofDextralAlchemy', 'alchemy', { alchemyMaxSide: 'S' }, 'Your next Orb of Alchemy adds the maximum number of Suffix modifiers.', '下一个点金石添加最大数量的后缀词缀。'],
    ['OmenofSinistralCoronation', 'regal', { addSide: 'P' }, 'Your next Regal Orb adds only a Prefix modifier.', '下一个富豪石只添加前缀词缀。'],
    ['OmenofDextralCoronation', 'regal', { addSide: 'S' }, 'Your next Regal Orb adds only a Suffix modifier.', '下一个富豪石只添加后缀词缀。'],
    ['OmenofGreaterAnnulment', 'annul', { removeCount: 2 }, 'Your next Orb of Annulment removes two modifiers.', '下一个剥离石移除两条词缀。'],
    ['OmenoftheBlessed', 'divine', { rerollImplicitsOnly: true }, 'Your next Divine Orb rerolls only implicit modifiers.', '下一个神圣石只重置基底词缀。'],
    ['OmenofSanctification', 'divine', { sanctify: true }, 'Your next Divine Orb used on a Rare item Sanctifies it.', '下一个对稀有物品使用的神圣石会使其神圣化。'],
    ['OmenofPutrefaction', 'desecrate', { putrefyCorrupt: true }, 'Your next Desecration replaces all modifiers with up to 6 unrevealed modifiers and Corrupts the item.', '下一次亵渎会替换所有词缀，添加至多 6 条未揭露词缀，并腐化物品。'],
    ['OmenofCorruption', 'vaal', { removeDoNothing: true }, 'Your next Vaal Orb cannot have a no-change outcome.', '下一个瓦尔宝珠不会产生无变化的结果。'],
  ];
  for (const [id, operation, flags, descEn, descZh] of newOmens) {
    meta.omens.push({ id, group: operation === 'desecrate' ? 'abyss' : 'equipment', operation,
      exclusiveGroup: flags.alchemyMaxSide ? 'alchemy-side' : flags.addSide ? 'regal-side' : `${operation}-${id}`, ...flags,
      ...names(id), descEn, descZh, descZhTw: toTraditionalZh(descZh) });
  }
  for (const omen of meta.omens) Object.assign(omen, names(omen.id));
  for (const catalyst of [...meta.catalysts]) {
    catalyst.targetCategory = 'jewellery';
    const id = `CurrencyJewelQuality${catalyst.qualityTag[0].toUpperCase()}${catalyst.qualityTag.slice(1)}`;
    meta.catalysts.push({ ...catalyst, id, targetCategory: 'jewel', ...names(id) });
  }
  meta.marks = [];
  const bloodmarks = {
    karui: ['weapon', 'karui'], ezomyte: ['armour', 'ezomyte'], maraketh: ['jewellery', 'maraketh'],
    vampire_jewellery: ['amulet_belt', 'vampire'], vampire_jewel: ['jewel', 'vampire'],
  };
  for (const currency of client.currencies) {
    if (!currency.Action.startsWith('conquerors_reforge')) continue;
    const base = client.bases[currency.BaseItemType];
    const id = base.Id.split('/').at(-1);
    if (id.endsWith('Quest')) continue;
    const suffix = currency.Action.replace('conquerors_reforge_', '');
    const faction = bloodmarks[suffix];
    const kind = faction ? 'bloodmark' : suffix.endsWith('_mod_tier') ? 'upgrading_forgemark' : 'forgemark';
    const targetGroup = faction?.[0] ?? suffix.split('_')[0];
    const tier = suffix.endsWith('_high') ? 'perfect' : suffix.endsWith('_low') || suffix === 'jewel' || kind !== 'forgemark' ? 'normal' : 'greater';
    const minLevel = kind === 'forgemark' ? { normal: 0, greater: 35, perfect: 50 }[tier] : 0;
    const targetZh = { weapon: faction ? '武器' : '武器或箭袋', armour: faction ? '护甲' : '护甲或腰带', jewellery: '项链或戒指', amulet_belt: '项链或腰带', jewel: '珠宝' }[targetGroup];
    const descZh = kind === 'bloodmark' ? `在${targetZh}上以鲜血印记替换一条自选后缀词缀。`
      : kind === 'upgrading_forgemark' ? `在${targetZh}上标记一条自选词缀，可在重铸台升级其阶级（物品等级最高 35）。`
      : `在${targetZh}上以熔炉印记替换一条自选词缀（最低词缀等级 ${minLevel}）。`;
    meta.marks.push({ id, kind, tier, minLevel, targetGroup,
      ...(kind === 'upgrading_forgemark' ? { maxItemLevel: 35 } : {}),
      ...(faction ? { sideRestriction: 'S', bloodforgedFaction: faction[1] } : {}),
      ...names(id), descEn: cleanClient(currency.Description) || 'Applies a Bloodmark in place of a chosen suffix modifier on a Jewel.', descZh, descZhTw: toTraditionalZh(descZh) });
  }
  if (meta.marks.length !== 18) throw new Error(`Expected 18 Conqueror marks, found ${meta.marks.length}`);
  const transforms = new LuaParser(fs.readFileSync(path.join(pobDataDir, 'VerisiumCrafts.lua'), 'utf8')).parseReturnTable();
  const knownBases = new Set(Object.keys(JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'poe2-bases.json'), 'utf8')).bases ?? {}));
  meta.verisiumTransforms = Object.fromEntries(
    Object.entries(transforms.map)
      .map(([name, table]) => [
        name,
        [...new Set(table.arr.map(target => target.map.name).filter(target => knownBases.has(target)))].sort(),
      ])
      .filter(([, targets]) => targets.length > 0),
  );
}

/* ========================= Main Execution ========================= */

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const pobDataDir = path.join(opts.pob2Dir, 'src/Data');
  if (!fs.existsSync(pobDataDir)) {
    throw new Error(`PoB2 Data dir not found at ${pobDataDir}`);
  }

  const basesJsonPath = path.join(opts.dataDir, 'poe2-bases.json');
  const itemModsJsonPath = path.join(opts.dataDir, 'poe2-item-mods.json');
  const craftMetaJsonPath = path.join(opts.dataDir, 'poe2-craft-meta.json');
  const twOverlayPath = path.join(opts.dataDir, 'poe2-i18n-zh-TW.json');

  if (opts.radiusOnly) {
    const payload = readRequiredJson(itemModsJsonPath);
    const byId = new Map(payload.mods.map(mod => [mod.id, mod]));
    for (const file of ['ModJewel.lua', 'ModVeiled.lua']) {
      const parsed = new LuaParser(fs.readFileSync(path.join(pobDataDir, file), 'utf8')).parseReturnTable();
      for (const [id, val] of Object.entries(parsed.map)) {
        if (!isLuaTable(val) || !val.map.nodeType) continue;
        const mod = byId.get(id);
        if (!mod) throw new Error(`Missing radius mod ${id}, run the full sync`);
        applyRadiusGrant(mod, val.map.nodeType);
        const source = val.arr.filter(v => typeof v === 'string').map(stripLuaTags).filter(Boolean);
        if (source.length !== mod.s.length || source.some((line, i) =>
          mod.s[i].replace(radiusGrantPrefix, '') !== line.replace(radiusGrantPrefix, ''))) {
          throw new Error(`Radius stat changed for ${id}, run the full sync`);
        }
      }
    }
    fs.writeFileSync(itemModsJsonPath, JSON.stringify(payload));
    return;
  }

  const client = loadClientData(opts);
  const translateClientTemplate = buildClientTemplateTranslator(client);
  if (opts.cultivationOnly) {
    const payload = readRequiredJson(itemModsJsonPath);
    const meta = readRequiredJson(craftMetaJsonPath);
    enrichCultivation(opts, payload, meta, client, translateClientTemplate);
    fs.writeFileSync(itemModsJsonPath, JSON.stringify(payload));
    fs.writeFileSync(craftMetaJsonPath, JSON.stringify(meta));
    return;
  }
  const basesPayload = loadJsonIfExists(basesJsonPath);
  const originalViewerFields = Object.fromEntries(Object.entries(basesPayload.bases).map(([name, base]) =>
    [name, Object.fromEntries(['w', 'we', 'a', 'i', 'r', 'zh'].filter(key => key in base).map(key => [key, base[key]]))]));
  const baseLabels = () => Object.fromEntries(Object.entries(basesPayload.bases).map(([name, base]) => [name, base.zh]));
  const expectedLabelsHash = '5208ca79cc863b5d4f8ce784a95802cca9f1d2e8d9f79842a1b147d121f23294';
  if (Object.keys(basesPayload.bases).length !== 1859 || sha256(baseLabels()) !== expectedLabelsHash) throw new Error('Input base contract or official Chinese labels changed');
  const itemModsPayload = { game: 'poe2', schemaVersion: 2, source: 'upstream-pob2-1.0+trade2+tencent-cn-1.0+ggg-cdn-1.0.0.1', generatedAt: '', counts: {}, mods: [], essences: [] };
  const previousCraftMeta = loadJsonIfExists(craftMetaJsonPath);
  const twOverlay = loadJsonIfExists(twOverlayPath);
  const cnStats = buildTradeHashMap(readRequiredJson(path.join(opts.tradeDir, 'cn-stats.json')));
  const twStats = buildTradeHashMap(readRequiredJson(path.join(opts.tradeDir, 'tw-stats.json')));

  /* -------- 1. Enrich poe2-bases.json -------- */
  const basesLuaDir = path.join(pobDataDir, 'Bases');
  const luaBases = {};
  for (const fn of fs.readdirSync(basesLuaDir).sort()) {
    if (!fn.endsWith('.lua')) continue;
    const content = fs.readFileSync(path.join(basesLuaDir, fn), 'utf8');
    Object.assign(luaBases, parseItemBasesLua(content));
  }

  let enrichedBaseCount = 0;
  let extraBaseCount = 0;
  const extraBases = {};
  for (const [baseName, tbl] of Object.entries(luaBases)) {
    const rawType = typeof tbl.map.type === 'string' ? tbl.map.type : '';
    if (!rawType || rawType === 'Fishing Rod') continue;
    const subType = typeof tbl.map.subType === 'string' ? tbl.map.subType
      : rawType === 'Quarterstaff' ? 'Warstaff' : undefined;
    const tags = isLuaTable(tbl.map.tags)
      ? Object.entries(tbl.map.tags.map)
          .filter(([k, v]) => v === true && k !== 'default')
          .map(([k]) => k)
          .sort()
      : [];
    if (tags.includes('not_for_sale') && !baseName.startsWith('Time-Lost ') && baseName !== 'Diamond') {
      if (!basesPayload.bases[baseName]) continue;
    }

    const itemClass = resolveEssenceItemClass(rawType, subType, tags);
    const reqTbl = isLuaTable(tbl.map.req) ? tbl.map.req.map : {};
    const rq = [
      typeof reqTbl.level === 'number' ? reqTbl.level : 0,
      typeof reqTbl.str === 'number' ? reqTbl.str : 0,
      typeof reqTbl.dex === 'number' ? reqTbl.dex : 0,
      typeof reqTbl.int === 'number' ? reqTbl.int : 0,
    ];
    const sk = typeof tbl.map.socketLimit === 'number'
      ? tbl.map.socketLimit : resolveDefaultRuneSockets(itemClass, typeof tbl.map.implicit === 'string' ? stripLuaTags(tbl.map.implicit) : undefined);

    const existing = basesPayload.bases[baseName];
    if (!existing) {
      if (tbl.map.hidden !== true && ['Flask', 'Life Flask', 'Mana Flask'].includes(itemClass)) {
        const imp = typeof tbl.map.implicit === 'string' ? stripLuaTags(tbl.map.implicit) : undefined;
        const fallback = MISSING_BASE_CN_FALLBACK[baseName];
        const twFromOverlay = twOverlay?.bases?.[baseName];
        extraBases[baseName] = {
          c: itemClass,
          ...(subType ? { st: subType } : {}),
          tg: tags,
          ...(rq.some((n) => n > 0) ? { rq } : {}),
          sk,
          ...(imp ? { i: imp } : {}),
          zh: fallback?.[0] ?? baseName,
          ...(twFromOverlay || fallback?.[1] ? { zhTw: twFromOverlay ?? fallback?.[1] } : {}),
        };
        extraBaseCount += 1;
      }
      continue;
    }

    if (subType) existing.st = subType;
    else delete existing.st;
    // Preserve existing viewer `g` tags untouched; store full PoB2 1.0 crafting tags in `tg`.
    existing.tg = tags;
    existing.rq = rq;
    existing.sk = typeof tbl.map.socketLimit === 'number'
      ? tbl.map.socketLimit : resolveDefaultRuneSockets(itemClass, existing.i);
    enrichedBaseCount += 1;
  }
  // These two legacy viewer tags were removed from their current upstream bases.
  for (const [name, staleTag] of [['Runeforged Studded Boots', 'maraketh_basetype'], ['Shrine Sceptre', 'lightning_implicit_skill']]) {
    const base = basesPayload.bases[name];
    if (base?.g) base.g = base.g.filter(tag => tag !== staleTag);
  }
  basesPayload.count = Object.keys(basesPayload.bases).length;
  for (const [name, fields] of Object.entries(originalViewerFields)) {
    for (const [key, value] of Object.entries(fields)) {
      if (JSON.stringify(basesPayload.bases[name][key]) !== JSON.stringify(value)) throw new Error(`Viewer field changed: ${name}.${key}`);
    }
  }
  if (sha256(baseLabels()) !== expectedLabelsHash) throw new Error('Official Chinese base labels changed');

  /* -------- 2. Enrich poe2-item-mods.json -------- */
  const modSourceFiles = [
    { file: 'ModItem.lua', pool: 'item' },
    { file: 'ModCorrupted.lua', pool: 'corrupted' },
    { file: 'ModVeiled.lua', pool: 'desecrated' },
    { file: 'ModJewel.lua', pool: 'jewel' },
    { file: 'ModFlask.lua', pool: 'flask' },
    { file: 'ModCharm.lua', pool: 'charm' },
    { file: 'ModIncursionLimb.lua', pool: 'limb' },
    { file: 'ModItemExclusive.lua', pool: 'essence' },
  ];
  // Build every pool directly from the current upstream tables; never retain stale mods.
  let zeroExclusionCount = 0;
  let addsTagsCount = 0;
  let alloyCount = 0;
  const modsById = new Map();
  const familiesById = new Map();
  const recordFamilies = (id, value) => {
    const families = value.map.families?.arr.filter(family => typeof family === 'string');
    if (families?.length) {
      familiesById.set(id, [...new Set([...(familiesById.get(id) ?? []), ...families])]);
    }
  };
  const groupsByModType = new Map();
  const essenceTable = new LuaParser(fs.readFileSync(path.join(pobDataDir, 'Essence.lua'), 'utf8')).parseReturnTable();
  const essenceModIds = new Set(Object.values(essenceTable.map).flatMap(val => Object.values(val.map.mods.map)));
  for (const src of modSourceFiles) {
    const parsed = new LuaParser(fs.readFileSync(path.join(pobDataDir, src.file), 'utf8')).parseReturnTable();
    for (const [id, val] of Object.entries(parsed.map)) {
      if (!isLuaTable(val)) continue;
      recordFamilies(id, val);
      const shared = modsById.get(id);
      if (shared) {
        shared.pools = [...new Set([...(shared.pools ?? [shared.p]), src.pool])];
        continue;
      }
      // Exclusive tables also contain unique-item and implicit mods. Only
      // essence references belong in the craftable exclusive pool.
      if (src.pool === 'essence' && !essenceModIds.has(id)) continue;
      const lines = val.arr.filter(v => typeof v === 'string').map(stripLuaTags).filter(Boolean);
      if (id === 'AbyssModShieldUlamanSuffixLightningTakenAsPhysAndGlancingWhileActiveBlocking') {
        const values = client.cdnModById.get(id)?.Stat2Value;
        if (JSON.stringify(values) !== '[8,15]') throw new Error('Shield second stat changed in CDN source');
        lines[1] = `You take (${values[0]}-${values[1]})% of damage from Blocked Hits while Blocking`;
      }
      if (!lines.length) continue;
      const keys = val.map.weightKey?.arr ?? [];
      const vals = val.map.weightVal?.arr ?? [];
      const pool = id.startsWith('Alloy') ? 'alloy' : src.pool;
      const rawWk = keys.flatMap((key, i) =>
        typeof key === 'string' && typeof vals[i] === 'number' ? [[key, vals[i]]] : []);
      const alloyCategory = pool === 'alloy' ? ALLOY_MOD_CATEGORY[id] : undefined;
      const wk = alloyCategory ? ALLOY_CATEGORY_WK[alloyCategory] : rawWk;
      const type = val.map.type;
      const mod = {
        id, p: pool,
        t: type === 'Prefix' ? 'P' : type === 'Suffix' ? 'S' : type === 'Corrupted' ? 'C' : 'E',
        lv: typeof val.map.level === 'number' ? val.map.level : 1,
        g: val.map.group ?? '',
        s: lines,
        w: Object.fromEntries(wk.filter(([, weight]) => weight > 0)),
        ...(wk.length ? { wk } : {}),
      };
      if (pool === 'corrupted') mod.t = 'C';
      const liveRow = client.modById.get(id);
      if (liveRow) groupsByModType.set(liveRow.ModType, mod.g);
      if (val.map.affix?.trim()) mod.a = val.map.affix.trim();
      const tags = val.map.modTags?.arr?.filter(v => typeof v === 'string') ?? [];
      if (tags.length) mod.tags = tags;
      const addsTags = val.map.tags?.arr?.filter(v => typeof v === 'string') ?? [];
      if (addsTags.length) { mod.at = addsTags; addsTagsCount++; }
      if (wk.some(([, weight]) => weight === 0)) zeroExclusionCount++;
      if (pool === 'alloy') alloyCount++;
      const hashes = isLuaTable(val.map.tradeHashes) ? Object.entries(val.map.tradeHashes.map) : [];
      if (hashes.length) mod.th = hashes.map(([hash]) => `stat_${hash}`);
      // A Trade hash can describe one or several lines. Match the exact upstream
      // line group before substituting ranges so hybrid mods retain stat order.
      const localize = cache => {
        const translated = new Map();
        for (const [hash, group] of hashes) {
          const template = cache.get(hash);
          if (!template || !isLuaTable(group)) continue;
          const sourceLines = group.arr.filter(v => typeof v === 'string').map(stripLuaTags);
          const text = interpolateTradeTemplate(template, sourceLines.join('\n'));
          if (!text) continue;
          const localizedLines = text.split('\n');
          if (localizedLines.length === sourceLines.length) {
            sourceLines.forEach((line, i) => translated.set(line, localizedLines[i]));
          } else if (sourceLines.length === 1) translated.set(sourceLines[0], text);
        }
        const result = lines.map(line => translated.get(line) ?? line);
        return result.some((line, i) => line !== lines[i]) ? result : undefined;
      };
      for (const [key, language, locale, cache] of [['sz', 'Simplified Chinese', 'zh-CN', cnStats], ['stw', 'Traditional Chinese', 'zh-TW', twStats]]) {
        const tradeLines = localize(cache);
        mod[key] = lines.map((line, i) => {
          const normalized = localizeStatLine(line, locale, 'poe2');
          const candidates = [translateClientTemplate(line, language), normalized !== line ? normalized : undefined, tradeLines?.[i]];
          if (id === 'AbyssModShieldUlamanSuffixLightningTakenAsPhysAndGlancingWhileActiveBlocking' && i === 1) {
            candidates.unshift(locale === 'zh-CN' ? '格挡时，你承受被格挡击中伤害的 (8-15)%' : '格擋時，你承受已格擋擊中傷害的 (8-15)%');
          }
          return candidates.find(text => validTranslation(text, line)) ?? line;
        });
        if (mod[key].some((line, i) => line === lines[i])) {
          const source = lines.join(' ');
          const normalized = localizeStatLine(source, locale, 'poe2');
          const full = [translateClientTemplate(source, language), normalized !== source ? normalized : undefined]
            .find(text => validTranslation(text, source) && /[\u3400-\u9fff]/.test(text));
          if (full) mod[key] = [full];
        }
        if (mod[key].length === lines.length) {
          const joined = [];
          for (let i = 0; i < lines.length; i++) {
            if (mod[key][i] !== lines[i]) { joined.push(mod[key][i]); continue; }
            let end = i + 1;
            while (end < lines.length && mod[key][end] === lines[end]) end++;
            const source = lines.slice(i, end).join(' ');
            const text = translateClientTemplate(source, language);
            if (validTranslation(text, source)) { joined.push(text); i = end - 1; }
            else joined.push(mod[key][i]);
          }
          mod[key] = joined;
        }
        if (key === 'stw' && mod[key].some(line => lines.includes(line))) {
          mod[key] = mod.sz.map(line => toTraditionalZh(line));
        }
      }
      if (pool === 'jewel' || pool === 'desecrated') applyRadiusGrant(mod, val.map.nodeType);
      modsById.set(id, mod);
      itemModsPayload.mods.push(mod);
    }
  }

  // Bloodforged text and weights come from the client. The Lua export also
  // supplies exclusion families for those rows and catalog-only overrides.
  for (const file of ['ModBloodmarked.lua', 'ModAssassinCoin.lua']) {
    const table = new LuaParser(fs.readFileSync(path.join(pobDataDir, file), 'utf8')).parseReturnTable();
    for (const [id, val] of Object.entries(table.map)) {
      if (isLuaTable(val)) recordFamilies(id, val);
    }
  }

  const bloodforgedRows = client.mods.filter(row => row.Domain === 30 && row.Id.startsWith('Conquerors'));
  if (bloodforgedRows.length !== 70) throw new Error('Expected all 70 live Bloodforged suffixes');
  for (const row of bloodforgedRows) {
    if (row.GenerationType !== 2 || !client.cnModById.has(row.Id)) throw new Error(`Invalid Bloodforged row: ${row.Id}`);
    const wk = row.SpawnWeight_Tags.map((tag, i) => [client.tags[tag].Id, row.SpawnWeight_Values[i]]);
    const mod = {
      id: row.Id, p: 'bloodforged', t: 'S', lv: row.Level,
      // Numeric ModType identity retains exact exclusion groups even where PoB
      // has no exported label for this newly introduced client group.
      g: groupsByModType.get(row.ModType) ?? `ModType:${row.ModType}`,
      a: row.Name,
      s: describeClientMod(row, client, 'English'),
      sz: describeClientMod(client.cnModById.get(row.Id), client, 'Simplified Chinese'),
      stw: describeClientMod(row, client, 'Traditional Chinese'),
      w: Object.fromEntries(wk.filter(([, weight]) => weight > 0)), wk,
      tags: row.Tags.map(tag => client.tags[tag].Id),
    };
    itemModsPayload.mods.push(mod);
  }

  // Essence of Delirium on Body Armour references EssenceGrantedPassive (dynamic passive allocation)
  const deliriumPassiveRow = client.mods.find(row => row.Id === 'EssenceGrantedPassive');
  if (deliriumPassiveRow && !modsById.has('EssenceGrantedPassive')) {
    const deliriumMod = {
      id: 'EssenceGrantedPassive',
      p: 'essence',
      t: 'P',
      lv: deliriumPassiveRow.Level ?? 1,
      g: 'EssenceGrantedPassive',
      a: deliriumPassiveRow.Name || "Essence's",
      s: ['Allocates a random Notable Passive Skill'],
      sz: ['分配随机核心天赋'],
      stw: ['分配隨機核心天賦'],
      w: { body_armour: 1 },
      wk: [['body_armour', 1], ['default', 0]],
      tags: [],
    };
    modsById.set(deliriumMod.id, deliriumMod);
    itemModsPayload.mods.push(deliriumMod);
  }

  let essenceZhCount = 0;
  for (const [metadata, val] of Object.entries(essenceTable.map)) {
    if (!isLuaTable(val)) continue;
    const id = metadata.split('/').at(-1);
    const en = val.map.name;
    const loc = translateEssenceName(en);
    if (!loc) throw new Error(`Missing essence localization: ${en}`);
    const tier = id.startsWith('CurrencyLesserEssence') ? 'lesser'
      : id.startsWith('CurrencyGreaterEssence') ? 'greater'
      : id.startsWith('CurrencyPerfectEssence') ? 'perfect'
      : id.startsWith('CurrencyCorruptedEssence') ? 'corrupted' : 'normal';
    itemModsPayload.essences.push({
      id, en, zh: loc.zh, zhTw: loc.zhTw, type: val.map.type, tier,
      lv: val.map.tierLevel ?? 1, mods: { ...val.map.mods.map },
    });
    essenceZhCount++;
  }

  itemModsPayload.schemaVersion = 2;
  itemModsPayload.generatedAt = new Date().toISOString();
  itemModsPayload.counts.total = itemModsPayload.mods.length;
  itemModsPayload.counts.essences = itemModsPayload.essences.length;
  for (const mod of itemModsPayload.mods) {
    for (const pool of mod.pools ?? [mod.p]) itemModsPayload.counts[pool] = (itemModsPayload.counts[pool] ?? 0) + 1;
    for (const key of ['s', 'sz', 'stw']) {
      if (hasMarkup(mod[key].join('\n')) || rangeCount(mod[key].join('\n')) !== rangeCount(mod.s.join('\n'))) throw new Error(`Invalid roll template: ${mod.id}.${key}`);
    }
  }

  /* -------- 3. Write crafting catalogs (manifest managed separately) -------- */
  const craftMeta = buildCraftMetaPayload();
  if (previousCraftMeta?.modWeights) craftMeta.modWeights = previousCraftMeta.modWeights;
  if (extraBaseCount > 0) craftMeta.extraBases = extraBases;
  enrichLiveCraftMeta(craftMeta, client, pobDataDir);
  enrichCultivation(opts, itemModsPayload, craftMeta, client, translateClientTemplate);
  for (const mod of itemModsPayload.mods) {
    const families = familiesById.get(mod.id);
    if (families) mod.families = families;
  }
  fs.writeFileSync(basesJsonPath, JSON.stringify(basesPayload));
  fs.writeFileSync(itemModsJsonPath, JSON.stringify(itemModsPayload));
  fs.writeFileSync(craftMetaJsonPath, JSON.stringify(craftMeta));

  console.log('=== PoE 2 Crafting Data Contract Summary ===');
  console.log(`  Bases enriched : ${enrichedBaseCount} (total ${basesPayload.count} preserved, +${extraBaseCount} craftable Flask extraBases)`);
  console.log(`  Mods enriched  : ${itemModsPayload.mods.length} total (${zeroExclusionCount} w/ 0-weight exclusions, ${addsTagsCount} w/ dynamic addsTags, ${alloyCount} Alloy mods)`);
  console.log(`  Essences i18n  : ${essenceZhCount}/${itemModsPayload.essences.length} localized (EN / zh-CN / zh-TW)`);
  console.log(`  Craft meta     : ${Object.keys(craftMeta.familyWeights).length} calibrated family curves, ${craftMeta.currencies.length} currencies, ${craftMeta.omens.length} omens, ${craftMeta.bones.length} bones, ${craftMeta.catalysts.length} catalysts, ${craftMeta.fluxes.length} fluxes`);
}

main();
