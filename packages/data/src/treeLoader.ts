import { toTraditionalZh } from '@webpob/i18n';
import {
  KeywordFlag,
  ModFlag,
  type CharacterClassDef,
  type CompiledGemMod,
  type DamageType,
  type GameId,
  type GemDefinition,
  type GemLevelStats,
  type Locale,
  type ModTag,
  type ModType,
  type PassiveNode,
  type PassiveTreeData,
  type Poe2RunesDataset,
  type SkillPartDefinition,
  type TimelessJewelDataset,
} from '@webpob/core';
import { loadOfficialGameConstants } from './rulesets.js';
import { getGemsForGame, POE1_GEMS, POE2_GEMS, setRegisteredGems } from './gems.js';
import { getClassesForGame, registerClassesData } from './classes.js';
import { getTreeForGame, hasOfficialTreeLoaded, registerTreeData, setLatestTreeVersion } from './trees.js';
import { unfoldCollapsedPoe1BloodlineNodes } from './bloodlineAscendancies.js';
import {
  applyLocaleOverlayToClasses,
  applyLocaleOverlayToGems,
  applyLocaleOverlayToTree,
  cleanDynamicEntityName,
  interpolateLocaleStat,
} from './localeOverlay.js';

export interface CompactTreeNode {
  /** Official multiple-choice variant effects (not passive graph nodes). */
  ve?: Array<{ id: number; en: string; zh?: string; tw?: string; st: string[]; sz?: string[]; stz?: string[] }>;
  /** Compact PoE 2 node unlock constraint. */
  uc?: { asc?: string; n: number[] };
  /** Variant effect and its selector node (e.g. Lessons in War). */
  vr?: { e: number; n: number };
  hc?: true;
  ows?: true;
  qr?: true;
  qf?: true;
  tw?: string;
  stz?: string[];
  id: number;
  /** Compact GGG `PassiveSkills.Id` (`stringId`) for PoE 2 BuildPlanner `.build` import/export. */
  sid?: string;
  en: string;
  zh?: string;
  k: 's' | 'n' | 'K' | 'M' | 'J' | 'S';
  x: number;
  y: number;
  g?: number;
  o?: number;
  r?: number;
  a?: number;
  st?: string[];
  sz?: string[];
  adj: number[];
  cs?: string;
  asc?: string;
  me?: Array<{ id: number; st: string[]; sz?: string[] }>;
  /** PoE 2 class/ascendancy-switched starting/ascendancy node variants (`tree.lua` `options`). */
  co?: Record<string, { en: string; zh?: string; zhTw?: string; st: string[]; sz?: string[]; szTw?: string[] }>;
  /** Compact PoE 2 free-allocation flag (`isFreeAllocate=true`). */
  fa?: true;
  /** Compact PoE 2 multiple-choice parent flag (`isMultipleChoice=true`). */
  mc?: true;
  /** Compact PoE 2 multiple-choice free child option flag (`isMultipleChoiceOption=true`). */
  mco?: true;
}

export interface CompactTreePayload {
  game: GameId;
  version: string;
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  classStartNodeIds: Record<string, number>;
  groups: Record<number, { x: number; y: number }>;
  nodes: CompactTreeNode[];
}

export interface CompactCompiledMod {
  n: string;
  t: ModType;
  v: number | boolean | string;
  f?: number;
  k?: number;
  tg?: 'skill' | 'player' | 'enemy' | 'minion';
  tags?: ModTag[];
}

export interface CompactMinionBase {
  pMin: number;
  pMax: number;
  aps: number;
  cc: number;
  cm: number;
  moreAps?: number;
  ele?: Partial<Record<DamageType, [number, number]>>;
  limitStat?: string;
  baseLimit?: number;
}

export interface CompactGemLevelEntry {
  bd?: Partial<Record<DamageType, [number, number]>>;
  am?: number;
  de?: number;
  asm?: number;
  cc?: number;
  mc?: number;
  rl?: number;
  st?: string[];
  stZh?: string[];
  stZhTw?: string[];
  cmods?: CompactCompiledMod[];
  sdata?: Record<string, number>;
}

export interface CompactSkillPartEntry {
  idx: number;
  name: string;
  spell?: boolean;
  attack?: boolean;
  melee?: boolean;
  projectile?: boolean;
  area?: boolean;
  hit?: boolean;
  cc?: number;
  de?: number;
  am?: number;
  asm?: number;
  bd?: Partial<Record<DamageType, [number, number]>>;
  cmods?: CompactCompiledMod[];
  sdata?: Record<string, number | boolean | string>;
  ls?: Record<string, CompactGemLevelEntry>;
}

export interface CompactGemEntry {
  /** Item-granted/internal skills are resolvable but hidden from gem pickers. */
  internalOnly?: boolean;
  legacyRemoved?: boolean;
  id: string;
  /** Exact upstream GGG metadata path (`Metadata/Items/Gem(s)/...`) for PoE 2 BuildPlanner `.build` import/export. */
  gid?: string;
  baseLv?: number;
  altIds?: string[];
  en: string;
  zh?: string;
  zhTw?: string;
  desc?: string;
  descZh?: string;
  descZhTw?: string;
  reqLv?: [number, number];
  cat: 'active' | 'support';
  color: 'red' | 'green' | 'blue' | 'white';
  tags: string[];
  attr?: [number, number, number];
  tier?: number;
  gtype?: string;
  wreq?: string;
  cls?: string[];
  stypes?: string[];
  mstypes?: string[];
  reqTypes?: string[];
  addTypes?: string[];
  excTypes?: string[];
  ct?: number;
  cd?: number;
  dm?: number;
  inheritMainSkillDamageTag?: boolean;
  cc?: number;
  asm?: number;
  mrp?: number;
  mrf?: number;
  sr?: number;
  bd?: Partial<Record<DamageType, [number, number]>>;
  am?: number;
  de?: number;
  mc?: number;
  st?: string[];
  stZh?: string[];
  stZhTw?: string[];
  cmods?: CompactCompiledMod[];
  qmods?: CompactCompiledMod[];
  sdata?: Record<string, number | boolean | string>;
  mb?: CompactMinionBase;
  qs?: Array<{ t: string; q: number }> | Record<string, never>;
  ls?: Record<string, CompactGemLevelEntry>;
  parts?: CompactSkillPartEntry[];
  hit?: boolean;
  supportContext?: 'attack' | 'spell';
  additionalGrantedEffectIds?: string[];
  astypes?: Array<{ id?: string; st: string[]; mst?: string[]; cbs?: number | boolean }>;
  imt?: number | boolean;
  sgo?: number | boolean;
  cbs?: number | boolean;
  ut?: number | boolean;
  geid?: string;
}

export interface CompactGemsPayload {
  game: GameId;
  count: number;
  gems: CompactGemEntry[];
  /** Same-ID replacements for historical PoE 2 trees only. */
  pre1Gems?: CompactGemEntry[];
}

const KIND_MAP: Record<CompactTreeNode['k'], PassiveNode['kind']> = {
  s: 'small',
  n: 'notable',
  K: 'keystone',
  M: 'mastery',
  J: 'jewel',
  S: 'start',
};

const loadedGemsFlag: Partial<Record<GameId, boolean>> = {};

const getClassesFallback = (game: GameId): CharacterClassDef[] => getClassesForGame(game);

export const OFFICIAL_TREE_FILES: Record<GameId, string> = {
  poe1: 'poe1-tree-3_30.json',
  poe2: 'poe2-tree-1_0.json',
};

export const OFFICIAL_CLASSES_FILES: Record<GameId, string> = {
  poe1: 'poe1-classes.json',
  poe2: 'poe2-classes.json',
};

import {
  DataFetchHttpError,
  fetchVersionedDataBytes,
  fetchVersionedDataJson,
  getDataManifest,
  loadDataManifest,
  registerDataManifest,
  resolveTreeFileFromManifest,
  resolveVersionedDataUrl,
  type DataManifest,
  type DataManifestGame,
} from './manifestResolver.js';

export {
  getDataManifest,
  loadDataManifest,
  registerDataManifest,
  resolveTreeFileFromManifest,
  resolveVersionedDataUrl,
  type DataManifest,
  type DataManifestGame,
};

const normalizeVersionKey = (version?: string): string =>
  String(version ?? '').trim().toLowerCase().replace(/^v/, '').replace(/[.-]/g, '_');

/** Lists manifest tree versions in descending numeric semantic-version order. */
export function getAvailableTreeVersions(game: GameId, manifest?: DataManifest | null): string[] {
  const trees = (manifest ?? getDataManifest())?.games?.[game]?.trees;
  return Object.keys(trees ?? {}).sort((a, b) => {
    const left = normalizeVersionKey(a).split('_').map(Number);
    const right = normalizeVersionKey(b).split('_').map(Number);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      const difference = (right[i] ?? 0) - (left[i] ?? 0);
      if (difference) return difference;
    }
    return b.localeCompare(a);
  });
}

export const OFFICIAL_GEMS_FILES: Record<GameId, string> = {
  poe1: 'poe1-gems.json',
  poe2: 'poe2-gems.json',
};

/**
 * Official PoE 1 anoint-only (`isBlighted = true`) notables from upstream PoB1 `TreeData/3_30/tree.lua`.
 * Compact `poe1-tree-*.json` files omit disconnected Blighted notables, so we hydrate them off-canvas
 * so amulet/boot/helmet `Allocates <Notable>` enchants (e.g. `Force of Darkness`, `Tranquility`,
 * `Tenacity`, `Crusader`, `Cleansed Thoughts`, `Way of the Warrior`) resolve across all tree versions.
 */
const POE1_BLIGHTED_ANOINT_NOTABLES: ReadonlyArray<{
  id: number;
  en: string;
  stats: readonly string[];
}> = [
  { id: 203, en: 'Vinespike Cordial', stats: ['Inflict a Grasping Vine on Hit against Enemies with fewer than 8 Grasping Vines during Effect of any Life Flask'] },
  { id: 1365, en: 'Knowledge Barrier', stats: ['6% increased Energy Shield Recharge Rate for each different type of Mastery you have Allocated'] },
  { id: 3195, en: 'Legacy of the Wilds', stats: ['Tinctures have 40% increased effect while at or above 10 stacks of Mana Burn'] },
  { id: 4354, en: 'Beacon of Hope', stats: ['80% increased Area of Effect of Aura Skills'] },
  { id: 5574, en: 'Force of Darkness', stats: ['Damage Penetrates 15% Chaos Resistance'] },
  { id: 5624, en: 'Crusader', stats: ['8% increased maximum Mana', 'Transfiguration of Mind'] },
  { id: 13739, en: 'Always Angry', stats: ['+8 to Minimum Rage'] },
  { id: 14079, en: 'Wood, Stone, and Spell', stats: ['10% increased effect of Arcane Surge on you per Summoned Totem'] },
  { id: 14587, en: 'Adaptive Steel', stats: ["5% chance to Defend with 200% of Armour for each time you've been Hit by an Enemy Recently, up to 30%"] },
  { id: 16246, en: 'Tranquility', stats: ['5% increased maximum Energy Shield', 'Transfiguration of Soul'] },
  { id: 20605, en: 'No Forgiveness', stats: ['20% chance for used Retaliation Skills to remain Usable and not consume a Cooldown Use'] },
  { id: 23549, en: 'Incorporeal', stats: ['Elusive on you reduces in effect 50% slower', 'Elusive is removed from you at 20% effect'] },
  { id: 24358, en: 'Selective Precision', stats: ['First and Final shots of Barrage sequences fire Projectiles that Return to you'] },
  { id: 27781, en: 'Worship the Blightheart', stats: ['Create Fungal Ground instead of Consecrated Ground'] },
  { id: 32853, en: "Sione's Ambition", stats: ['Strike Skills which target additional Enemies can do so from 40% further away'] },
  { id: 33722, en: 'Hollow Effigy', stats: ['Your Offering Skills do not require a Corpse'] },
  { id: 37512, en: 'Bastion of Faith', stats: ['Consecrated Ground you create also grants 50% reduced duration of Damaging Ailments on you'] },
  { id: 38706, en: 'Way of the Warrior', stats: ['16% increased Melee Damage', '16% increased Armour', '+16 to maximum Life', '+30 to Strength'] },
  { id: 40849, en: 'Persistence', stats: ['-10 Physical Damage taken from Hits', '-1 Physical Damage taken from Hits per Level'] },
  { id: 41169, en: 'Jagged Wounds', stats: ["20% increased Maximum total Life Recovery per second from Leech if you've dealt a Critical Strike recently"] },
  { id: 41307, en: 'Deadly Inclinations', stats: ['18% increased Evasion Rating', '+12 to maximum Life', '16% increased Projectile Damage', '+30 to Dexterity'] },
  { id: 51360, en: 'Mixed Munitions', stats: ['5% increased Cooldown Recovery Rate for throwing Traps per Mine Detonated Recently'] },
  { id: 52282, en: 'Tenacity', stats: ['5% increased maximum Life', 'Transfiguration of Body'] },
  { id: 53759, en: 'Cleansed Thoughts', stats: ['Chaos Resistance is doubled'] },
  { id: 56146, en: 'Deliberate Brutality', stats: ['Impales you inflict gain 50% increased Effect once 1 second of Duration has expired'] },
  { id: 56207, en: 'Hardened Scars', stats: ['15% increased Life Recovery from Flasks', '25% less Damage over Time taken during Effect of any Life Flask'] },
  { id: 56274, en: 'Lasting Tempest', stats: ['50% increased Duration of Elemental Ailments on Enemies'] },
  { id: 57006, en: 'Vengeant Cascade', stats: ['Returning Projectiles have 150% increased Speed'] },
  { id: 62596, en: 'Mystic Talents', stats: ['16% increased Spell Damage', '+14 to maximum Energy Shield', '25% increased Mana Regeneration Rate', '+30 to Intelligence'] },
  { id: 64217, en: 'Aspect of Stone', stats: ['20% chance to Avoid Physical Damage from Hits'] },
];

/**
 * Official PoE 1 Forbidden Flesh / Forbidden Flame exclusive ascendancy notables from upstream PoB1
 * `TreeData/3_30/tree.lua` (disconnected nodes omitted by compact `poe1-tree-*.json`).
 */
export interface Poe1HiddenForbiddenNotableDef {
  id: number;
  classId: 'Witch' | 'Ranger' | 'Duelist' | 'Marauder' | 'Templar' | 'Shadow' | 'Scion';
  en: string;
  zh: string;
  zhTw: string;
  stats: readonly string[];
  statsZh: readonly string[];
  statsZhTw: readonly string[];
}

export const POE1_FORBIDDEN_ASCENDANCY_NOTABLES: ReadonlyArray<Poe1HiddenForbiddenNotableDef> = [
  {
    id: 18054,
    classId: 'Ranger',
    en: 'Fury of Nature',
    zh: '自然之怒',
    zhTw: '自然之怒',
    stats: [
      'Non-Damaging Elemental Ailments you inflict spread to nearby enemies within 2 metres',
      'Non-Damaging Elemental Ailments you inflict have 100% more Effect',
    ],
    statsZh: [
      '你造成的非伤害性元素异常状态会扩散至附近 2 米内的敌人',
      '你造成的非伤害性元素异常状态效果总增 100%',
    ],
    statsZhTw: [
      '你造成的非傷害型元素異常狀態會擴散至附近 2 公尺內的敵人',
      '你造成的非傷害型元素異常狀態獲得 100% 更多效果',
    ],
  },
  {
    id: 19355,
    classId: 'Scion',
    en: 'Unleashed Potential',
    zh: '潜能解放',
    zhTw: '潛能解放',
    stats: [
      '400% increased Endurance, Frenzy and Power Charge Duration',
      '25% chance to gain a Power, Frenzy or Endurance Charge on Kill',
      '+1 to Maximum Endurance Charges',
      '+1 to Maximum Frenzy Charges',
      '+1 to Maximum Power Charges',
    ],
    statsZh: [
      '耐力球、狂怒球和暴击球的持续时间延长 400%',
      '击败敌人时有 25% 几率获得一个暴击球、狂怒球或耐力球',
      '+1 最大耐力球数量',
      '+1 最大狂怒球数量',
      '+1 最大暴击球数量',
    ],
    statsZhTw: [
      '增加 400% 耐力球、狂怒球與暴擊球持續時間',
      '擊殺時有 25% 機率獲得暴擊球、狂怒球或耐力球',
      '+1 最大耐力球',
      '+1 最大狂怒球',
      '+1 最大暴擊球',
    ],
  },
  {
    id: 27602,
    classId: 'Witch',
    en: 'Nine Lives',
    zh: '九命猫魂',
    zhTw: '九命貓魂',
    stats: [
      '25% of Damage taken Recouped as Life, Mana and Energy Shield',
      'Recoup Effects instead occur over 3 seconds',
    ],
    statsZh: [
      '承受伤害的 25% 吸纳为生命、魔力和能量护盾',
      '吸纳效果改为在 3 秒内恢复',
    ],
    statsZhTw: [
      '承受傷害的 25% 吸納為生命、魔力與能量護盾',
      '吸納效果改為在 3 秒內恢復',
    ],
  },
  {
    id: 42469,
    classId: 'Duelist',
    en: 'Fatal Flourish',
    zh: '致命华舞',
    zhTw: '致命華舞',
    stats: [
      'Final Repeat of Attack Skills deals 60% more Damage',
      'Non-Travel Attack Skills Repeat an additional Time',
    ],
    statsZh: [
      '攻击技能的最后一次重复造成 60% 更多伤害',
      '非位移类攻击技能额外重复一次',
    ],
    statsZhTw: [
      '攻擊技能的最後一次重複造成 60% 更多傷害',
      '非位移攻擊技能額外重複一次',
    ],
  },
  {
    id: 52435,
    classId: 'Marauder',
    en: 'Indomitable Resolve',
    zh: '不屈决意',
    zhTw: '不屈決意',
    stats: ['Deal 10% less Damage', 'Take 25% less Damage'],
    statsZh: ['造成的伤害总降 10%', '承受的伤害总降 25%'],
    statsZhTw: ['減少 10% 更多造成的傷害', '承受 25% 更少傷害'],
  },
  {
    id: 5029,
    classId: 'Marauder',
    en: "Tawhoa, Forest's Strength",
    zh: '塔赫亚，森林之力',
    zhTw: '塔赫亞，森林之力',
    stats: ["Grants Level 20 Tawhoa's Chosen"],
    statsZh: ['触发 20 级 塔赫亚的选民'],
    statsZhTw: ['賦予等級 20 塔赫亞的天選'],
  },
  {
    id: 57331,
    classId: 'Shadow',
    en: 'Harness the Void',
    zh: '驾驭虚空',
    zhTw: '駕馭虛空',
    stats: [
      '27% chance to gain 25% of Non-Chaos Damage with Hits as Extra Chaos Damage',
      '13% chance to gain 50% of Non-Chaos Damage with Hits as Extra Chaos Damage',
      '7% chance to gain 100% of Non-Chaos Damage with Hits as Extra Chaos Damage',
    ],
    statsZh: [
      '击中时有 27% 几率获得 25% 非混沌伤害的额外混沌伤害',
      '击中时有 13% 几率获得 50% 非混沌伤害的额外混沌伤害',
      '击中时有 7% 几率获得 100% 非混沌伤害的额外混沌伤害',
    ],
    statsZhTw: [
      '擊中時有 27% 機率獲得等同 25% 非混沌傷害的額外混沌傷害',
      '擊中時有 13% 機率獲得等同 50% 非混沌傷害的額外混沌傷害',
      '擊中時有 7% 機率獲得等同 100% 非混沌傷害的額外混沌傷害',
    ],
  },
  {
    id: 57568,
    classId: 'Templar',
    en: 'Searing Purity',
    zh: '灼世净光',
    zhTw: '灼世淨光',
    stats: [
      '45% of Chaos Damage taken as Fire Damage',
      '45% of Chaos Damage taken as Lightning Damage',
    ],
    statsZh: [
      '承受的混沌伤害中 45% 视为火焰伤害',
      '承受的混沌伤害中 45% 视为闪电伤害',
    ],
    statsZhTw: [
      '承受的 45% 混沌傷害視為火焰傷害',
      '承受的 45% 混沌傷害視為閃電傷害',
    ],
  },
];

/**
 * Official PoE 2 distilled anoint-only notables from upstream PoB2 `TreeData/0_5/tree.lua`
 * omitted by compact `poe2-tree-0_5.json`.
 */
export const POE2_DISTILLED_ANOINT_NOTABLES: ReadonlyArray<{
  id: number; en: string; zh: string; zhTw: string;
  x: number; y: number; group: number;
  stats: string[]; statsZh: string[]; statsZhTw: string[];
}> = [
  {
    "id": 3663,
    "en": "Kaom's Blessing",
    "zh": "冈姆祝福",
    "zhTw": "岡姆祝福",
    "x": -6371,
    "y": -1832,
    "group": 330,
    "stats": [
      "The next Fire Spell you cast yourself after using a Warcry is Ancestrally Boosted"
    ],
    "statsZh": [
      "使用战吼后，你自行施放的下一个火焰法术获得先祖强化"
    ],
    "statsZhTw": [
      "使用戰吼後，你自行施放的下一個火焰法術獲得先祖強化"
    ]
  },
  {
    "id": 10169,
    "en": "Unfettered",
    "zh": "无拘无束",
    "zhTw": "無拘無束",
    "x": -5238,
    "y": 5103,
    "group": 434,
    "stats": [
      "50% increased Armour while Bleeding",
      "10% increased Movement Speed while Sprinting"
    ],
    "statsZh": [
      "流血时护甲提高 50%",
      "奔跑时移动速度提高 10%"
    ],
    "statsZhTw": [
      "流血時護甲提高 50%",
      "奔跑時移動速度提高 10%"
    ]
  },
  {
    "id": 11184,
    "en": "Zarokh's Gift",
    "zh": "扎洛卡之赠",
    "zhTw": "扎洛卡之贈",
    "x": -2697,
    "y": -12039,
    "group": 637,
    "stats": [
      "Sinister Jewel Socket"
    ],
    "statsZh": [
      "恶劣珠宝插槽"
    ],
    "statsZhTw": [
      "惡劣珠寶插槽"
    ]
  },
  {
    "id": 13844,
    "en": "Growing Peril",
    "zh": "危在旦夕",
    "zhTw": "危在旦夕",
    "x": 2768,
    "y": 0,
    "group": 1024,
    "stats": [
      "1% increased Chaos Damage over Time per Volatility"
    ],
    "statsZh": [
      "每点易变使混沌持续伤害提高 1%"
    ],
    "statsZhTw": [
      "每點易變使混沌持續傷害提高 1%"
    ]
  },
  {
    "id": 17696,
    "en": "Augmented Flesh",
    "zh": "增幅血肉",
    "zhTw": "增幅血肉",
    "x": -1350,
    "y": 5917,
    "group": 741,
    "stats": [
      "Grants 2 additional Skill Slots"
    ],
    "statsZh": [
      "获得 2 个额外技能栏位"
    ],
    "statsZhTw": [
      "獲得 2 個額外技能欄位"
    ]
  },
  {
    "id": 20495,
    "en": "Dark Entropy",
    "zh": "黑暗熵增",
    "zhTw": "黑暗熵增",
    "x": -1179,
    "y": -2058,
    "group": 750,
    "stats": [
      "Withered also causes enemies to deal 1% reduced Damage"
    ],
    "statsZh": [
      "凋零还使敌人造成的伤害降低 1%"
    ],
    "statsZhTw": [
      "凋零還使敵人造成的傷害降低 1%"
    ]
  },
  {
    "id": 20686,
    "en": "Paragon",
    "zh": "典范",
    "zhTw": "典範",
    "x": 1349,
    "y": 2325,
    "group": 914,
    "stats": [
      "+5% to Quality of all Skills",
      "+5 to all Attributes"
    ],
    "statsZh": [
      "所有技能的品质 +5%",
      "所有属性 +5"
    ],
    "statsZhTw": [
      "所有技能的品質 +5%",
      "所有屬性 +5"
    ]
  },
  {
    "id": 21251,
    "en": "Replenishing Horde",
    "zh": "兽群衍生",
    "zhTw": "獸群衍生",
    "x": -4261,
    "y": -5204,
    "group": 506,
    "stats": [
      "25% Chance to revive a random Permanent Minion whenever you use a Command Skill",
      "25% Surpassing Chance to gain a Puppet Master stack whenever you use a Command Skill"
    ],
    "statsZh": [
      "每次使用命令技能时，有 25% 的几率复活一个随机永久召唤生物",
      "每次使用命令技能时，有 25% 的超额几率获得一层傀儡大师"
    ],
    "statsZhTw": [
      "每次使用命令技能時，有 25% 的機率復活一個隨機永久召喚生物",
      "每次使用命令技能時，有 25% 的超額機率獲得一層傀儡大師"
    ]
  },
  {
    "id": 22726,
    "en": "Storm's Rebuke",
    "zh": "风暴斥责",
    "zhTw": "風暴斥責",
    "x": 9458,
    "y": -3946,
    "group": 1462,
    "stats": [
      "Fully Broken Armour you inflict also increases Cold and Lightning Damage Taken from Hits"
    ],
    "statsZh": [
      "你施加的完全破甲还会提高击中造成的冰霜和闪电承受伤害"
    ],
    "statsZhTw": [
      "你施加的完全破甲還會提高擊中造成的冰冷和閃電承受傷害"
    ]
  },
  {
    "id": 26214,
    "en": "Dominion",
    "zh": "主宰",
    "zhTw": "主宰",
    "x": 3129,
    "y": -6970,
    "group": 1060,
    "stats": [
      "50% reduced effect of Archon Buffs on you",
      "Archon Buffs have no recovery period after you lose one"
    ],
    "statsZh": [
      "你身上的执政官增益效果降低 50%",
      "失去执政官增益效果后不再有恢复间隔"
    ],
    "statsZhTw": [
      "你身上的執政官增益效果降低 50%",
      "失去執政官增益效果後不再有恢復間隔"
    ]
  },
  {
    "id": 27704,
    "en": "Grace of the Ancestors",
    "zh": "先祖之恩",
    "zhTw": "先祖之恩",
    "x": 9054,
    "y": 1471,
    "group": 1446,
    "stats": [
      "10% increased Attack Speed",
      "Every Rage also grants 1% increased Evasion Rating"
    ],
    "statsZh": [
      "攻击速度加快 10%",
      "每点怒火还使闪避值提高 1%"
    ],
    "statsZhTw": [
      "攻擊速度加快 10%",
      "每點怒火還使閃避值提高 1%"
    ]
  },
  {
    "id": 27779,
    "en": "Lord of the Squall",
    "zh": "狂风领主",
    "zhTw": "狂風領主",
    "x": 239,
    "y": -10148,
    "group": 841,
    "stats": [
      "Grant Elemental Archon to your Minions for 5 seconds when they Revive"
    ],
    "statsZh": [
      "召唤生物复活时，给予其元素执政官，持续 5 秒"
    ],
    "statsZhTw": [
      "召喚生物復活時，給予其元素執政官，持續 5 秒"
    ]
  },
  {
    "id": 35046,
    "en": "Mystic Avalanche",
    "zh": "神秘雪崩",
    "zhTw": "神秘雪崩",
    "x": 1168,
    "y": -2023,
    "group": 900,
    "stats": [
      "Final Echo of Cascadable Spells also Cascades to either side of the targeted Area along a random axis"
    ],
    "statsZh": [
      "可连锁轰击法术的最后一次回响还会沿随机轴向目标区域两侧连锁轰击"
    ],
    "statsZhTw": [
      "可連鎖轟擊法術的最後一次迴響還會沿隨機軸向目標區域兩側連鎖轟擊"
    ]
  },
  {
    "id": 37846,
    "en": "Bastion of Light",
    "zh": "光明堡垒",
    "zhTw": "光明堡壘",
    "x": -9079,
    "y": 2755,
    "group": 181,
    "stats": [
      "Blind Enemies 3 metres in front of you every 0.25 seconds while your Shield is raised",
      "Raise Shield inflicts Parried for 2 seconds on Hit"
    ],
    "statsZh": [
      "举盾时，每 0.25 秒致盲前方 3 米内的敌人",
      "举盾击中时施加招架，持续 2 秒"
    ],
    "statsZhTw": [
      "舉盾時，每 0.25 秒致盲前方 3 公尺內的敵人",
      "舉盾擊中時施加招架，持續 2 秒"
    ]
  },
  {
    "id": 37967,
    "en": "Desert's Scorn",
    "zh": "沙漠之蔑",
    "zhTw": "沙漠之蔑",
    "x": -2596,
    "y": 24,
    "group": 647,
    "stats": [
      "Enemies standing on Chilled Ground take 25% increased Fire Damage",
      "Enemies standing on Ignited Ground take 25% increased Cold Damage"
    ],
    "statsZh": [
      "冰缓地面上的敌人承受的火焰伤害提高 25%",
      "燃烧地面上的敌人承受的冰霜伤害提高 25%"
    ],
    "statsZhTw": [
      "冰緩地面上的敵人承受的火焰傷害提高 25%",
      "燃燒地面上的敵人承受的冰冷傷害提高 25%"
    ]
  },
  {
    "id": 39568,
    "en": "Magnum Opus",
    "zh": "杰作",
    "zhTw": "傑作",
    "x": 6360,
    "y": 6827,
    "group": 1284,
    "stats": [
      "Charms applied to you have 100% increased Effect per empty Charm slot"
    ],
    "statsZh": [
      "每个空护符栏位使你身上的护符效果提高 100%"
    ],
    "statsZhTw": [
      "每個空護符欄位使你身上的護符效果提高 100%"
    ]
  },
  {
    "id": 56666,
    "en": "Thaumaturgic Generator",
    "zh": "奇术发生器",
    "zhTw": "奇術發生器",
    "x": -1406,
    "y": 2428,
    "group": 734,
    "stats": [
      "Grants Thaumaturgical Dynamism"
    ],
    "statsZh": [
      "获得奇术活力"
    ],
    "statsZhTw": [
      "獲得奇術活力"
    ]
  }
];

const CJK_CHAR_RE = /[\u4e00-\u9fff]/;

function sanitizePoe2ClassOptionStatZh(zhLine: string, enLine: string): string | undefined {
  let cleaned = zhLine
    .replace(/\[(?:[^|\]]+\|)([^\]]+)\]/g, '$1')
    .trim();
  // Strip mislabeled local-equipment prefixes (e.g. "该装备的护甲提高 16%") on global passive stats.
  if (!/\b(?:on this item|local)\b/i.test(enLine)) {
    cleaned = cleaned.replace(/^该装备的(护甲|闪避值?|能量护盾)/, '$1');
  }
  return CJK_CHAR_RE.test(cleaned) ? cleaned : undefined;
}

/** Maps a legacy/shadow PoE 2 class-option or merged 1.0.1 node ID back to its canonical primary node ID. */
export function resolveCanonicalPassiveNodeId(tree: PassiveTreeData, nodeId: number): number {
  const existing = tree.nodes[nodeId];
  if (existing) return existing.shadowOfNodeId ?? nodeId;
  // PoE 2 1.0.1 merged Stormweaver's Shaper of Winter (18849) into centered Shaper of Storms (39640)
  // within the shared `1_0` treeVersion. Remap retired 18849 -> 39640 while preserving 18849 on `0_5`.
  if (
    tree.game === 'poe2' &&
    tree.version.startsWith('1_') &&
    nodeId === 18849 &&
    tree.nodes[39640]?.ascendancyId === 'Stormweaver'
  ) {
    return 39640;
  }
  return nodeId;
}

/**
 * Projects a PoE 2 switchable passive node onto the active `ascendancyId` / `classId` option
 * (name, stats, and localized display lines). Returns `node` unchanged when no override applies.
 */
export function resolvePassiveNodeForClass(
  node: PassiveNode,
  game: GameId,
  classId?: string,
  ascendancyId?: string,
): PassiveNode {
  if (game !== 'poe2' || !node.classOptions) return node;
  const opt =
    (ascendancyId ? node.classOptions[ascendancyId] : undefined) ??
    (classId ? node.classOptions[classId] : undefined);
  if (!opt) return node;
  return {
    ...node,
    name: {
      en: opt.name,
      zh: opt.nameZh ?? opt.name,
      ...(opt.nameZhTw ? { zhTw: opt.nameZhTw } : {}),
    },
    stats: opt.stats,
    // Replace rather than inherit default-class localized lines so UI never mixes default & override classes.
    statsZh: opt.statsZh,
    statsZhTw: opt.statsZhTw,
  };
}

export function hydrateCompactTree(payload: CompactTreePayload): PassiveTreeData {
  const nodes: Record<number, PassiveNode> = {};
  for (const cn of payload.nodes) {
    // Older clients read the effect ID from uc. Keep one prerequisite even when
    // both formats are present, and retain any additional node requirements.
    const requiredIds = cn.vr
      ? [...new Set([...(cn.uc?.n ?? []), cn.vr.e])]
      : cn.uc?.n.slice();
    nodes[cn.id] = {
      id: cn.id,
      ...(cn.sid ? { stringId: cn.sid } : {}),
      name: { en: cn.en, zh: cn.zh ?? cn.en, ...(cn.tw ? { zhTw: cn.tw } : {}) },
      kind: KIND_MAP[cn.k],
      x: cn.x,
      y: cn.y,
      group: cn.g,
      orbit: cn.o,
      orbitRadius: cn.r,
      angle: cn.a,
      stats: cn.st ?? [],
      statsZh: cn.sz?.map((line, i) => interpolateLocaleStat(line, cn.st?.[i] ?? '')),
      adjacent: cn.adj,
      classStartId: cn.cs,
      ascendancyId: cn.asc,
      ...(cn.ve ? { variantEffects: cn.ve.map(v => ({
        id: v.id,
        name: { en: v.en, zh: v.zh ?? v.en, ...(v.tw ? { zhTw: v.tw } : {}) },
        stats: v.st,
        statsZh: v.sz,
        statsZhTw: v.stz,
      })) } : {}),
      ...(requiredIds ? { unlockConstraint: { ...(cn.uc?.asc ? { ascendancy: cn.uc.asc } : {}), nodes: requiredIds } } : {}),
      ...(cn.vr ? { variantRequirement: { effectId: cn.vr.e, nodeId: cn.vr.n } } : {}),
      ...(cn.hc ? { isHideConnection: true } : {}),
      ...(cn.ows ? { isOnlyWeaponSet: true } : {}),
      ...(cn.qr ? { isQuestReward: true } : {}),
      ...(cn.qf ? { isQuestFlagNode: true } : {}),
      ...(cn.stz ? { statsZhTw: cn.stz } : {}),
      ...(cn.fa ? { isFreeAllocate: true } : {}),
      ...(cn.mc ? { isMultipleChoice: true } : {}),
      ...(cn.mco ? { isMultipleChoiceOption: true } : {}),
      masteryEffects: cn.me?.map((m) => ({
        id: m.id,
        stats: m.st,
        statsZh: m.sz?.map((line, i) => interpolateLocaleStat(line, m.st[i] ?? '')),
      })),
      ...(cn.co
        ? {
            classOptions: Object.fromEntries(
              Object.entries(cn.co).map(([cls, opt]) => [cls, {
                name: opt.en, nameZh: opt.zh, nameZhTw: opt.zhTw,
                stats: opt.st,
                statsZh: opt.sz?.map((line, i) => {
                  const enLine = opt.st[i] ?? '';
                  const interpolated = interpolateLocaleStat(line, enLine);
                  return sanitizePoe2ClassOptionStatZh(interpolated, enLine) ?? interpolated;
                }),
                statsZhTw: opt.szTw?.map((line, i) => interpolateLocaleStat(line, opt.st[i] ?? '')),
              }]),
            ),
          }
        : {}),
    };
  }

  // PoE 2 compact trees (0_1–0_5) include same-(x, y) shadow nodes with zero incoming graph
  // references alongside `co` (`classOptions`) primary nodes (Huntress / Druid / Witch / Abyssal Lich).
  // Mark shadows so canvas/search/hit-test skip them while preserving `tree.nodes[shadowId]` for
  // legacy lookups and merging valid localized shadow metadata into the primary node's `classOptions`.
  if (payload.game === 'poe2') {
    const byCoord = new Map<string, PassiveNode[]>();
    const hasIncomingEdge = new Set<number>();
    for (const node of Object.values(nodes)) {
      for (const dstId of node.adjacent) {
        hasIncomingEdge.add(dstId);
      }
      if (node.x <= -90000 || node.y <= -90000) continue;
      const key = `${Math.round(node.x * 10)}:${Math.round(node.y * 10)}`;
      let bucket = byCoord.get(key);
      if (!bucket) {
        bucket = [];
        byCoord.set(key, bucket);
      }
      bucket.push(node);
    }
    for (const bucket of byCoord.values()) {
      if (bucket.length < 2) continue;
      const primary = bucket.find((n) => n.classOptions && Object.keys(n.classOptions).length > 0);
      if (!primary?.classOptions) continue;
      const optionEntries = Object.entries(primary.classOptions);
      for (const candidate of bucket) {
        if (candidate === primary) continue;
        if (candidate.classOptions && Object.keys(candidate.classOptions).length > 0) continue;
        if (hasIncomingEdge.has(candidate.id)) continue;
        candidate.isClassOptionShadow = true;
        candidate.shadowOfNodeId = primary.id;
        const matched =
          optionEntries.find(([, opt]) => opt.name === candidate.name.en) ??
          (optionEntries.length === 1 ? optionEntries[0] : undefined);
        if (!matched) continue;
        const [, opt] = matched;
        opt.shadowNodeId = candidate.id;
        const zhName = candidate.name.zh?.trim();
        if (zhName && zhName !== candidate.name.en && CJK_CHAR_RE.test(zhName)) {
          opt.nameZh ??= zhName;
        }
        const zhTwName = candidate.name.zhTw?.trim();
        if (zhTwName && zhTwName !== candidate.name.en && CJK_CHAR_RE.test(zhTwName)) {
          opt.nameZhTw ??= zhTwName;
        }
        if (candidate.statsZh && candidate.statsZh.length === opt.stats.length) {
          const sanitized = candidate.statsZh.map((zhLine, i) =>
            sanitizePoe2ClassOptionStatZh(zhLine, opt.stats[i] ?? ''),
          );
          if (sanitized.some(Boolean)) {
            opt.statsZh ??= sanitized.map((line, i) => line ?? opt.stats[i] ?? '');
          }
        }
      }
    }
  }

  const groups: Record<number, { x: number; y: number }> = { ...payload.groups };
  if (payload.game === 'poe1') {
    unfoldCollapsedPoe1BloodlineNodes(nodes, groups);
    for (const bn of POE1_BLIGHTED_ANOINT_NOTABLES) {
      if (!nodes[bn.id]) {
        nodes[bn.id] = {
          id: bn.id,
          name: { en: bn.en, zh: bn.en },
          kind: 'notable',
          x: -99999,
          y: -99999,
          stats: [...bn.stats],
          adjacent: [],
        };
      }
    }
    for (const fn of POE1_FORBIDDEN_ASCENDANCY_NOTABLES) {
      if (!nodes[fn.id]) {
        nodes[fn.id] = {
          id: fn.id,
          name: { en: fn.en, zh: fn.zh, zhTw: fn.zhTw },
          kind: 'notable',
          x: -99999,
          y: -99999,
          stats: [...fn.stats],
          statsZh: [...fn.statsZh],
          statsZhTw: [...fn.statsZhTw],
          adjacent: [],
        };
      }
    }
  } else if (payload.game === 'poe2') {
    for (const dn of POE2_DISTILLED_ANOINT_NOTABLES) {
      if (!nodes[dn.id]) {
        nodes[dn.id] = {
          id: dn.id,
          name: { en: dn.en, zh: dn.zh, zhTw: dn.zhTw },
          kind: 'notable', x: dn.x, y: dn.y, group: dn.group, orbit: 0,
          stats: [...dn.stats], statsZh: [...dn.statsZh], statsZhTw: [...dn.statsZhTw],
          adjacent: [],
        };
      }
      groups[dn.group] ??= { x: dn.x, y: dn.y };
    }
  }

  const tree: PassiveTreeData = {
    game: payload.game,
    version: payload.version,
    isOfficialFull: true,
    bounds: payload.bounds,
    groups,
    nodes,
    classStartNodeIds: payload.classStartNodeIds,
  };
  applyLocaleOverlayToTree(tree);
  // Enrich after the overlay so historical/cached payloads also have all three locales.
  if (payload.game === 'poe2') {
    for (const dn of POE2_DISTILLED_ANOINT_NOTABLES) {
      const node = nodes[dn.id]!;
      if (!node.name.zh || node.name.zh === node.name.en) node.name.zh = dn.zh;
      node.name.zhTw ??= dn.zhTw;
      node.statsZh ??= [...dn.statsZh];
      node.statsZhTw ??= [...dn.statsZhTw];
    }
    tree.bounds = {
      minX: Math.min(payload.bounds.minX, ...POE2_DISTILLED_ANOINT_NOTABLES.map(n => n.x)),
      maxX: Math.max(payload.bounds.maxX, ...POE2_DISTILLED_ANOINT_NOTABLES.map(n => n.x)),
      minY: Math.min(payload.bounds.minY, ...POE2_DISTILLED_ANOINT_NOTABLES.map(n => n.y)),
      maxY: Math.max(payload.bounds.maxY, ...POE2_DISTILLED_ANOINT_NOTABLES.map(n => n.y)),
    };
  }
  return tree;
}

/**
 * Lazily fetches and hydrates the full official passive tree from static
 * `/data/*.json` assets. The filename is resolved from `manifest.json` when
 * available (so future `1_0` / season trees ship without client changes), with a
 * graceful fallback to `OFFICIAL_TREE_FILES` in unit tests / offline builds.
 *
 * Pass `treeVersion` to load a specific historical tree (keeps old share links
 * rendering their original passives).
 */
export async function loadOfficialTree(
  game: GameId,
  basePath = '/data',
  treeVersion?: string,
): Promise<PassiveTreeData> {
  // Optional constants hydrate independently; a missing asset never blocks the tree.
  void loadOfficialGameConstants(game, basePath);
  const isExplicitLatest = treeVersion === 'latest';
  const requested = isExplicitLatest ? '' : normalizeVersionKey(treeVersion);

  if (requested && hasOfficialTreeLoaded(game, requested)) {
    return getTreeForGame(game, requested);
  }
  if (isExplicitLatest && hasOfficialTreeLoaded(game, 'latest')) {
    return getTreeForGame(game);
  }
  if (!requested && !isExplicitLatest && hasOfficialTreeLoaded(game)) {
    return getTreeForGame(game);
  }

  const manifest = await loadDataManifest(basePath);
  const manifestLatest = manifest?.games?.[game]?.latestTreeVersion;
  if (manifestLatest) setLatestTreeVersion(game, manifestLatest);
  if (isExplicitLatest && manifestLatest && hasOfficialTreeLoaded(game, manifestLatest)) {
    return getTreeForGame(game, manifestLatest);
  }
  const file =
    resolveTreeFileFromManifest(manifest, game, isExplicitLatest ? undefined : treeVersion) ??
    OFFICIAL_TREE_FILES[game];
  let payload: CompactTreePayload;
  try {
    payload = await fetchVersionedDataJson<CompactTreePayload>(basePath, file, manifest);
  } catch (err) {
    if (hasOfficialTreeLoaded(game)) return getTreeForGame(game, isExplicitLatest ? undefined : treeVersion);
    const status = err instanceof DataFetchHttpError ? err.status : 'network';
    throw new Error(`Failed to load official ${game} tree (${status})`);
  }
  const hydrated = hydrateCompactTree(payload);
  // Honour the exact version the caller asked for even if the payload's own version
  // string differs (manifest keys are the source of truth for lookups).
  const tree =
    requested && normalizeVersionKey(hydrated.version) !== requested
      ? { ...hydrated, version: requested }
      : hydrated;
  registerTreeData(tree);
  // Pin the manifest's latest version as the active tree even when we just loaded a
  // historical version for an old share link.
  if (manifestLatest) setLatestTreeVersion(game, manifestLatest);
  return tree;
}

/**
 * Loads the pipeline-provided class/ascendancy table for `game` and registers it
 * so `getClassesForGame` returns dynamic (not hardcoded) classes.
 */
export async function loadOfficialClasses(
  game: GameId,
  basePath = '/data',
): Promise<CharacterClassDef[]> {
  const manifest = await loadDataManifest(basePath);
  const file = manifest?.games?.[game]?.classes ?? OFFICIAL_CLASSES_FILES[game];
  try {
    const payload = await fetchVersionedDataJson<{
      game?: GameId;
      version?: string;
      classes?: CharacterClassDef[];
    }>(basePath, file, manifest);
    const classes = payload?.classes;
    if (!Array.isArray(classes) || classes.length === 0) return getClassesFallback(game);
    applyLocaleOverlayToClasses(game, classes);
    return registerClassesData(game, classes);
  } catch {
    return getClassesFallback(game);
  }
}

function hydrateStringList(list?: string[]): string[] | undefined {
  if (!Array.isArray(list) || list.length === 0) return undefined;
  return list;
}

function hydrateCompiledMods(
  cmods?: CompactCompiledMod[],
  isQuality = false,
): CompiledGemMod[] | undefined {
  if (!Array.isArray(cmods) || cmods.length === 0) return undefined;
  return cmods.map((m) => {
    // Upstream PoB SkillStatMap defines `base_number_of_projectiles` / `base_number_of_arrows`
    // with a `-1` base offset (for the implicit 1st projectile), and `ScorchingRayAltX`'s
    // `fire_beam_additional_stack_damage_+%_final` with a `base = 100` offset. Compact quality-mod
    // export applied those offsets to per-quality values (`0.1 -> -0.9`, `0.2 -> 100.2`). Restore them.
    let value = m.v;
    if (
      isQuality &&
      m.n === 'ProjectileCount' &&
      m.t === 'BASE' &&
      typeof m.v === 'number' &&
      m.v < 0 &&
      m.v > -1
    ) {
      value = Math.round((m.v + 1) * 1000) / 1000;
    } else if (
      isQuality &&
      m.n === 'Damage' &&
      m.t === 'MORE' &&
      typeof m.v === 'number' &&
      m.v >= 100 &&
      m.v < 105 &&
      m.tags?.some((t) => t.type === 'Multiplier' && t.var === 'ScorchingRayofImmolationStageAfterFirst')
    ) {
      value = Math.round((m.v - 100) * 1000) / 1000;
    }
    return {
      name: m.n,
      type: m.t,
      value,
      flags: m.f ?? 0,
      keywordFlags: m.k ?? 0,
      ...(m.tg !== undefined ? { target: m.tg } : {}),
      ...(Array.isArray(m.tags) && m.tags.length > 0
        ? {
            tags: m.tags.map((tag) => {
              // Bridge compact `Multiplier` tags carrying `div` (e.g. Attrition `div: 2`, PoE 2 Trinity
              // `div: 30`, Blood Sacrament `div: 10`, Dauntless `div: 0.25`) to `PerStat` so
              // `evaluateModTags` applies `Math.floor(val / div)` while preserving `limit`/`limitVar`/`limitTotal`.
              const rt = tag as {
                type: string;
                var?: string;
                div?: number;
                limit?: number;
                limitVar?: string;
                limitTotal?: boolean;
              };
              if (
                rt.type === 'Multiplier' &&
                typeof rt.div === 'number' &&
                rt.div > 0 &&
                rt.var
              ) {
                // engine.ts already pre-divides PoE 2 Trinity ResonanceCount (/30),
                // Blood Sacrament ChannelledLifeReservedPerStage (/10), and ShockEffect (/5);
                // strip `div` on the hydrated Multiplier tag so modTagEval does not double-divide
                // until engine.ts removes pre-division (raw poe{1,2}-gems.json still preserves upstream `div`).
                if (
                  (rt.var === 'ResonanceCount' && rt.div === 30) ||
                  (rt.var === 'ChannelledLifeReservedPerStage' && rt.div === 10) ||
                  (rt.var === 'ShockEffect' && rt.div === 5)
                ) {
                  return {
                    type: 'Multiplier' as const,
                    var: rt.var,
                    ...(rt.limit !== undefined ? { limit: rt.limit } : {}),
                    ...(rt.limitVar !== undefined ? { limitVar: rt.limitVar } : {}),
                    ...(rt.limitTotal !== undefined ? { limitTotal: rt.limitTotal } : {}),
                  } as unknown as ModTag;
                }
                return {
                  type: 'PerStat' as const,
                  stat: rt.var,
                  div: rt.div,
                  ...(rt.limit !== undefined ? { limit: rt.limit } : {}),
                  ...(rt.limitVar !== undefined ? { limitVar: rt.limitVar } : {}),
                  ...(rt.limitTotal !== undefined ? { limitTotal: rt.limitTotal } : {}),
                } as unknown as ModTag;
              }
              return tag;
            }),
          }
        : {}),
    };
  });
}

function hydrateSkillData(
  sdata?: Record<string, number | boolean | string>,
): Record<string, number> | undefined {
  if (!sdata || typeof sdata !== 'object' || Array.isArray(sdata)) return undefined;
  if (Object.keys(sdata).length === 0) return undefined;
  return { ...sdata } as Record<string, number>;
}

function hydrateMinionBase(mb?: CompactMinionBase): GemDefinition['minionBase'] | undefined {
  if (!mb || typeof mb !== 'object') return undefined;
  return {
    physicalMin: mb.pMin,
    physicalMax: mb.pMax,
    attacksPerSecond: mb.aps,
    critChance: mb.cc,
    critMultiplier: mb.cm,
    ...(mb.moreAps !== undefined ? { moreAttackSpeedPct: mb.moreAps } : {}),
    ...(mb.ele && Object.keys(mb.ele).length > 0 ? { elementalDamage: mb.ele } : {}),
    ...(mb.limitStat !== undefined ? { limitStat: mb.limitStat } : {}),
    ...(mb.baseLimit !== undefined ? { baseLimit: mb.baseLimit } : {}),
  };
}

function mergeAltIds(
  existing?: string[],
  officialAltIds?: string[],
  officialId?: string,
): string[] | undefined {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (val?: string) => {
    const trimmed = val?.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    if (seen.has(lower)) return;
    seen.add(lower);
    out.push(trimmed);
  };
  if (Array.isArray(existing)) for (const id of existing) push(id);
  if (Array.isArray(officialAltIds)) for (const id of officialAltIds) push(id);
  push(officialId);
  return out.length > 0 ? out : undefined;
}

function hydrateLevelScaling(
  ls?: Record<string, CompactGemLevelEntry>,
  baseLevel?: NonNullable<GemDefinition['levelScaling']>[number],
  referenceLevel = 20,
): GemDefinition['levelScaling'] | undefined {
  if (!ls) return undefined;
  const out: NonNullable<GemDefinition['levelScaling']> = {};
  let count = 0;
  for (const [lvStr, snap] of Object.entries(ls)) {
    const lv = Number(lvStr);
    if (!Number.isFinite(lv)) continue;
    const compiledMods = hydrateCompiledMods(snap.cmods);
    const skillData = hydrateSkillData(snap.sdata);
    out[lv] = {
      ...(snap.bd ? { baseDamage: snap.bd } : {}),
      ...(snap.am !== undefined ? { attackDamageMultiplierPct: snap.am } : {}),
      ...(snap.de !== undefined ? { damageEffectivenessPct: snap.de } : {}),
      ...(snap.mc !== undefined ? { manaCost: snap.mc } : {}),
      ...(snap.rl !== undefined ? { reqLevel: snap.rl } : {}),
      ...(snap.st && snap.st.length > 0 ? { stats: snap.st } : {}),
      ...(compiledMods ? { compiledMods } : {}),
      ...(skillData ? { skillData } : {}),
    };
    count++;
  }
  if (count > 0 && baseLevel && !out[referenceLevel]) out[referenceLevel] = baseLevel;
  // PoE 1 exports display-only entries between numeric damage breakpoints.
  // Complete those entries so an exact-level lookup retains scaled hit damage.
  if (baseLevel?.baseDamage) {
    const damageLevels = Object.keys(out).map(Number).filter(level => out[level]?.baseDamage).sort((a, b) => a - b);
    for (const level of Object.keys(out).map(Number)) {
      if (out[level]!.baseDamage) continue;
      const lower = damageLevels.filter(value => value < level).at(-1);
      const upper = damageLevels.find(value => value > level);
      if (lower === undefined || upper === undefined) continue;
      const fraction = (level - lower) / (upper - lower);
      const damage: Partial<Record<DamageType, [number, number]>> = {};
      for (const type of ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
        const low = out[lower]!.baseDamage?.[type];
        const high = out[upper]!.baseDamage?.[type];
        if (low && high) damage[type] = [Math.round(low[0] + (high[0] - low[0]) * fraction),
          Math.round(low[1] + (high[1] - low[1]) * fraction)];
      }
      out[level]!.baseDamage = damage;
    }
  }
  return count > 0 ? out : undefined;
}

function hydratePartSkillData(
  sdata?: Record<string, number | boolean | string>,
): Record<string, number | boolean | string> | undefined {
  if (!sdata || typeof sdata !== 'object' || Array.isArray(sdata)) return undefined;
  if (Object.keys(sdata).length === 0) return undefined;
  return { ...sdata };
}

function hydratePartLevels(
  ls?: Record<string, CompactGemLevelEntry>,
): Record<number, GemLevelStats> | undefined {
  if (!ls) return undefined;
  const out: Record<number, GemLevelStats> = {};
  let count = 0;
  for (const [lvStr, snap] of Object.entries(ls)) {
    const lv = Number(lvStr);
    if (!Number.isFinite(lv)) continue;
    const compiledMods = hydrateCompiledMods(snap.cmods);
    const skillData = hydratePartSkillData(snap.sdata);
    out[lv] = {
      ...(snap.bd ? { baseDamage: snap.bd } : {}),
      ...(snap.am !== undefined ? { attackDamageMultiplierPct: snap.am } : {}),
      ...(snap.de !== undefined ? { damageEffectivenessPct: snap.de } : {}),
      ...(snap.asm !== undefined ? { attackSpeedMultiplier: snap.asm } : {}),
      ...(snap.cc !== undefined ? { critChance: snap.cc } : {}),
      ...(snap.mc !== undefined ? { manaCost: snap.mc } : {}),
      ...(snap.st && snap.st.length > 0 ? { stats: snap.st } : {}),
      ...(compiledMods ? { compiledMods } : {}),
      ...(skillData ? { skillData } : {}),
    };
    count++;
  }
  return count > 0 ? out : undefined;
}

function hydrateSkillParts(
  parts?: CompactSkillPartEntry[],
): SkillPartDefinition[] | undefined {
  if (!Array.isArray(parts) || parts.length === 0) return undefined;
  return parts.map((p) => {
    const compiledMods = hydrateCompiledMods(p.cmods);
    const skillData = hydratePartSkillData(p.sdata);
    const levels = hydratePartLevels(p.ls);
    return {
      index: p.idx,
      name: p.name,
      ...(p.spell !== undefined ? { spell: p.spell } : {}),
      ...(p.attack !== undefined ? { attack: p.attack } : {}),
      ...(p.melee !== undefined ? { melee: p.melee } : {}),
      ...(p.projectile !== undefined ? { projectile: p.projectile } : {}),
      ...(p.area !== undefined ? { area: p.area } : {}),
      ...(p.hit !== undefined ? { hit: p.hit } : {}),
      ...(p.cc !== undefined ? { critChance: p.cc } : {}),
      ...(p.de !== undefined ? { damageEffectiveness: p.de } : {}),
      ...(p.am !== undefined ? { attackDamageMultiplierPct: p.am } : {}),
      ...(p.asm !== undefined ? { attackSpeedMultiplier: p.asm } : {}),
      ...(p.bd ? { baseDamage: p.bd } : {}),
      ...(compiledMods ? { compiledMods } : {}),
      ...(skillData ? { skillData } : {}),
      ...(levels ? { levels } : {}),
    };
  });
}

interface UpstreamMultiplierTagPatch {
  varName: string;
  limitTotal?: boolean;
  divToPerStat?: number;
}

/**
 * Restores upstream PoB1/PoB2 `Multiplier` tag metadata (`limitTotal = true`, `div = N`) that was
 * omitted when compact `poe1-gems.json` / `poe2-gems.json` payloads were exported.
 */
const UPSTREAM_MULTIPLIER_TAG_PATCHES: Readonly<
  Record<GameId, Readonly<Record<string, readonly UpstreamMultiplierTagPatch[]>>>
> = {
  poe1: {
    poe1_supportfocusedchannelling: [{ varName: 'ChannellingTime', limitTotal: true }],
    poe1_supportexemplar: [{ varName: 'CritRecently', limitTotal: true }],
    poe1_supportinvention: [{ varName: 'PlacedDuration', limitTotal: true }],
    poe1_lightningconduit: [{ varName: 'ShockEffect', divToPerStat: 5 }],
    poe1_galvanicfield: [{ varName: 'ShockEffect', divToPerStat: 5 }],
    poe1_frostblinkaltx: [{ varName: 'ChillEffect', divToPerStat: 5 }],
    poe1_supportbloodsoakedbanner: [{ varName: 'ValourStacks', divToPerStat: 8 }],
    poe1_chainhook: [{ varName: 'Rage', divToPerStat: 5 }],
    poe1_chainhookalty: [{ varName: 'Rage', divToPerStat: 5 }],
    poe1_cleavealtx: [{ varName: 'Rage', divToPerStat: 5 }],
  },
  poe2: {
    poe2_incisionsupport: [{ varName: 'IncisionConsumedRecently', limitTotal: true }],
    poe2_lightningconduit: [{ varName: 'ShockEffect', divToPerStat: 5 }],
  },
};

function patchCompiledModsWithUpstreamTags(
  mods: CompiledGemMod[] | undefined,
  patches: readonly UpstreamMultiplierTagPatch[] | undefined,
): CompiledGemMod[] | undefined {
  if (!mods || !patches || patches.length === 0) return mods;
  return mods.map((m) => {
    if (!m.tags || m.tags.length === 0) return m;
    let changed = false;
    const nextTags = m.tags.map((tag) => {
      if (tag.type !== 'Multiplier') return tag;
      const patch = patches.find((p) => p.varName === tag.var);
      if (!patch) return tag;
      if (patch.divToPerStat !== undefined) {
        changed = true;
        return {
          type: 'PerStat' as const,
          stat: tag.var,
          div: patch.divToPerStat,
          ...(tag.limit !== undefined ? { limit: tag.limit } : {}),
        };
      }
      if (patch.limitTotal && tag.limit !== undefined) {
        const cur = tag as { limitTotal?: boolean };
        if (!cur.limitTotal) {
          changed = true;
          return { ...tag, limitTotal: true } as ModTag;
        }
      }
      return tag;
    });
    return changed ? { ...m, tags: nextTags } : m;
  });
}

function applyUpstreamTagPatchesToGem(
  game: GameId,
  gemId: string,
  compiledMods: CompiledGemMod[] | undefined,
  levelScaling: GemDefinition['levelScaling'] | undefined,
  parts: SkillPartDefinition[] | undefined,
): {
  compiledMods: CompiledGemMod[] | undefined;
  levelScaling: GemDefinition['levelScaling'] | undefined;
  parts: SkillPartDefinition[] | undefined;
} {
  const patches = UPSTREAM_MULTIPLIER_TAG_PATCHES[game][gemId];
  if (!patches || patches.length === 0) {
    return { compiledMods, levelScaling, parts };
  }
  const patchedCompiled = patchCompiledModsWithUpstreamTags(compiledMods, patches);
  let patchedLs = levelScaling;
  if (levelScaling) {
    patchedLs = {};
    for (const [lv, snap] of Object.entries(levelScaling)) {
      const lvNum = Number(lv);
      patchedLs[lvNum] = snap.compiledMods
        ? { ...snap, compiledMods: patchCompiledModsWithUpstreamTags(snap.compiledMods, patches) }
        : snap;
    }
  }
  let patchedParts = parts;
  if (parts) {
    patchedParts = parts.map((p) => {
      let nextLevels = p.levels;
      if (p.levels) {
        nextLevels = {};
        for (const [lv, snap] of Object.entries(p.levels)) {
          const lvNum = Number(lv);
          nextLevels[lvNum] = snap.compiledMods
            ? { ...snap, compiledMods: patchCompiledModsWithUpstreamTags(snap.compiledMods, patches) }
            : snap;
        }
      }
      return {
        ...p,
        ...(p.compiledMods ? { compiledMods: patchCompiledModsWithUpstreamTags(p.compiledMods, patches) } : {}),
        ...(nextLevels ? { levels: nextLevels } : {}),
      };
    });
  }
  return { compiledMods: patchedCompiled, levelScaling: patchedLs, parts: patchedParts };
}

const UPSTREAM_MISSING_SKILL_COMPILED_MODS: Readonly<
  Record<GameId, Readonly<Record<string, readonly CompiledGemMod[]>>>
> = {
  poe1: {
    // Upstream PoB1 3.30 Data/Skills/act_str.lua & act_int.lua:
    // active_skill_additive_spell_damage_modifiers_apply_to_attack_damage_at_%_value
    poe1_heavystrikealty: [{ name: 'ImprovedSpellDamageAppliesToAttacks', type: 'BASE', value: 150, flags: 0, keywordFlags: 0 }],
    poe1_kineticblastaltx: [{ name: 'ImprovedSpellDamageAppliesToAttacks', type: 'BASE', value: 150, flags: 0, keywordFlags: 0 }],
    poe1_kineticbolt: [{ name: 'ImprovedSpellDamageAppliesToAttacks', type: 'BASE', value: 200, flags: 0, keywordFlags: 0 }],
    poe1_kineticfusillade: [{ name: 'ImprovedSpellDamageAppliesToAttacks', type: 'BASE', value: 150, flags: 0, keywordFlags: 0 }],
    poe1_kineticfusilladealtx: [{ name: 'ImprovedSpellDamageAppliesToAttacks', type: 'BASE', value: 150, flags: 0, keywordFlags: 0 }],
    poe1_kineticrain: [{ name: 'ImprovedSpellDamageAppliesToAttacks', type: 'BASE', value: 200, flags: 0, keywordFlags: 0 }],
    poe1_kineticrainaltx: [{ name: 'ImprovedSpellDamageAppliesToAttacks', type: 'BASE', value: 200, flags: 0, keywordFlags: 0 }],
    poe1_kineticrainkineticinstability: [{ name: 'ImprovedSpellDamageAppliesToAttacks', type: 'BASE', value: 200, flags: 0, keywordFlags: 0 }],
    poe1_powersiphon: [{ name: 'ImprovedSpellDamageAppliesToAttacks', type: 'BASE', value: 150, flags: 0, keywordFlags: 0 }],
    poe1_powersiphonaltx: [{ name: 'ImprovedSpellDamageAppliesToAttacks', type: 'BASE', value: 150, flags: 0, keywordFlags: 0 }],
    poe1_vaalpowersiphonaltx: [{ name: 'ImprovedSpellDamageAppliesToAttacks', type: 'BASE', value: 150, flags: 0, keywordFlags: 0 }],
    poe1_somaticshell: [{ name: 'ImprovedSpellDamageAppliesToAttacks', type: 'BASE', value: 150, flags: 0, keywordFlags: 0 }],
    // Upstream PoB1 3.30 Data/Skills/act_str.lua:3133: active_skill_additive_minion_damage_modifiers_apply_to_all_damage_at_%_value = 250
    poe1_dominatingblowaltx: [{ name: 'ImprovedMinionDamageAppliesToPlayer', type: 'BASE', value: 250, flags: 0, keywordFlags: 0 }],
  },
  poe2: {},
};

const UPSTREAM_SKILL_DATA_OVERRIDES: Readonly<
  Record<GameId, Readonly<Record<string, Readonly<Record<string, number>>>>>
> = {
  poe1: {
    // Upstream PoB1 3.30 Data/Skills/act_int.lua: lightning_tendrils_channelled_larger_pulse_interval = 3
    poe1_lightningtendrils: { pulseInterval: 3 },
    // Upstream PoB1 3.30 Data/Skills/act_str.lua & act_dex.lua: Retaliation melee attacks with `skill_cannot_be_exerted`
    poe1_crushingfist: { cannotBeExerted: 1 },
    poe1_eviscerate: { cannotBeExerted: 1 },
    poe1_swordstorm: { cannotBeExerted: 1 },
    poe1_glacialshieldswipe: { cannotBeExerted: 1 },
  },
  poe2: {},
};

/**
 * Upstream PoB1 3.30 `Data/Skills/act_*.lua` per-level `cost.Life` table (Lv.1–40)
 * for active skills with an inherent Life cost instead of (or in addition to) Mana.
 */
const POE1_ACTIVE_BASE_LIFE_COST: Readonly<Record<string, Readonly<Record<number, number>>>> = {
  poe1_bloodrage: { 1: 12, 2: 13, 3: 14, 4: 15, 5: 16, 6: 17, 7: 18, 8: 19, 9: 20, 10: 21, 11: 22, 12: 23, 13: 24, 14: 25, 15: 26, 16: 26, 17: 27, 18: 28, 19: 28, 20: 29, 21: 30, 22: 31, 23: 32, 24: 32, 25: 33, 26: 33, 27: 34, 28: 34, 29: 35, 30: 35, 31: 36, 32: 36, 33: 37, 34: 37, 35: 38, 36: 38, 37: 38, 38: 39, 39: 39, 40: 39 },
  poe1_corruptingfever: { 1: 78, 2: 92, 3: 113, 4: 134, 5: 159, 6: 183, 7: 203, 8: 222, 9: 254, 10: 284, 11: 310, 12: 332, 13: 385, 14: 398, 15: 407, 16: 425, 17: 441, 18: 508, 19: 515, 20: 520, 21: 585, 22: 653, 23: 726, 24: 802, 25: 881, 26: 963, 27: 1047, 28: 1134, 29: 1223, 30: 1312, 31: 1351, 32: 1388, 33: 1427, 34: 1463, 35: 1500, 36: 1534, 37: 1570, 38: 1601, 39: 1633, 40: 1662 },
  poe1_exsanguinate: { 1: 16, 2: 18, 3: 21, 4: 23, 5: 25, 6: 26, 7: 28, 8: 30, 9: 32, 10: 33, 11: 34, 12: 35, 13: 37, 14: 39, 15: 40, 16: 42, 17: 43, 18: 44, 19: 45, 20: 46, 21: 47, 22: 48, 23: 49, 24: 50, 25: 51, 26: 52, 27: 53, 28: 54, 29: 55, 30: 56, 31: 57, 32: 58, 33: 58, 34: 59, 35: 59, 36: 60, 37: 60, 38: 60, 39: 61, 40: 61 },
  poe1_exsanguinatealtx: { 1: 16, 2: 18, 3: 21, 4: 23, 5: 25, 6: 26, 7: 28, 8: 30, 9: 32, 10: 33, 11: 34, 12: 35, 13: 37, 14: 39, 15: 40, 16: 42, 17: 43, 18: 44, 19: 45, 20: 46, 21: 47, 22: 48, 23: 49, 24: 50, 25: 51, 26: 52, 27: 53, 28: 54, 29: 55, 30: 56, 31: 57, 32: 58, 33: 58, 34: 59, 35: 59, 36: 60, 37: 60, 38: 60, 39: 61, 40: 61 },
  poe1_forbiddenritealtx: { 1: 18, 2: 19, 3: 21, 4: 22, 5: 24, 6: 25, 7: 27, 8: 28, 9: 29, 10: 31, 11: 32, 12: 34, 13: 35, 14: 36, 15: 38, 16: 39, 17: 41, 18: 42, 19: 44, 20: 45, 21: 46, 22: 48, 23: 49, 24: 51, 25: 52, 26: 54, 27: 55, 28: 56, 29: 58, 30: 59, 31: 60, 32: 61, 33: 61, 34: 62, 35: 63, 36: 63, 37: 64, 38: 65, 39: 66, 40: 66 },
  poe1_ragevortex: { 1: 25, 2: 26, 3: 27, 4: 28, 5: 29, 6: 31, 7: 32, 8: 33, 9: 34, 10: 35, 11: 36, 12: 37, 13: 38, 14: 39, 15: 40, 16: 42, 17: 43, 18: 44, 19: 45, 20: 46, 21: 47, 22: 48, 23: 49, 24: 50, 25: 52, 26: 53, 27: 54, 28: 55, 29: 56, 30: 57, 31: 58, 32: 58, 33: 59, 34: 59, 35: 60, 36: 60, 37: 61, 38: 61, 39: 62, 40: 63 },
  poe1_ragevortexaltx: { 1: 25, 2: 26, 3: 27, 4: 28, 5: 29, 6: 31, 7: 32, 8: 33, 9: 34, 10: 35, 11: 36, 12: 37, 13: 38, 14: 39, 15: 40, 16: 42, 17: 43, 18: 44, 19: 45, 20: 46, 21: 47, 22: 48, 23: 49, 24: 50, 25: 52, 26: 53, 27: 54, 28: 55, 29: 56, 30: 57, 31: 58, 32: 58, 33: 59, 34: 59, 35: 60, 36: 60, 37: 61, 38: 61, 39: 62, 40: 63 },
  poe1_reap: { 1: 25, 2: 26, 3: 28, 4: 30, 5: 31, 6: 32, 7: 33, 8: 34, 9: 35, 10: 36, 11: 37, 12: 38, 13: 39, 14: 40, 15: 41, 16: 42, 17: 43, 18: 44, 19: 45, 20: 46, 21: 47, 22: 48, 23: 49, 24: 50, 25: 51, 26: 52, 27: 53, 28: 54, 29: 55, 30: 56, 31: 57, 32: 58, 33: 58, 34: 58, 35: 60, 36: 60, 37: 60, 38: 60, 39: 61, 40: 61 },
  poe1_reapaltx: { 1: 31, 2: 33, 3: 35, 4: 38, 5: 39, 6: 40, 7: 41, 8: 43, 9: 44, 10: 45, 11: 46, 12: 48, 13: 49, 14: 50, 15: 51, 16: 53, 17: 54, 18: 55, 19: 56, 20: 58, 21: 59, 22: 60, 23: 61, 24: 63, 25: 64, 26: 65, 27: 66, 28: 68, 29: 69, 30: 70, 31: 71, 32: 73, 33: 73, 34: 73, 35: 75, 36: 75, 37: 75, 38: 75, 39: 76, 40: 76 },
  poe1_stormcallaltx: { 1: 13, 2: 14, 3: 17, 4: 18, 5: 20, 6: 21, 7: 22, 8: 24, 9: 26, 10: 26, 11: 27, 12: 28, 13: 30, 14: 31, 15: 32, 16: 34, 17: 34, 18: 35, 19: 36, 20: 37, 21: 38, 22: 38, 23: 39, 24: 40, 25: 41, 26: 42, 27: 42, 28: 43, 29: 44, 30: 45, 31: 46, 32: 46, 33: 46, 34: 47, 35: 47, 36: 48, 37: 48, 38: 48, 39: 49, 40: 49 },
  poe1_wildstrikealtx: { 1: 14, 2: 15, 3: 15, 4: 16, 5: 17, 6: 18, 7: 18, 8: 19, 9: 20, 10: 21, 11: 21, 12: 22, 13: 23, 14: 24, 15: 24, 16: 25, 17: 26, 18: 27, 19: 27, 20: 28, 21: 29, 22: 29, 23: 30, 24: 31, 25: 32, 26: 32, 27: 33, 28: 34, 29: 35, 30: 35, 31: 36, 32: 36, 33: 36, 34: 37, 35: 37, 36: 38, 37: 38, 38: 38, 39: 39, 40: 39 },
};

/** Resolves the exact upstream PoE 1 base Life cost for an active gem at its effective level (1–40). */
export function resolvePoe1ActiveBaseLifeCost(gemId: string, level: number): number | undefined {
  const table = POE1_ACTIVE_BASE_LIFE_COST[gemId];
  if (!table) return undefined;
  const clamped = Math.max(1, Math.min(40, Math.round(level)));
  return table[clamped] ?? table[20] ?? table[1];
}

const UPSTREAM_MISSING_QUALITY_COMPILED_MODS: Readonly<
  Record<GameId, Readonly<Record<string, readonly CompiledGemMod[]>>>
> = {
  poe1: {
    // Upstream PoB1 3.30 Data/Skills/act_str.lua: active_skill_hit_ailment_damage_with_projectile_+%_final = 0.5/qual
    poe1_moltenstrike: [
      {
        name: 'Damage',
        type: 'MORE',
        value: 0.5,
        flags: ModFlag.Projectile | ModFlag.Hit | ModFlag.Ailment,
        keywordFlags: 0,
      },
    ],
    poe1_vaalmoltenstrike: [
      {
        name: 'Damage',
        type: 'MORE',
        value: 0.5,
        flags: ModFlag.Projectile | ModFlag.Hit | ModFlag.Ailment,
        keywordFlags: 0,
      },
    ],
    // Upstream PoB1 3.30 Data/Skills/sup_str.lua: cruelty_effect_+% = 0.25/qual
    poe1_supportcruelty: [
      {
        name: 'CrueltyEffect',
        type: 'INC',
        value: 0.25,
        flags: 0,
        keywordFlags: 0,
      },
    ],
    // Upstream PoB1 3.30 Data/Skills/act_dex.lua: Windburst 0.5% increased Projectile Damage per quality
    poe1_windburst: [
      {
        name: 'Damage',
        type: 'INC',
        value: 0.5,
        flags: ModFlag.Projectile,
        keywordFlags: 0,
      },
    ],
    // Upstream PoB1 3.30 Data/Skills/act_int.lua: Bane display_linked_curse_effect_+% = 1/qual
    poe1_bane: [
      {
        name: 'CurseEffect',
        type: 'INC',
        value: 1,
        flags: 0,
        keywordFlags: 0,
      },
    ],
    // Upstream PoB1 3.30 Data/Skills/sup_str.lua: Maim Support maim_effect_+% = 1/qual
    poe1_supportmaim: [
      {
        name: 'MaimEffect',
        type: 'INC',
        value: 1,
        flags: 0,
        keywordFlags: 0,
      },
    ],
    // Upstream PoB1 3.30 Data/Skills/act_str.lua:3123: active_skill_additive_minion_damage_modifiers_apply_to_all_damage_at_%_value = 2.5/qual
    poe1_dominatingblowaltx: [
      {
        name: 'ImprovedMinionDamageAppliesToPlayer',
        type: 'BASE',
        value: 2.5,
        flags: 0,
        keywordFlags: 0,
      },
    ],
  },
  poe2: {
    // Alternate quality is enabled by Advanced Thaumaturgy (GemlingQuality).
    poe2_berserk: [{ name: 'MaximumRage', type: 'BASE', value: 0.4,
      flags: 0, keywordFlags: 0, target: 'player', tags: [{ type: 'Condition', var: 'GemlingQuality' }] }],
    poe2_castoncriticalstrike: [{ name: 'CritChance', type: 'INC', value: 1,
      flags: 0, keywordFlags: 0, target: 'player', tags: [{ type: 'Condition', var: 'GemlingQuality' }] }],
    poe2_chargeregulation: [{ name: 'Damage', type: 'INC', value: 0.1, flags: 0, keywordFlags: 0,
      target: 'player', tags: [{ type: 'Multiplier', var: 'TotalCharges' }, { type: 'Condition', var: 'GemlingQuality' }] }],

    // Upstream PoB2 0.5 Data/Skills/act_str.lua: walking_calamity_non_skill_base_all_damage_%_to_gain_as_fire = 0.5/qual
    poe2_walkingcalamity: [
      {
        name: 'DamageGainAsFire',
        type: 'BASE',
        value: 0.5,
        flags: 0,
        keywordFlags: 0,
      },
    ],
    // Upstream PoB2 0.5 Data/Skills/act_str.lua: armour_break_amount_+% = 1/qual
    poe2_resonatingshield: [
      {
        name: 'ArmourBreak',
        type: 'INC',
        value: 1,
        flags: 0,
        keywordFlags: 0,
      },
    ],
    // Upstream PoB2 0.5 Data/Skills/act_str.lua: active_skill_damage_+%_final_vs_fully_broken_armour = 1/qual
    poe2_leapslam: [
      {
        name: 'Damage',
        type: 'MORE',
        value: 1,
        flags: 0,
        keywordFlags: 0,
        tags: [{ type: 'Condition', var: 'EnemyArmourBroken' }],
      },
    ],
  },
};

function hydrateQualityStats(
  qs?: Array<{ t: string; q: number }> | Record<string, never>,
): GemDefinition['qualityStats'] | undefined {
  if (!qs) return undefined;
  if (!Array.isArray(qs)) return [];
  return qs.map((row) => ({ template: row.t, perQuality: row.q }));
}

// Upstream PoB 1 support manaMultiplier is the percentage added to base cost.
const POE1_SUPPORT_COST_INCREASE: Record<string, number | Record<number, number>> = {
  "poe1_supportaddedchaosdamage": 20,
  "poe1_supportaddedcolddamage": 20,
  "poe1_supportaddedfiredamage": 20,
  "poe1_supportaddedlightningdamage": 20,
  "poe1_supportadditionalaccuracy": 10,
  "poe1_supportadvancedtraps": 20,
  "poe1_supportancestralcall": 30,
  "poe1_supportannhilation": 20,
  "poe1_supportarcanesurge": 30,
  "poe1_supportarrogance": {"1":120,"2":119,"3":118,"4":117,"5":116,"6":115,"7":114,"8":113,"9":112,"10":111,"11":110,"12":109,"13":108,"14":107,"15":106,"16":105,"17":104,"18":103,"19":102,"20":101,"21":100,"22":99,"23":98,"24":97,"25":96,"26":95,"27":94,"28":93,"29":92,"30":91,"31":91,"32":90,"33":90,"34":89,"35":89,"36":88,"37":88,"38":87,"39":87,"40":86},
  "poe1_supportarrownova": 50,
  "poe1_supportawakenedaddedchaosdamage": 20,
  "poe1_supportawakenedaddedcolddamage": 20,
  "poe1_supportawakenedaddedfiredamage": 20,
  "poe1_supportawakenedaddedlightningdamage": 20,
  "poe1_supportawakenedancestralcall": 30,
  "poe1_supportawakenedarrownova": 50,
  "poe1_supportawakenedbrutality": 40,
  "poe1_supportawakenedburningdamage": 30,
  "poe1_supportawakenedcastoncriticalstrike": 20,
  "poe1_supportawakenedcastwhilechannelling": 20,
  "poe1_supportawakenedchain": 50,
  "poe1_supportawakenedcoldpenetration": 30,
  "poe1_supportawakenedcontrolleddestruction": 40,
  "poe1_supportawakeneddeadlyailments": 40,
  "poe1_supportawakenedelementaldamagewithattacks": 30,
  "poe1_supportawakenedelementalfocus": 30,
  "poe1_supportawakenedempower": 30,
  "poe1_supportawakenedenhance": 20,
  "poe1_supportawakenedfirepenetration": 30,
  "poe1_supportawakenedfork": 30,
  "poe1_supportawakenedgreatermultipleprojectiles": 50,
  "poe1_supportawakenedhextouch": 30,
  "poe1_supportawakenedincreasedareaofeffect": 30,
  "poe1_supportawakenedlightningpenetration": 30,
  "poe1_supportawakenedmeleephysicaldamage": 30,
  "poe1_supportawakenedmeleesplash": 30,
  "poe1_supportawakenedminiondamage": 40,
  "poe1_supportawakenedmultistrike": 50,
  "poe1_supportawakenedspellcascade": 30,
  "poe1_supportawakenedspellecho": 40,
  "poe1_supportawakenedswiftaffliction": 40,
  "poe1_supportawakenedunboundailments": 20,
  "poe1_supportawakenedunleash": 40,
  "poe1_supportawakenedviciousprojectiles": 30,
  "poe1_supportawakenedvoidmanipulation": 30,
  "poe1_supportballistatotem": 20,
  "poe1_supportbarrage": 100,
  "poe1_supportbehead": 30,
  "poe1_supportblastchainmine": -35,
  "poe1_supportblessedcall": 15,
  "poe1_supportblind": 10,
  "poe1_supportbloodlust": 40,
  "poe1_supportbloodsoakedbanner": 900,
  "poe1_supportbloodthirst": 40,
  "poe1_supportbonechill": 30,
  "poe1_supportbonespire": 30,
  "poe1_supportbrutality": 40,
  "poe1_supportburningdamage": 30,
  "poe1_supportcastoncriticalstrike": 20,
  "poe1_supportcastondeath": -100,
  "poe1_supportcastonmeleekill": 20,
  "poe1_supportcastonwardbreak": 100,
  "poe1_supportcastwhendamagetaken": 150,
  "poe1_supportcastwhilechannelling": 20,
  "poe1_supportchain": 40,
  "poe1_supportchancetobleed": 20,
  "poe1_supportchancetopoison": 20,
  "poe1_supportchargedmines": 40,
  "poe1_supportchargedtraps": 20,
  "poe1_supportclosecombat": 40,
  "poe1_supportclustertraps": 40,
  "poe1_supportcoldpenetration": 30,
  "poe1_supportcoldtofire": 20,
  "poe1_supportcombustion": 30,
  "poe1_supportcompanionship": 40,
  "poe1_supportconcentratedeffect": 40,
  "poe1_supportcongregation": 50,
  "poe1_supportcontrolledblaze": 30,
  "poe1_supportcontrolleddestruction": 40,
  "poe1_supportcooldownrecovery": 50,
  "poe1_supportcorruptingcry": 900,
  "poe1_supportcriticalstrikeaffliction": 30,
  "poe1_supportcruelty": 40,
  "poe1_supportcrustaceousgrasp": 30,
  "poe1_supportcrystalfall": 50,
  "poe1_supportcullingstrike": 10,
  "poe1_supportculltheweak": 20,
  "poe1_supportcursedground": 40,
  "poe1_supportdamageonfulllife": 30,
  "poe1_supportdeadlyailments": 40,
  "poe1_supportdecay": 20,
  "poe1_supportdevour": 20,
  "poe1_supportdivinesentinel": 100,
  "poe1_supportefficacy": 30,
  "poe1_supportelementalarmy": 20,
  "poe1_supportelementaldamagewithattacks": 30,
  "poe1_supportelementalfocus": 30,
  "poe1_supportelementalproliferation": 10,
  "poe1_supportempower": 30,
  "poe1_supportendurancechargeonmeleestun": 20,
  "poe1_supportenergyleech": 30,
  "poe1_supportenhance": 20,
  "poe1_supportexcommunicate": 30,
  "poe1_supportexemplar": 20,
  "poe1_supportexpertretaliation": 30,
  "poe1_supportfasterattacks": 10,
  "poe1_supportfastercasting": 10,
  "poe1_supportfasterprojectiles": 20,
  "poe1_supportfeedingfrenzy": 20,
  "poe1_supportfirepenetration": 30,
  "poe1_supportfissure": 40,
  "poe1_supportfistofwar": 40,
  "poe1_supportflamewood": 40,
  "poe1_supportfocusedballista": 40,
  "poe1_supportfork": 30,
  "poe1_supportfortify": 30,
  "poe1_supportfoulgrasp": 30,
  "poe1_supportfreshmeat": 40,
  "poe1_supportfrigidbond": 40,
  "poe1_supportgluttony": 40,
  "poe1_supportgreaterancestralcall": 40,
  "poe1_supportgreaterchain": 50,
  "poe1_supportgreaterdevour": 30,
  "poe1_supportgreaterfork": 40,
  "poe1_supportgreaterkineticinstability": 30,
  "poe1_supportgreatermultipleprojectiles": 50,
  "poe1_supportgreatermultistrike": 60,
  "poe1_supportgreaterspellcascade": 40,
  "poe1_supportgreaterspellecho": 60,
  "poe1_supportgreaterunleash": 50,
  "poe1_supportgreatervolley": 50,
  "poe1_supportguardiansblessing": 100,
  "poe1_supporthallow": 10,
  "poe1_supporthexbloom": 40,
  "poe1_supporthexpass": 50,
  "poe1_supporthextoad": 60,
  "poe1_supporthighimpactmine": -35,
  "poe1_supporthiveborn": 30,
  "poe1_supporthypothermia": 30,
  "poe1_supporticebite": 20,
  "poe1_supportigniteproliferation": 30,
  "poe1_supportimmolate": 20,
  "poe1_supportimpale": 30,
  "poe1_supportimpendingdoom": 30,
  "poe1_supportincreasedareaofeffect": 30,
  "poe1_supportincreasedcriticaldamage": 30,
  "poe1_supportincreasedcriticalstrikes": 20,
  "poe1_supportinfernallegion": 20,
  "poe1_supportinfusedchannelling": 30,
  "poe1_supportinnervate": 20,
  "poe1_supportinspiration": 20,
  "poe1_supportintensify": 30,
  "poe1_supportinvention": 30,
  "poe1_supportinverttherules": 40,
  "poe1_supportirongrip": 10,
  "poe1_supportironwill": 10,
  "poe1_supportkineticinstability": 20,
  "poe1_supportlessduration": 30,
  "poe1_supportlessermultipleprojectiles": 30,
  "poe1_supportlethaldose": 40,
  "poe1_supportlifegainonhit": 30,
  "poe1_supportlifeleech": 10,
  "poe1_supportlifetap": 200,
  "poe1_supportlightningpenetration": 30,
  "poe1_supportlivinglightning": 20,
  "poe1_supportlocusmine": -50,
  "poe1_supportmachinations": 20,
  "poe1_supportmaim": 30,
  "poe1_supportmanaforgedarrows": 100,
  "poe1_supportmarkonhit": 100,
  "poe1_supportmeatshield": 20,
  "poe1_supportmeleephysicaldamage": 30,
  "poe1_supportmeleesplash": 30,
  "poe1_supportminefield": 40,
  "poe1_supportminiondamage": 40,
  "poe1_supportminionlife": 20,
  "poe1_supportminionpact": 50,
  "poe1_supportminionspeed": 20,
  "poe1_supportmiragearcher": 30,
  "poe1_supportmomentum": 10,
  "poe1_supportmoreduration": 30,
  "poe1_supportmultipletotems": 40,
  "poe1_supportmultipletraps": 40,
  "poe1_supportmultistrike": 50,
  "poe1_supportnightblade": 40,
  "poe1_supportovercharge": 20,
  "poe1_supportoverexertion": 40,
  "poe1_supportoverheat": 20,
  "poe1_supportoverloadedintensity": 40,
  "poe1_supportphysicaltolightning": 20,
  "poe1_supportpierce": 20,
  "poe1_supportpinpoint": 30,
  "poe1_supportpointblank": 10,
  "poe1_supportpowerchargeoncritical": 20,
  "poe1_supportpredator": 30,
  "poe1_supportprismaticburst": 30,
  "poe1_supportpulverise": 30,
  "poe1_supportpyre": 30,
  "poe1_supportrage": 30,
  "poe1_supportreturningprojectiles": 50,
  "poe1_supportrupture": 40,
  "poe1_supportruthless": 20,
  "poe1_supportsacredwisps": 40,
  "poe1_supportsadism": 30,
  "poe1_supportscornfulherald": 30,
  "poe1_supportsecondwind": 100,
  "poe1_supportshockwave": 40,
  "poe1_supportslowerprojectiles": 20,
  "poe1_supportspellblade": 30,
  "poe1_supportspellcascade": 30,
  "poe1_supportspellecho": 40,
  "poe1_supportspelltotem": 100,
  "poe1_supportsummonphantasm": 20,
  "poe1_supportswiftaffliction": 40,
  "poe1_supportswiftassembly": 10,
  "poe1_supportswiftbrand": 30,
  "poe1_supporttransfusion": {"1":50,"2":70,"3":90,"4":110,"5":120,"6":130,"7":140,"8":150,"9":160,"10":170,"11":180,"12":190,"13":200,"14":210,"15":220},
  "poe1_supporttrap": 20,
  "poe1_supporttrapandminedamage": 30,
  "poe1_supporttrauma": 40,
  "poe1_supporttrinity": 40,
  "poe1_supportunboundailments": 20,
  "poe1_supportunholytrinity": 40,
  "poe1_supportunleash": 40,
  "poe1_supporturgentorders": 100,
  "poe1_supportviciousprojectiles": 30,
  "poe1_supportviletoxins": 30,
  "poe1_supportvoidmanipulation": 30,
  "poe1_supportvoidshockwave": 50,
  "poe1_supportvoidstorm": 40,
  "poe1_supportvolatility": 30,
  "poe1_supportvolley": 30,
  "poe1_supportwindburst": 20,
  "poe1_supportwitheringtouch": 30,
};

function synthesizeGemDefinition(
  game: GameId,
  entry: CompactGemsPayload['gems'][number],
): GemDefinition {
  const tagSet = new Set(entry.tags.map((t) => t.toLowerCase()));
  const stypeSet = new Set((entry.stypes ?? []).map((t) => t.toLowerCase()));
  const heraldStorm = game === 'poe1' && entry.id === 'poe1_heraldofthunder';
  const secondaryHerald = heraldStorm || (game === 'poe1' && entry.id === 'poe1_heraldofice');
  const isSpell = tagSet.has('spell') && !secondaryHerald;
  const isAttack = tagSet.has('attack') || (entry.cat !== 'support' && stypeSet.has('attack'));
  const hasMinionProfile = Boolean(entry.mb);
  const hasReservation =
    (entry.mrp ?? 0) > 0 || (entry.mrf ?? 0) > 0 || (entry.sr ?? 0) > 0;
  const hasSpellHitDamage = Boolean(entry.bd && Object.keys(entry.bd).length > 0);
  const isAura =
    !hasMinionProfile &&
    !isAttack &&
    (hasReservation || (!hasSpellHitDamage && (tagSet.has('aura') || tagSet.has('herald'))));

  let modFlags = ModFlag.None;
  let kwFlags = KeywordFlag.None;
  if (isAttack) {
    modFlags |= ModFlag.Attack | ModFlag.Hit;
    kwFlags |= KeywordFlag.Attack | KeywordFlag.Hit;
  }
  if (secondaryHerald) modFlags |= ModFlag.Hit;
  if (heraldStorm) {
    modFlags |= ModFlag.Cast;
    kwFlags |= KeywordFlag.Hit;
  }
  if (isSpell) {
    modFlags |= ModFlag.Spell | ModFlag.Hit;
    kwFlags |= KeywordFlag.Spell | KeywordFlag.Hit;
  }
  if (tagSet.has('projectile') || stypeSet.has('projectile')) modFlags |= ModFlag.Projectile;
  if (tagSet.has('melee') || stypeSet.has('melee')) modFlags |= ModFlag.Melee;
  if (!heraldStorm && (tagSet.has('area') || stypeSet.has('area') || stypeSet.has('areaspell'))) modFlags |= ModFlag.Area;
  if (tagSet.has('bow') || stypeSet.has('bow')) modFlags |= ModFlag.Bow;
  if (tagSet.has('wand') || stypeSet.has('wandattack')) modFlags |= ModFlag.Wand;
  if (
    tagSet.has('crossbow') ||
    tagSet.has('ammunition') ||
    stypeSet.has('crossbowskill') ||
    stypeSet.has('crossbowammoskill') ||
    (game === 'poe2' && (tagSet.has('grenade') || stypeSet.has('grenade')))
  ) {
    modFlags |= ModFlag.Crossbow;
  }
  if (tagSet.has('staff') || stypeSet.has('requiresstaff')) modFlags |= ModFlag.Staff;
  if (tagSet.has('quarterstaff')) modFlags |= ModFlag.Quarterstaff;
  if (tagSet.has('talisman')) modFlags |= ModFlag.Talisman;
  if (tagSet.has('fire')) kwFlags |= KeywordFlag.Fire;
  if (tagSet.has('cold')) kwFlags |= KeywordFlag.Cold;
  if (tagSet.has('lightning')) kwFlags |= KeywordFlag.Lightning;
  if (tagSet.has('chaos')) kwFlags |= KeywordFlag.Chaos;
  if (tagSet.has('physical')) kwFlags |= KeywordFlag.Physical;
  if (tagSet.has('totem') || stypeSet.has('summonstotem') || stypeSet.has('summonsattacktotem')) {
    kwFlags |= KeywordFlag.Totem;
  }
  if (tagSet.has('trap')) kwFlags |= KeywordFlag.Trap;
  if (tagSet.has('mine')) kwFlags |= KeywordFlag.Mine;
  if (tagSet.has('warcry') || stypeSet.has('warcry')) kwFlags |= KeywordFlag.Warcry;
  if (tagSet.has('movement') || tagSet.has('travel') || stypeSet.has('movement') || stypeSet.has('travel')) {
    kwFlags |= KeywordFlag.Movement;
  }
  if (tagSet.has('aura') || stypeSet.has('aura')) kwFlags |= KeywordFlag.Aura;
  if (tagSet.has('curse') || tagSet.has('hex') || stypeSet.has('appliescurse')) kwFlags |= KeywordFlag.Curse;
  if (tagSet.has('minion') || hasMinionProfile || stypeSet.has('minion') || stypeSet.has('createsminion')) {
    kwFlags |= KeywordFlag.Minion;
  }
  if (tagSet.has('spirit') || (entry.sr ?? 0) > 0) kwFlags |= KeywordFlag.Spirit;

  const altIds = hydrateStringList(entry.altIds);
  const skillTypes = hydrateStringList(entry.stypes);
  const minionSkillTypes = hydrateStringList(entry.mstypes);
  const requireSkillTypes = hydrateStringList(entry.reqTypes);
  const addSkillTypes = hydrateStringList(entry.addTypes);
  const excludeSkillTypes = hydrateStringList(entry.excTypes);
  const patchPoe1HitScope = (mods: CompiledGemMod[] | undefined) =>
    game === 'poe1' && entry.id === 'poe1_viperstrikealtx'
      ? mods?.map((mod) => mod.name === 'Damage' && mod.type === 'MORE' && mod.value === -20
        ? { ...mod, flags: ModFlag.Hit } : mod)
      : mods;
  const rawCompiledMods = patchPoe1HitScope(hydrateCompiledMods(entry.cmods))?.map(mod =>
    game === 'poe1' && entry.id === 'poe1_manainfusedstaff' && /^Lightning(?:Min|Max)$/.test(mod.name)
      ? { ...mod, name: `SkillBase${mod.name}` } : mod);
  const extraSkillMods = UPSTREAM_MISSING_SKILL_COMPILED_MODS[game][entry.id];
  const compiledMods = (() => {
    if (!extraSkillMods || extraSkillMods.length === 0) return rawCompiledMods;
    const merged = rawCompiledMods ? [...rawCompiledMods] : [];
    for (const em of extraSkillMods) {
      if (!merged.some((m) => m.name === em.name && m.type === em.type)) {
        merged.push({ ...em });
      }
    }
    return merged.length > 0 ? merged : undefined;
  })();
  const rawQualityCompiledMods = hydrateCompiledMods(entry.qmods, true);
  const qualityStats = hydrateQualityStats(entry.qs);
  const extraQualityMods = UPSTREAM_MISSING_QUALITY_COMPILED_MODS[game][entry.id];
  const qualityCompiledMods = (() => {
    if (!extraQualityMods || extraQualityMods.length === 0) return rawQualityCompiledMods;
    if (
      (!rawQualityCompiledMods || rawQualityCompiledMods.length === 0) &&
      (!qualityStats || qualityStats.length === 0)
    ) {
      return extraQualityMods.map((m) => ({ ...m }));
    }
    if (rawQualityCompiledMods && rawQualityCompiledMods.length > 0) {
      const merged = [...rawQualityCompiledMods];
      for (const em of extraQualityMods) {
        if (!merged.some((m) => m.name === em.name && m.type === em.type)) {
          merged.push({ ...em });
        }
      }
      return merged;
    }
    return rawQualityCompiledMods;
  })();
  const supportCost = game === 'poe1' ? POE1_SUPPORT_COST_INCREASE[entry.id] : undefined;
  const rawSkillData = hydrateSkillData(entry.sdata);
  const extraSkillData = UPSTREAM_SKILL_DATA_OVERRIDES[game][entry.id];
  const skillData = (() => {
    if (!extraSkillData && supportCost === undefined) return rawSkillData;
    const merged: Record<string, number> = rawSkillData ? { ...rawSkillData } : {};
    if (supportCost !== undefined) merged.supportCostMultiplier = 1 +
      (typeof supportCost === 'number' ? supportCost : supportCost[20] ?? supportCost[1] ?? 0) / 100;
    for (const [k, v] of Object.entries(extraSkillData ?? {})) {
      if (merged[k] === undefined) merged[k] = v;
    }
    return Object.keys(merged).length > 0 ? merged : undefined;
  })();
  const minionBase = hydrateMinionBase(entry.mb);
  const rawLevelScaling = hydrateLevelScaling(entry.ls, game === 'poe1' ? {
    baseDamage: entry.bd,
    attackDamageMultiplierPct: isAttack ? entry.am ?? 100 : entry.am,
    damageEffectivenessPct: isAttack ? entry.de ?? entry.am ?? 100 : entry.de,
    manaCost: entry.mc,
    stats: entry.st,
    compiledMods,
    skillData,
  } : undefined, game === 'poe1' ? entry.baseLv ?? 20 : 20);
  if (rawLevelScaling && game === 'poe1' && entry.id === 'poe1_corruptingfever') {
    rawLevelScaling[34] = {
      ...rawLevelScaling[34],
      skillData: { ...rawLevelScaling[34]?.skillData, PhysicalDot: 1850.7666666667 },
    };
  }
  if (rawLevelScaling && game === 'poe1' && entry.id === 'poe1_viperstrikealtx') {
    for (const level of Object.values(rawLevelScaling)) level.compiledMods = patchPoe1HitScope(level.compiledMods);
  }
  if (rawLevelScaling && supportCost !== undefined && typeof supportCost !== 'number') {
    for (const [level, stats] of Object.entries(rawLevelScaling)) {
      const cost = supportCost[Number(level)];
      if (cost !== undefined) stats.skillData = { ...stats.skillData, supportCostMultiplier: 1 + cost / 100 };
    }
  }
  if (rawLevelScaling && game === 'poe1' && entry.id === 'poe1_manainfusedstaff') {
    for (const level of Object.values(rawLevelScaling)) level.compiledMods = level.compiledMods?.map(mod =>
      /^Lightning(?:Min|Max)$/.test(mod.name) ? { ...mod, name: `SkillBase${mod.name}` } : mod);
  }
  const rawParts = hydrateSkillParts(entry.parts);
  const {
    compiledMods: patchedCompiledMods,
    levelScaling,
    parts,
  } = applyUpstreamTagPatchesToGem(game, entry.id, compiledMods, rawLevelScaling, rawParts);

  const structuredFields = {
    ...(entry.gid ? { gameId: entry.gid } : {}),
    ...(entry.legacyRemoved ? { legacyRemoved: true } : {}),
    ...(entry.internalOnly || (game === 'poe2' && tagSet.has('support') && !entry.zh?.trim() &&
      (/^Support[A-Z].*Player$/.test(entry.en) || entry.en === 'SpiritVesselSupport'))
      ? { internalOnly: true } : {}),
    ...(entry.hit !== undefined ? { hit: entry.hit } : {}),
    ...(altIds ? { altIds } : {}),
    ...(skillTypes ? { skillTypes } : {}),
    ...(minionSkillTypes ? { minionSkillTypes } : {}),
    ...(requireSkillTypes ? { requireSkillTypes } : {}),
    ...(addSkillTypes ? { addSkillTypes } : {}),
    ...(excludeSkillTypes ? { excludeSkillTypes } : {}),
    ...(patchedCompiledMods ? { compiledMods: patchedCompiledMods } : {}),
    ...(qualityCompiledMods ? { qualityCompiledMods } : {}),
    ...(skillData ? { skillData } : {}),
    ...(minionBase ? { minionBase } : {}),
    ...(parts ? { parts } : {}),
    ...(entry.supportContext ? { supportContext: entry.supportContext } : {}),
    ...(Array.isArray(entry.additionalGrantedEffectIds) && entry.additionalGrantedEffectIds.length > 0
      ? { additionalGrantedEffectIds: [...entry.additionalGrantedEffectIds] }
      : {}),
    ...(Array.isArray(entry.astypes) && entry.astypes.length > 0
      ? {
          additionalSkillTypeSets: entry.astypes.map((profile) => ({
            ...(profile.id ? { id: profile.id } : {}),
            skillTypes: [...profile.st],
            ...(Array.isArray(profile.mst) && profile.mst.length > 0 ? { minionSkillTypes: [...profile.mst] } : {}),
            ...(profile.cbs ? { cannotBeSupported: true } : {}),
          })),
        }
      : {}),
    ...(entry.imt ? { ignoreMinionTypes: true } : {}),
    ...(entry.sgo ? { supportGemsOnly: true } : {}),
    ...(entry.cbs ? { cannotBeSupported: true } : {}),
    ...(entry.ut ? { uniqueTriggered: true } : {}),
    ...(entry.geid ? { grantedEffectId: entry.geid } : {}),
    ...(entry.attr ? { attrWeights: [entry.attr[0], entry.attr[1], entry.attr[2]] as [number, number, number] } : {}),
    ...(entry.tier !== undefined && entry.tier > 0 ? { uncutTier: entry.tier } : {}),
    ...(entry.gtype ? { gemType: entry.gtype } : {}),
    ...(entry.wreq ? { weaponRequirements: entry.wreq } : {}),
    ...(entry.cls !== undefined ? { gemClasses: [...entry.cls] } : {}),
    ...(entry.inheritMainSkillDamageTag ? { inheritMainSkillDamageTag: true } : {}),
    ...(entry.desc || entry.descZh || entry.descZhTw
      ? {
          description: {
            en: entry.desc ?? '',
            zh: entry.descZh ?? '',
            ...(entry.descZhTw ? { zhTw: entry.descZhTw } : {}),
          },
        }
      : {}),
    ...(Array.isArray(entry.stZh) && entry.stZh.length > 0 ? { statsZh: entry.stZh } : {}),
    ...(Array.isArray(entry.stZhTw) && entry.stZhTw.length > 0 ? {
      statsZhTw: (entry.st ?? entry.stZhTw).map((line, i) =>
        entry.stZhTw?.[i] || (entry.stZh?.[i] ? toTraditionalZh(entry.stZh[i]!) : line)),
    } : {}),
    ...(Array.isArray(entry.reqLv) && entry.reqLv.length === 2
      ? { reqLevels: [entry.reqLv[0], entry.reqLv[1]] as [number, number] }
      : {}),
  };

  const localizedName = {
    en: cleanDynamicEntityName(entry.en),
    zh: cleanDynamicEntityName(entry.zh ?? entry.en),
    ...(entry.zhTw ? { zhTw: cleanDynamicEntityName(entry.zhTw) } : {}),
  };

  if (entry.cat === 'support') {
    const officialStats = Array.isArray(entry.st) ? entry.st : [];
    return {
      id: entry.id,
      name: localizedName,
      category: 'support',
      game,
      color: entry.color,
      tags: entry.tags,
      modFlags,
      keywordFlags: kwFlags,
      stats: officialStats,
      ...structuredFields,
      ...(entry.sr !== undefined ? { spiritReservation: entry.sr } : {}),
      ...(qualityStats ? { qualityStats } : {}),
      ...(levelScaling ? { levelScaling } : {}),
    };
  }

  const officialStats = Array.isArray(entry.st) ? entry.st : [];

  const isFreeItemAura =
    game === 'poe2' &&
    /^(?:Purity of Fire|Purity of Ice|Purity of Lightning|Discipline|Malice|Impurity)$/i.test(entry.en.trim());

  return {
    id: entry.id,
    name: localizedName,
    category: 'active',
    game,
    color: entry.color,
    tags: entry.tags,
    modFlags,
    keywordFlags: kwFlags,
    isAuraOrBuff: isAura,
    ...structuredFields,
    ...(entry.cd && entry.cd > 0 ? { cooldown: entry.cd } : {}),
    ...(entry.dm && entry.dm > 1 ? { dpsMultiplier: entry.dm } : {}),
    ...(!isAura && entry.sr !== undefined ? { spiritReservation: entry.sr } : {}),
    ...(qualityStats ? { qualityStats } : {}),
    ...(levelScaling ? { levelScaling } : {}),
    ...(game === 'poe1' && hasReservation ? {
      ...(entry.mrp !== undefined ? { manaReservationPct: entry.mrp } : {}),
      ...(entry.mrf !== undefined ? { manaReservationFlat: entry.mrf } : {}),
    } : {}),
    ...(isAura && !(game === 'poe1' && (hasSpellHitDamage || stypeSet.has('damage')))
      ? {
          ...(entry.mrp !== undefined || (game === 'poe1' && !entry.mrf)
            ? { manaReservationPct: entry.mrp ?? 35 }
            : {}),
          ...(entry.mrf !== undefined ? { manaReservationFlat: entry.mrf } : {}),
          spiritReservation: entry.sr ?? (game === 'poe2' ? (isFreeItemAura ? 0 : 30) : undefined),
          stats:
            officialStats.length > 0
              ? officialStats
              : [],
        }
      : isAttack
        ? (() => {
            const hasIntrinsicBaseDmg = Boolean(
              entry.bd ||
                entry.sdata?.setOffHandPhysicalMin !== undefined ||
                entry.sdata?.setOffHandFireMin !== undefined,
            );
            return {
              ...(entry.bd ? { baseDamage: entry.bd } : {}),
              ...(entry.cc !== undefined ? { baseCritChance: entry.cc } : {}),
              attackDamageMultiplierPct: entry.am ?? (game === 'poe1' || hasIntrinsicBaseDmg ? 100 : 145),
              damageEffectivenessPct: entry.de ?? entry.am ?? (game === 'poe1' || hasIntrinsicBaseDmg ? 100 : 145),
              attackSpeedMultiplier: entry.asm ?? 1.0,
              manaCost: entry.mc ?? 0,
              stats: officialStats,
            };
          })()
        : {
            ...(entry.bd ? { baseDamage: entry.bd } : {}),
            damageEffectivenessPct: entry.de ?? (secondaryHerald ? 100 : 120),
            castTime: entry.ct ?? 0.75,
            ...(entry.cc !== undefined ? { baseCritChance: entry.cc }
              : game === 'poe1' ? { baseCritChance: secondaryHerald ? 0 : 6 } : {}),
            manaCost: entry.mc ?? 0,
            stats: officialStats,
          }),
  };
}

function normalizeGemNameKey(name: string): string {
  return name.toLowerCase().trim().replace(/\s+support$/i, '');
}

function gemCategoryKey(category: 'active' | 'support', name: string): string {
  return `${category}:${normalizeGemNameKey(name)}`;
}

export function registerGemsData(game: GameId, payload: CompactGemsPayload): GemDefinition[] {
  const curated = game === 'poe2' ? POE2_GEMS : POE1_GEMS;
  const payloadById = new Map<string, CompactGemEntry>();
  const payloadByKey = new Map<string, CompactGemEntry>();
  for (const entry of payload.gems) {
    if (!payloadById.has(entry.id)) payloadById.set(entry.id, entry);
    const key = gemCategoryKey(entry.cat, entry.en);
    const previous = payloadByKey.get(key);
    // Legacy name-only builds prefer the first public skill, never a later
    // same-name item trigger. Distinct IDs are retained below.
    if (!previous || (previous.internalOnly && !entry.internalOnly)) payloadByKey.set(key, entry);
  }
  const consumedIds = new Set<string>();
  const merged: GemDefinition[] = curated.map((g) => {
    const key = gemCategoryKey(g.category, g.name.en);
    const official = payloadById.get(g.id) ?? payloadByKey.get(key);
    if (!official || consumedIds.has(official.id)) return g;
    consumedIds.add(official.id);
    const synth = synthesizeGemDefinition(game, official);
    const altIds = mergeAltIds(
      g.altIds,
      official.altIds,
      official.id !== g.id ? official.id : undefined,
    );
    return {
      ...synth,
      id: g.id,
      name: {
        ...g.name,
        ...synth.name,
        zh: cleanDynamicEntityName(official.zh ?? g.name.zh ?? synth.name.en),
      },
      isAuraOrBuff: g.isAuraOrBuff ?? synth.isAuraOrBuff,
      ...(altIds ? { altIds } : {}),
    };
  });

  for (const entry of payload.gems) {
    if (consumedIds.has(entry.id)) continue;
    consumedIds.add(entry.id);
    merged.push(synthesizeGemDefinition(game, entry));
  }
  applyLocaleOverlayToGems(game, merged);
  const pre1Gems = payload.pre1Gems?.map(entry => synthesizeGemDefinition(game, entry));
  if (pre1Gems) applyLocaleOverlayToGems(game, pre1Gems);
  setRegisteredGems(game, merged, pre1Gems);
  loadedGemsFlag[game] = true;
  return merged;
}

const gemsLoadPromises: Partial<Record<GameId, Promise<GemDefinition[]>>> = {};

export function hasOfficialGemsLoaded(game: GameId): boolean {
  return Boolean(loadedGemsFlag[game]);
}

export async function loadOfficialGems(game: GameId, basePath = '/data'): Promise<GemDefinition[]> {
  if (loadedGemsFlag[game]) {
    return getGemsForGame(game);
  }
  if (gemsLoadPromises[game]) {
    return gemsLoadPromises[game]!;
  }
  const promise = (async () => {
    const manifest = await loadDataManifest(basePath);
    const file = manifest?.games?.[game]?.gems ?? OFFICIAL_GEMS_FILES[game];
    try {
      const payload = await fetchVersionedDataJson<CompactGemsPayload>(basePath, file, manifest);
      return registerGemsData(game, payload);
    } catch {
      return getGemsForGame(game);
    }
  })().finally(() => {
    delete gemsLoadPromises[game];
  });
  gemsLoadPromises[game] = promise;
  return promise;
}

export const OFFICIAL_TIMELESS_JEWELS_FILES: Record<GameId, string> = {
  poe1: 'poe1-timeless-jewels.json',
  poe2: 'poe2-timeless-jewels.json',
};

export const OFFICIAL_POE2_RUNES_FILE = 'poe2-runes.json';

const timelessJewelStore: Partial<Record<GameId, TimelessJewelDataset | null>> = {};
const timelessLutBufferStore: Record<string, Uint8Array> = {};
const timelessR2Lru = new Map<string, true>();
const timelessLutInflight = new Map<string, Promise<Uint8Array | null>>();
const timelessR2Key = /^r2:(gv|abyss-(?:tecrod|ulaman|kurgal|amanamu|zorath))\/[a-z0-9-]+\.bin$/;

const timelessR2Pins = new Map<string, number>();

function trimTimelessR2(): void {
  while (timelessR2Lru.size > Math.max(16, timelessR2Pins.size)) {
    const oldest = [...timelessR2Lru.keys()].find(key => !timelessR2Pins.has(key));
    if (!oldest) break;
    timelessR2Lru.delete(oldest);
    delete timelessLutBufferStore[oldest];
  }
}

/** Keeps R2 shards resident until the caller releases its calculation lease. */
export function pinTimelessLutKeys(files: readonly string[]): () => void {
  const keys = [...new Set(files.map(normalizeLutKey).filter(key => key.startsWith('r2:')))];
  for (const key of keys) timelessR2Pins.set(key, (timelessR2Pins.get(key) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const key of keys) {
      const count = timelessR2Pins.get(key) ?? 0;
      if (count <= 1) timelessR2Pins.delete(key);
      else timelessR2Pins.set(key, count - 1);
    }
    trimTimelessR2();
  };
}

function touchTimelessR2(key: string): void {
  if (!key.startsWith('r2:')) return;
  timelessR2Lru.delete(key);
  timelessR2Lru.set(key, true);
  trimTimelessR2();
}
let poe2RunesStore: Poe2RunesDataset | null = null;

function normalizeLutKey(file: string): string {
  return file.trim().replace(/^\/+/, '').replace(/^data\/+/i, '');
}

/** Registers an inflated raw binary LUT buffer (e.g. `timeless/poe1-lethal-pride.bin`) in memory. */
export function registerTimelessLutBuffer(file: string, rawBytes: Uint8Array): void {
  const key = normalizeLutKey(file);
  if (key) {
    timelessLutBufferStore[key] = rawBytes;
    touchTimelessR2(key);
  }
}

/** Returns a previously registered raw binary Timeless Jewel LUT buffer, or `null`. */
export function getTimelessLutBuffer(file: string): Uint8Array | null {
  const key = normalizeLutKey(file);
  const buffer = timelessLutBufferStore[key] ?? null;
  if (buffer) touchTimelessR2(key);
  return buffer;
}

import { TimelessTimeoutError, withTimelessTimeout } from "./manifestResolver.js";

/**
 * Lazily fetches and inflates a `deflate-raw` compressed Timeless Jewel LUT shard
 * (e.g. `timeless/poe1-lethal-pride.bin`) using Web `DecompressionStream('deflate-raw')`.
 */
export async function loadTimelessLutBuffer(
  file: string,
  basePath = "/data",
  timeoutMs = 20_000,
): Promise<Uint8Array | null> {
  const key = normalizeLutKey(file);
  const cached = getTimelessLutBuffer(key);
  if (cached) return cached;
  if (key.startsWith("r2:") && !timelessR2Key.test(key)) return null;
  const pending = timelessLutInflight.get(key);
  if (pending) return pending;
  if (typeof fetch !== "function") return null;
  const task = withTimelessTimeout(async signal => {
    let body: Response["body"];
    let rawAb: ArrayBuffer | undefined;
    if (key.startsWith("r2:")) {
      const origin = /^https?:\/\//.test(basePath) ? new URL(basePath).origin : "";
      const res = await fetch(`${origin}/api/timeless-lut/${key.slice(3)}`, { signal });
      if (!res.ok || /^text\/html\b/i.test(res.headers.get("content-type") ?? "")) return null;
      if (typeof DecompressionStream !== "function" || !res.body) return null;
      body = res.body;
    } else {
      const manifest = await loadDataManifest(basePath);
      signal.throwIfAborted();
      rawAb = await fetchVersionedDataBytes(basePath, key, manifest, timeoutMs, signal);
      body = new Response(rawAb).body;
    }
    signal.throwIfAborted();
    if (body && typeof DecompressionStream === "function") {
      rawAb = await new Response(body.pipeThrough(new DecompressionStream("deflate-raw"), { signal })).arrayBuffer();
    }
    signal.throwIfAborted();
    if (!rawAb) return null;
    const bytes = new Uint8Array(rawAb);
    registerTimelessLutBuffer(key, bytes);
    return bytes;
  }, timeoutMs).catch(error => {
    if (error instanceof TimelessTimeoutError) throw error;
    return null;
  });
  timelessLutInflight.set(key, task);
  try { return await task; } finally { timelessLutInflight.delete(key); }
}

/** Registers optional Timeless Jewel dataset in memory for a game. */
export function registerTimelessJewelData(game: GameId, data: unknown): void {
  timelessJewelStore[game] =
    data && typeof data === 'object' ? (data as TimelessJewelDataset) : null;
}

/** Returns the currently registered Timeless Jewel dataset for `game`, or `null`. */
export function getTimelessJewelData(game: GameId): TimelessJewelDataset | null {
  return timelessJewelStore[game] ?? null;
}

/** Registers optional PoE 2 Runes / Soul Cores dataset in memory. */
export function registerPoe2RunesData(data: unknown): void {
  poe2RunesStore = data && typeof data === 'object' ? (data as Poe2RunesDataset) : null;
}

/** Returns the currently registered PoE 2 Runes dataset, or `null`. */
export function getPoe2RunesData(): Poe2RunesDataset | null {
  return poe2RunesStore;
}

/**
 * Optionally fetches and registers the Timeless Jewel dataset from `/data`.
 * Gracefully no-ops and returns `null` on 404 or offline environments.
 */
export async function loadOfficialTimelessJewels(
  game: GameId,
  basePath = '/data',
): Promise<TimelessJewelDataset | null> {
  if (timelessJewelStore[game]) return timelessJewelStore[game] ?? null;
  if (typeof fetch !== 'function') return null;
  try {
    const manifest = await loadDataManifest(basePath);
    const file = manifest?.games?.[game]?.timelessJewels ?? OFFICIAL_TIMELESS_JEWELS_FILES[game];
    const payload = await fetchVersionedDataJson<unknown>(basePath, file, manifest);
    registerTimelessJewelData(game, payload);
    return getTimelessJewelData(game);
  } catch {
    return null;
  }
}

/**
 * Optionally fetches and registers the PoE 2 Runes / Soul Cores dataset from `/data`.
 * Gracefully no-ops and returns `null` on 404 or offline environments.
 */
export async function loadOfficialPoe2Runes(
  basePath = '/data',
): Promise<Poe2RunesDataset | null> {
  if (poe2RunesStore) return poe2RunesStore;
  if (typeof fetch !== 'function') return null;
  try {
    const manifest = await loadDataManifest(basePath);
    const file = manifest?.games?.poe2?.runes ?? OFFICIAL_POE2_RUNES_FILE;
    const payload = await fetchVersionedDataJson<unknown>(basePath, file, manifest);
    registerPoe2RunesData(payload);
    return getPoe2RunesData();
  } catch {
    return null;
  }
}
