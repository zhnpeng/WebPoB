import type { GameId, Locale, PassiveNode, PassiveNodeVariantEffect, PassiveTreeData } from '@webpob/core';
import {
  registerNotableNameLookup,
  toTraditionalZh,
  type NotableNameLookupOptions,
} from '@webpob/i18n';
import { getBloodlineById } from './bloodlineAscendancies.js';
import { getLocaleOverlay } from './localeOverlay.js';
import { resolveCanonicalPassiveNodeId } from './treeLoader.js';

function canonicalNodeIds(tree: PassiveTreeData, ids: Iterable<number>): number[] {
  return [...new Set(Array.from(ids, id => resolveCanonicalPassiveNodeId(tree, id)))];
}

interface NodeSeed {
  id: number;
  en: string;
  zh: string;
  kind: PassiveNode['kind'];
  angleDeg: number;
  radius: number;
  stats: string[];
  classStartId?: string;
  iconTag?: string;
}

function buildRadialTree(
  game: GameId,
  version: string,
  seeds: NodeSeed[],
  edges: Array<[number, number]>,
  classStartNodeIds: Record<string, number>,
): PassiveTreeData {
  const nodes: Record<number, PassiveNode> = {};

  for (const seed of seeds) {
    const rad = (seed.angleDeg * Math.PI) / 180;
    nodes[seed.id] = {
      id: seed.id,
      name: { en: seed.en, zh: seed.zh },
      kind: seed.kind,
      x: Math.round(Math.cos(rad) * seed.radius),
      y: Math.round(Math.sin(rad) * seed.radius),
      stats: seed.stats,
      adjacent: [],
      classStartId: seed.classStartId,
      iconTag: seed.iconTag,
    };
  }

  for (const [a, b] of edges) {
    const na = nodes[a];
    const nb = nodes[b];
    if (na && nb) {
      if (!na.adjacent.includes(b)) na.adjacent.push(b);
      if (!nb.adjacent.includes(a)) nb.adjacent.push(a);
    }
  }

  return { game, version, nodes, classStartNodeIds };
}

// =============================================================================
// Path of Exile 1 Passive Tree (Starter Radial Topology - Phase 1 MVP)
// Angles follow classic PoE wheel:
//   Witch (Top, -90°), Shadow (Top-Right, -30°), Ranger (Bottom-Right, 30°),
//   Duelist (Bottom, 90°), Marauder (Bottom-Left, 150°), Templar (Top-Left, 210°), Scion (Center, 0)
// =============================================================================
const POE1_SEEDS: NodeSeed[] = [
  // Center Scion hub
  { id: 1000, en: 'Scion', zh: '贵族起点', kind: 'start', angleDeg: 0, radius: 0, stats: [], classStartId: 'Scion' },
  { id: 1001, en: 'Path of the Savant', zh: '博学者之路', kind: 'small', angleDeg: -90, radius: 105, stats: ['+10 to Intelligence', '6% increased Spell Damage'] },
  { id: 1002, en: 'Path of the Hunter', zh: '猎手之路', kind: 'small', angleDeg: 30, radius: 105, stats: ['+10 to Dexterity', '5% increased Attack Speed'] },
  { id: 1003, en: 'Path of the Warrior', zh: '战士之路', kind: 'small', angleDeg: 150, radius: 105, stats: ['+10 to Strength', '+15 to maximum Life'] },
  { id: 1004, en: 'Constitution', zh: '体质', kind: 'notable', angleDeg: 90, radius: 120, stats: ['+25 to maximum Life', '14% increased maximum Life'], iconTag: 'life' },

  // 6 Class Start Nodes (Inner Ring r=250)
  { id: 1100, en: 'Witch', zh: '女巫起点', kind: 'start', angleDeg: -90, radius: 245, stats: [], classStartId: 'Witch' },
  { id: 1200, en: 'Shadow', zh: '暗影刺客起点', kind: 'start', angleDeg: -30, radius: 245, stats: [], classStartId: 'Shadow' },
  { id: 1300, en: 'Ranger', zh: '游侠起点', kind: 'start', angleDeg: 30, radius: 245, stats: [], classStartId: 'Ranger' },
  { id: 1400, en: 'Duelist', zh: '决斗者起点', kind: 'start', angleDeg: 90, radius: 245, stats: [], classStartId: 'Duelist' },
  { id: 1500, en: 'Marauder', zh: '野蛮人起点', kind: 'start', angleDeg: 150, radius: 245, stats: [], classStartId: 'Marauder' },
  { id: 1600, en: 'Templar', zh: '圣堂武僧起点', kind: 'start', angleDeg: 210, radius: 245, stats: [], classStartId: 'Templar' },

  // Inner Highway Ring (r=330) connecting sectors
  { id: 2001, en: 'Intelligence', zh: '智慧', kind: 'small', angleDeg: -108, radius: 330, stats: ['+10 to Intelligence'] },
  { id: 2002, en: 'Spell Damage', zh: '法术伤害', kind: 'small', angleDeg: -72, radius: 330, stats: ['12% increased Spell Damage'] },
  { id: 2003, en: 'Intelligence', zh: '智慧', kind: 'small', angleDeg: -48, radius: 330, stats: ['+10 to Intelligence'] },
  { id: 2004, en: 'Dexterity', zh: '敏捷', kind: 'small', angleDeg: -12, radius: 330, stats: ['+10 to Dexterity'] },
  { id: 2005, en: 'Evasion and Life', zh: '闪避与生命', kind: 'small', angleDeg: 12, radius: 330, stats: ['12% increased Evasion Rating', '5% increased maximum Life'] },
  { id: 2006, en: 'Dexterity', zh: '敏捷', kind: 'small', angleDeg: 48, radius: 330, stats: ['+10 to Dexterity'] },
  { id: 2007, en: 'Attack Speed', zh: '攻击速度', kind: 'small', angleDeg: 72, radius: 330, stats: ['5% increased Attack Speed'] },
  { id: 2008, en: 'Strength', zh: '力量', kind: 'small', angleDeg: 108, radius: 330, stats: ['+10 to Strength'] },
  { id: 2009, en: 'Armour and Life', zh: '护甲与生命', kind: 'small', angleDeg: 132, radius: 330, stats: ['12% increased Armour', '5% increased maximum Life'] },
  { id: 2010, en: 'Strength', zh: '力量', kind: 'small', angleDeg: 168, radius: 330, stats: ['+10 to Strength'] },
  { id: 2011, en: 'Elemental Resistances', zh: '元素抗性', kind: 'small', angleDeg: 192, radius: 330, stats: ['+8% to all Elemental Resistances'] },
  { id: 2012, en: 'Intelligence and Strength', zh: '智慧与力量', kind: 'small', angleDeg: 228, radius: 330, stats: ['+10 to Intelligence', '+10 to Strength'] },

  // Witch Sector (-90°): Spell / Lightning / Energy Shield / Crit
  { id: 3101, en: 'Arcanist Dominion', zh: '奥术支配', kind: 'notable', angleDeg: -90, radius: 395, stats: ['24% increased Spell Damage', '6% increased Cast Speed', '+20 to Intelligence'], iconTag: 'spell' },
  { id: 3102, en: 'Lightning Damage', zh: '闪电伤害', kind: 'small', angleDeg: -102, radius: 470, stats: ['14% increased Lightning Damage'] },
  { id: 3103, en: 'Storm Weaver', zh: '风暴编织', kind: 'notable', angleDeg: -96, radius: 555, stats: ['30% increased Lightning Damage', '8% increased Cast Speed', 'Damage Penetrates 6% Lightning Resistance'], iconTag: 'lightning' },
  { id: 3104, en: 'Energy Shield', zh: '能量护盾', kind: 'small', angleDeg: -78, radius: 470, stats: ['10% increased maximum Energy Shield'] },
  { id: 3105, en: 'Arcane Focus', zh: '秘术专注', kind: 'notable', angleDeg: -70, radius: 555, stats: ['25% increased maximum Energy Shield', '+20 to Intelligence'], iconTag: 'es' },
  { id: 3106, en: 'Cruel Preparation', zh: '残酷预备', kind: 'notable', angleDeg: -120, radius: 470, stats: ['10% increased maximum Life', '+8% to all Elemental Resistances'], iconTag: 'life' },
  { id: 3107, en: 'Heart of Flame', zh: '烈焰之心', kind: 'notable', angleDeg: -135, radius: 560, stats: ['32% increased Fire Damage', 'Damage Penetrates 8% Fire Resistance'], iconTag: 'fire' },
  { id: 3108, en: 'Chaos Inoculation', zh: '异灵之体 (CI)', kind: 'keystone', angleDeg: -60, radius: 660, stats: ['Maximum Life becomes 1, Immune to Chaos Damage', '15% more Energy Shield'], iconTag: 'keystone' },

  // Shadow Sector (-30°): Crit / Cold / Chaos / Trickster Defences
  { id: 3201, en: 'Assassination', zh: '暗杀', kind: 'notable', angleDeg: -30, radius: 410, stats: ['40% increased Critical Strike Chance', '+25% to Global Critical Strike Multiplier'], iconTag: 'crit' },
  { id: 3202, en: 'Spell Crit', zh: '法术暴击', kind: 'small', angleDeg: -42, radius: 495, stats: ['20% increased Critical Strike Chance for Spells'] },
  { id: 3203, en: 'Doom Cast', zh: '毁灭施法', kind: 'notable', angleDeg: -45, radius: 585, stats: ['60% increased Critical Strike Chance for Spells', '+20% to Global Critical Strike Multiplier'], iconTag: 'crit' },
  { id: 3204, en: 'Written in Blood', zh: '血书', kind: 'notable', angleDeg: -16, radius: 495, stats: ['10% increased maximum Life', '12% increased maximum Energy Shield', '+15 to Strength'], iconTag: 'life' },
  { id: 3205, en: 'Elemental Focus', zh: '元素专注', kind: 'notable', angleDeg: -26, radius: 590, stats: ['26% increased Elemental Damage', '10% increased Cast Speed'], iconTag: 'ele' },
  { id: 3206, en: 'Ghost Dance', zh: '幽灵舞步', kind: 'keystone', angleDeg: -8, radius: 650, stats: ['20% increased Evasion Rating', '15% increased maximum Energy Shield'], iconTag: 'keystone' },

  // Ranger Sector (30°): Bow / Projectile / Spell Suppression / Move Speed
  { id: 3301, en: 'Finesse', zh: '灵巧', kind: 'notable', angleDeg: 30, radius: 410, stats: ['8% increased Attack Speed', '+150 to Accuracy Rating', '+20 to Dexterity'], iconTag: 'attack' },
  { id: 3302, en: 'Projectile Damage', zh: '投射物伤害', kind: 'small', angleDeg: 18, radius: 495, stats: ['14% increased Projectile Damage'] },
  { id: 3303, en: 'Ballistics', zh: '弹道学', kind: 'notable', angleDeg: 14, radius: 585, stats: ['28% increased Projectile Damage', '+20 to Dexterity', '+120 to Accuracy Rating'], iconTag: 'proj' },
  { id: 3304, en: 'Inveterate', zh: '老练', kind: 'notable', angleDeg: 42, radius: 495, stats: ['+18% chance to Suppress Spell Damage', '15% increased Evasion Rating'], iconTag: 'suppress' },
  { id: 3305, en: 'Herbalism', zh: '草药学', kind: 'notable', angleDeg: 32, radius: 590, stats: ['10% increased maximum Life', '+20 to maximum Life', '8% increased Movement Speed'], iconTag: 'life' },
  { id: 3306, en: 'King of the Hill', zh: '山丘之王', kind: 'notable', angleDeg: 52, radius: 585, stats: ['45% increased Critical Strike Chance', '+25% to Global Critical Strike Multiplier', '20% increased Attack Damage'], iconTag: 'crit' },

  // Duelist Sector (90°): Melee / Attack / Block / Life
  { id: 3401, en: 'Art of the Gladiator', zh: '角斗士技艺', kind: 'notable', angleDeg: 90, radius: 410, stats: ['12% increased Attack Speed', '10% increased Movement Speed', '+20 to Dexterity'], iconTag: 'attack' },
  { id: 3402, en: 'Melee Physical', zh: '近战物理', kind: 'small', angleDeg: 78, radius: 495, stats: ['14% increased Melee Damage'] },
  { id: 3403, en: 'Master of the Arena', zh: '竞技场大师', kind: 'notable', angleDeg: 82, radius: 585, stats: ['24% increased Melee Damage', '+20 to Strength', 'Regenerate 1.5% of Life per second'], iconTag: 'melee' },
  { id: 3404, en: 'Golem\'s Blood', zh: '魔像之血', kind: 'notable', angleDeg: 104, radius: 495, stats: ['12% increased maximum Life', 'Regenerate 1.6% of Life per second'], iconTag: 'life' },
  { id: 3405, en: 'Testudo', zh: '龟甲阵', kind: 'notable', angleDeg: 108, radius: 585, stats: ['+12% Chance to Block Attack Damage', '25% increased Armour'], iconTag: 'block' },
  { id: 3406, en: 'Iron Reflexes', zh: '霸体', kind: 'keystone', angleDeg: 68, radius: 660, stats: ['30% increased Armour', '+300 to Armour'], iconTag: 'keystone' },

  // Marauder Sector (150°): Life / Armour / Fire / Resolute Technique
  { id: 3501, en: 'Born to Fight', zh: '生而好战', kind: 'notable', angleDeg: 150, radius: 410, stats: ['26% increased Physical Damage', '6% increased Attack Speed', '+20 to Strength'], iconTag: 'melee' },
  { id: 3502, en: 'Maximum Life', zh: '最大生命', kind: 'small', angleDeg: 138, radius: 495, stats: ['6% increased maximum Life'] },
  { id: 3503, en: 'Juggernaut', zh: '主宰', kind: 'notable', angleDeg: 136, radius: 585, stats: ['12% increased maximum Life', '36% increased Armour', '+25 to maximum Life'], iconTag: 'life' },
  { id: 3504, en: 'Diamond Skin', zh: '钻石皮肤', kind: 'notable', angleDeg: 164, radius: 495, stats: ['+15% to all Elemental Resistances', '+2% to maximum Fire Resistance'], iconTag: 'res' },
  { id: 3505, en: 'Resolute Technique', zh: '坚毅之心 (RT)', kind: 'keystone', angleDeg: 168, radius: 645, stats: ["Your Hits can't be Evaded", 'Never deal Critical Strikes'], iconTag: 'keystone' },

  // Templar Sector (210°): Elemental / Mana / Life / Mind over Matter
  { id: 3601, en: 'Discipline and Training', zh: '纪律与训练', kind: 'notable', angleDeg: 210, radius: 410, stats: ['10% increased maximum Life', '+30 to maximum Life'], iconTag: 'life' },
  { id: 3602, en: 'Elemental Damage', zh: '元素伤害', kind: 'small', angleDeg: 198, radius: 495, stats: ['14% increased Elemental Damage'] },
  { id: 3603, en: 'Divine Judgement', zh: '神圣审判', kind: 'notable', angleDeg: 195, radius: 585, stats: ['40% increased Elemental Damage', 'Damage Penetrates 5% Elemental Resistance'], iconTag: 'ele' },
  { id: 3604, en: 'Sanctity', zh: '圣洁', kind: 'notable', angleDeg: 224, radius: 495, stats: ['20% increased Armour', '15% increased maximum Energy Shield', 'Regenerate 1% of Life per second', '+15 to Strength'], iconTag: 'es' },
  { id: 3605, en: 'Mind Over Matter', zh: '心灵升华 (MoM)', kind: 'keystone', angleDeg: 228, radius: 645, stats: ['30% of Damage is taken from Mana before Life', '+60 to maximum Mana', '20% increased maximum Mana'], iconTag: 'keystone' },
  { id: 3606, en: 'Elemental Overload', zh: '元素超载 (EO)', kind: 'keystone', angleDeg: -145, radius: 660, stats: ['35% more Elemental Damage'], iconTag: 'keystone' },
];

const POE1_EDGES: Array<[number, number]> = [
  // Scion hub to inner class starts
  [1000, 1001], [1001, 1100],
  [1000, 1002], [1002, 1300],
  [1000, 1003], [1003, 1500],
  [1000, 1004], [1004, 1400],
  // Inner class starts to highway ring
  [1100, 2001], [1100, 2002],
  [1200, 2003], [1200, 2004],
  [1300, 2005], [1300, 2006],
  [1400, 2007], [1400, 2008],
  [1500, 2009], [1500, 2010],
  [1600, 2011], [1600, 2012],
  // Complete ring connectivity
  [2001, 2012], [2002, 2003], [2004, 2005], [2006, 2007], [2008, 2009], [2010, 2011],
  // Witch branches
  [2001, 3101], [2002, 3101],
  [3101, 3102], [3102, 3103],
  [3101, 3104], [3104, 3105], [3105, 3108],
  [2001, 3106], [3106, 3107], [3107, 3606],
  // Shadow branches
  [2003, 3201], [2004, 3201],
  [3201, 3202], [3202, 3203], [3203, 3105],
  [3201, 3204], [3204, 3205], [3204, 3206],
  // Ranger branches
  [2005, 3301], [2006, 3301],
  [3301, 3302], [3302, 3303], [3303, 3206],
  [3301, 3304], [3304, 3305], [3304, 3306],
  // Duelist branches
  [2007, 3401], [2008, 3401],
  [3401, 3402], [3402, 3403], [3402, 3406], [3306, 3406],
  [3401, 3404], [3404, 3405],
  // Marauder branches
  [2009, 3501], [2010, 3501],
  [3501, 3502], [3502, 3503], [3405, 3503],
  [3501, 3504], [3504, 3505],
  // Templar branches
  [2011, 3601], [2012, 3601],
  [3601, 3602], [3602, 3603], [3504, 3603],
  [3601, 3604], [3604, 3605], [3604, 3106],
];

export const POE1_TREE: PassiveTreeData = buildRadialTree(
  'poe1',
  '3_30',
  POE1_SEEDS,
  POE1_EDGES,
  {
    Witch: 1100,
    Shadow: 1200,
    Ranger: 1300,
    Duelist: 1400,
    Marauder: 1500,
    Templar: 1600,
    Scion: 1000,
  },
);

// =============================================================================
// Path of Exile 2 Passive Tree (Starter Radial Topology with Spirit & Weapon Sets)
// =============================================================================
const POE2_SEEDS: NodeSeed[] = [
  // Class starts arranged on inner ring (r=220)
  { id: 5100, en: 'Sorceress / Witch', zh: '魔巫 / 女巫起点', kind: 'start', angleDeg: -90, radius: 220, stats: [], classStartId: 'Sorceress' },
  { id: 5200, en: 'Monk', zh: '行者起点', kind: 'start', angleDeg: -30, radius: 220, stats: [], classStartId: 'Monk' },
  { id: 5300, en: 'Ranger / Huntress', zh: '游侠 / 女猎手起点', kind: 'start', angleDeg: 30, radius: 220, stats: [], classStartId: 'Ranger' },
  { id: 5400, en: 'Mercenary', zh: '佣兵起点', kind: 'start', angleDeg: 90, radius: 220, stats: [], classStartId: 'Mercenary' },
  { id: 5500, en: 'Warrior', zh: '战士起点', kind: 'start', angleDeg: 150, radius: 220, stats: [], classStartId: 'Warrior' },
  { id: 5600, en: 'Druid / Templar', zh: '德鲁伊 / 圣堂起点', kind: 'start', angleDeg: 210, radius: 220, stats: [], classStartId: 'Witch' },

  // Attribute Highway Ring (r=320)
  { id: 6001, en: 'Intelligence', zh: '智慧', kind: 'small', angleDeg: -108, radius: 320, stats: ['+5 to Intelligence'] },
  { id: 6002, en: 'Spell Damage', zh: '法术伤害', kind: 'small', angleDeg: -72, radius: 320, stats: ['12% increased Spell Damage'] },
  { id: 6003, en: 'Intelligence', zh: '智慧', kind: 'small', angleDeg: -48, radius: 320, stats: ['+5 to Intelligence'] },
  { id: 6004, en: 'Dexterity', zh: '敏捷', kind: 'small', angleDeg: -12, radius: 320, stats: ['+5 to Dexterity'] },
  { id: 6005, en: 'Evasion Rating', zh: '闪避值', kind: 'small', angleDeg: 12, radius: 320, stats: ['14% increased Evasion Rating'] },
  { id: 6006, en: 'Dexterity', zh: '敏捷', kind: 'small', angleDeg: 48, radius: 320, stats: ['+5 to Dexterity'] },
  { id: 6007, en: 'Attack Damage', zh: '攻击伤害', kind: 'small', angleDeg: 72, radius: 320, stats: ['12% increased Attack Damage'] },
  { id: 6008, en: 'Strength', zh: '力量', kind: 'small', angleDeg: 108, radius: 320, stats: ['+5 to Strength'] },
  { id: 6009, en: 'Armour', zh: '护甲', kind: 'small', angleDeg: 132, radius: 320, stats: ['14% increased Armour'] },
  { id: 6010, en: 'Strength', zh: '力量', kind: 'small', angleDeg: 168, radius: 320, stats: ['+5 to Strength'] },
  { id: 6011, en: 'Elemental Resistances', zh: '元素抗性', kind: 'small', angleDeg: 192, radius: 320, stats: ['+8% to all Elemental Resistances'] },
  { id: 6012, en: 'Spirit Flow', zh: '精魂涌流', kind: 'small', angleDeg: 228, radius: 320, stats: ['+10 to Spirit', '+5 to Intelligence'] },

  // Sorceress / Witch Sector (-90°): Lightning / Cold / ES / Mana / Spirit
  { id: 7101, en: 'Raw Power', zh: '原始力量', kind: 'notable', angleDeg: -90, radius: 405, stats: ['24% increased Spell Damage', '+15 to Intelligence'], iconTag: 'spell' },
  { id: 7102, en: 'Lightning Mastery', zh: '闪电专精', kind: 'small', angleDeg: -102, radius: 490, stats: ['15% increased Lightning Damage'] },
  { id: 7103, en: 'Lightning Rod', zh: '引雷针', kind: 'notable', angleDeg: -96, radius: 580, stats: ['35% increased Lightning Damage', 'Damage Penetrates 10% Lightning Resistance', '8% increased Cast Speed'], iconTag: 'lightning' },
  { id: 7104, en: 'Patient Barrier', zh: '坚忍屏障', kind: 'notable', angleDeg: -74, radius: 495, stats: ['40% increased maximum Energy Shield', '+30 to maximum Energy Shield'], iconTag: 'es' },
  { id: 7105, en: 'Pure Energy', zh: '纯粹能量', kind: 'notable', angleDeg: -66, radius: 590, stats: ['30% increased maximum Energy Shield', '+15 to Intelligence', '+15 to Spirit'], iconTag: 'es' },
  { id: 7106, en: 'Wildfire', zh: '野火蔓延', kind: 'notable', angleDeg: -118, radius: 510, stats: ['36% increased Fire Damage', '10% increased Area Damage'], iconTag: 'fire' },
  { id: 7107, en: 'Chaos Inoculation', zh: '异灵之体', kind: 'keystone', angleDeg: -56, radius: 680, stats: ['Maximum Life becomes 1, Immune to Chaos Damage', '20% more Energy Shield'], iconTag: 'keystone' },
  { id: 7108, en: 'Eldritch Battery', zh: '异能魔力', kind: 'keystone', angleDeg: -115, radius: 660, stats: ['+180 to maximum Mana', '25% increased maximum Mana'], iconTag: 'keystone' },

  // Monk Sector (-30°): Quarterstaff / Crit / Cold / Lightning / Spirit
  { id: 7201, en: 'Flow Like Water', zh: '势如流水', kind: 'notable', angleDeg: -30, radius: 405, stats: ['10% increased Attack and Cast Speed', '18% increased Elemental Damage'], iconTag: 'attack' },
  { id: 7202, en: 'Crit Chance', zh: '暴击几率', kind: 'small', angleDeg: -40, radius: 495, stats: ['22% increased Critical Strike Chance'] },
  { id: 7203, en: 'Deadly Force', zh: '致命打击', kind: 'notable', angleDeg: -42, radius: 585, stats: ['45% increased Critical Strike Chance', '+30% to Global Critical Strike Multiplier'], iconTag: 'crit' },
  { id: 7204, en: 'Spectral Ward', zh: '魂灵结界', kind: 'notable', angleDeg: -18, radius: 495, stats: ['25% increased Evasion Rating', '25% increased maximum Energy Shield', '+20 to Spirit'], iconTag: 'es' },
  { id: 7205, en: 'Essence of the Mountain', zh: '群山精华', kind: 'notable', angleDeg: -22, radius: 590, stats: ['Gain 15% of Physical Damage as Extra Cold Damage', '24% increased Cold Damage'], iconTag: 'cold' },

  // Ranger / Huntress Sector (30°): Bow / Projectile / Movement Speed / Evasion
  { id: 7301, en: 'Honed Instincts', zh: '娴熟本能', kind: 'notable', angleDeg: 30, radius: 405, stats: ['10% increased Attack Speed', '8% increased Movement Speed', '+15 to Dexterity'], iconTag: 'attack' },
  { id: 7302, en: 'Projectile Damage', zh: '投射物伤害', kind: 'small', angleDeg: 18, radius: 495, stats: ['15% increased Projectile Damage'] },
  { id: 7303, en: 'Master Fletching', zh: '制箭大师', kind: 'notable', angleDeg: 14, radius: 585, stats: ['32% increased Projectile Damage', '+180 to Accuracy Rating'], iconTag: 'proj' },
  { id: 7304, en: 'Enhanced Reflexes', zh: '强化反射', kind: 'notable', angleDeg: 44, radius: 495, stats: ['35% increased Evasion Rating', '+12% to all Elemental Resistances'], iconTag: 'evasion' },
  { id: 7305, en: 'Acrobatics', zh: '移形换影', kind: 'keystone', angleDeg: 32, radius: 645, stats: ['25% increased Evasion Rating', '10% increased Movement Speed'], iconTag: 'keystone' },

  // Mercenary Sector (90°): Crossbow / Weapon Set / Reload / Two-Handed
  { id: 7401, en: 'Merciless Munitions', zh: '无情弹药', kind: 'notable', angleDeg: 90, radius: 405, stats: ['28% increased Attack Damage', '8% increased Attack Speed'], iconTag: 'attack' },
  { id: 7402, en: 'Weapon Mastery', zh: '武器专精', kind: 'small', angleDeg: 78, radius: 495, stats: ['14% increased Physical Damage'] },
  { id: 7403, en: 'Full Salvo', zh: '全弹发射', kind: 'notable', angleDeg: 80, radius: 585, stats: ['30% increased Projectile Damage', '20% increased Elemental Damage'], iconTag: 'proj' },
  { id: 7404, en: 'Adrenaline Rush', zh: '激情冲动', kind: 'notable', angleDeg: 104, radius: 495, stats: ['+40 to maximum Life', '20% increased Armour', '20% increased Evasion Rating'], iconTag: 'life' },

  // Warrior Sector (150°): Slam / Armour / Block / Life / Giant's Blood
  { id: 7501, en: 'Brutal', zh: '凶残', kind: 'notable', angleDeg: 150, radius: 405, stats: ['30% increased Physical Damage', '+20 to Strength'], iconTag: 'melee' },
  { id: 7502, en: 'Heavy Armour', zh: '全副武装', kind: 'small', angleDeg: 138, radius: 495, stats: ['18% increased Armour'] },
  { id: 7503, en: 'Titanic Might', zh: '泰坦神力', kind: 'notable', angleDeg: 136, radius: 585, stats: ['35% increased Melee Damage', '+45 to maximum Life', '30% increased Armour'], iconTag: 'melee' },
  { id: 7504, en: 'Prism Guard', zh: '棱彩卫士', kind: 'notable', angleDeg: 164, radius: 495, stats: ['+14% to all Elemental Resistances', '+2% to maximum Fire Resistance', '+10% Chance to Block Attack Damage'], iconTag: 'res' },
  { id: 7505, en: 'Resolute Technique', zh: '坚毅之心', kind: 'keystone', angleDeg: 168, radius: 645, stats: ["Your Hits can't be Evaded", 'Never deal Critical Strikes'], iconTag: 'keystone' },

  // Druid / Spirit Sector (210°): Spirit / Elemental / Mind over Matter
  { id: 7601, en: 'Harmonious Spirit', zh: '和谐精魂', kind: 'notable', angleDeg: 210, radius: 405, stats: ['+30 to Spirit', '20% increased Elemental Damage', '+10% to all Elemental Resistances'], iconTag: 'spirit' },
  { id: 7602, en: 'Mind Over Matter', zh: '心灵升华', kind: 'keystone', angleDeg: 222, radius: 575, stats: ['30% of Damage is taken from Mana before Life', '+100 to maximum Mana', '25% increased maximum Mana'], iconTag: 'keystone' },
];

const POE2_EDGES: Array<[number, number]> = [
  // Class starts to ring
  [5100, 6001], [5100, 6002],
  [5200, 6003], [5200, 6004],
  [5300, 6005], [5300, 6006],
  [5400, 6007], [5400, 6008],
  [5500, 6009], [5500, 6010],
  [5600, 6011], [5600, 6012],
  // Ring connections
  [6001, 6012], [6002, 6003], [6004, 6005], [6006, 6007], [6008, 6009], [6010, 6011],
  // Sorceress branches
  [6001, 7101], [6002, 7101],
  [7101, 7102], [7102, 7103],
  [7101, 7104], [7104, 7105], [7105, 7107],
  [6001, 7106], [7106, 7108],
  // Monk branches
  [6003, 7201], [6004, 7201],
  [7201, 7202], [7202, 7203], [7203, 7105],
  [7201, 7204], [7204, 7205],
  // Ranger branches
  [6005, 7301], [6006, 7301],
  [7301, 7302], [7302, 7303], [7303, 7204],
  [7301, 7304], [7304, 7305],
  // Mercenary branches
  [6007, 7401], [6008, 7401],
  [7401, 7402], [7402, 7403], [7403, 7304],
  [7401, 7404],
  // Warrior branches
  [6009, 7501], [6010, 7501],
  [7501, 7502], [7502, 7503], [7404, 7503],
  [7501, 7504], [7504, 7505],
  // Spirit / Druid branches
  [6011, 7601], [6012, 7601],
  [7601, 7602], [7601, 7106], [7504, 7601],
];

export const POE2_TREE: PassiveTreeData = buildRadialTree(
  'poe2',
  '1_0',
  POE2_SEEDS,
  POE2_EDGES,
  {
    Sorceress: 5100,
    Witch: 5100,
    Monk: 5200,
    Shadow: 5200,
    Ranger: 5300,
    Huntress: 5300,
    Mercenary: 5400,
    Duelist: 5400,
    Warrior: 5500,
    Druid: 5600,
  },
);

/**
 * Multi-version official tree storage. Each game keeps a map keyed by the
 * normalized tree version (e.g. `3_30`, `0_5`, `1_0`) so historical build share
 * links keep resolving their exact passive tree even after a season rolls over.
 */
const registeredOfficialTrees: Record<GameId, Map<string, PassiveTreeData>> = {
  poe1: new Map<string, PassiveTreeData>(),
  poe2: new Map<string, PassiveTreeData>(),
};

/** Version the active/latest official tree of each game currently uses. */
const latestTreeVersion: Partial<Record<GameId, string>> = {};

/**
 * Normalizes a raw tree version to its canonical key form: `3.30`, `3-30`,
 * `v3_30`, `3_30` all become `3_30`.
 */
export function normalizeTreeVersion(version?: string): string {
  const raw = String(version ?? '').trim().toLowerCase().replace(/^v/, '');
  if (!raw) return '';
  return raw.replace(/[.-]/g, '_');
}

/**
 * Registers a hydrated passive tree. Trees are stored by normalized version while
 * also marking it as the game's latest active official tree.
 */
export function registerTreeData(tree: PassiveTreeData): void {
  const key = normalizeTreeVersion(tree.version) || tree.version;
  const bucket = registeredOfficialTrees[tree.game];
  if (bucket instanceof Map) {
    bucket.set(key, tree);
  }
  if (tree.isOfficialFull) {
    // Only the first official tree becomes "latest" by default. Callers loading a
    // historical version (or the manifest's latest) can override explicitly via
    // `setLatestTreeVersion` so old share links never dethrone the active tree.
    if (!latestTreeVersion[tree.game]) latestTreeVersion[tree.game] = tree.version;
  }
}

/** Explicitly sets the active/latest official tree version for `game`. */
export function setLatestTreeVersion(game: GameId, version: string): void {
  latestTreeVersion[game] = version;
}

const getTreeBucket = (game: GameId): Map<string, PassiveTreeData> => {
  const bucket = registeredOfficialTrees[game];
  return bucket instanceof Map ? bucket : new Map<string, PassiveTreeData>();
};

const HAS_CJK_NODE_NAME_RE = /[\u3400-\u9fff]/;
interface TreeNotableIndex {
  all: Map<string, PassiveNode>;
  zhCn: Map<string, PassiveNode>;
  zhTw: Map<string, PassiveNode>;
  ascAll: Map<string, PassiveNode>;
  ascZhCn: Map<string, PassiveNode>;
  ascZhTw: Map<string, PassiveNode>;
}
const treeNotableIndexCache = new WeakMap<PassiveTreeData, {
  overlay: ReturnType<typeof getLocaleOverlay>;
  index: TreeNotableIndex;
}>();

function getTreeNotableIndex(tree: PassiveTreeData): TreeNotableIndex {
  // Locale packs can be applied or replaced after the tree was first queried.
  const overlay = getLocaleOverlay(tree.game, 'zh-TW');
  const cached = treeNotableIndexCache.get(tree);
  if (cached && cached.overlay === overlay) return cached.index;
  const index: TreeNotableIndex = {
    all: new Map<string, PassiveNode>(),
    zhCn: new Map<string, PassiveNode>(),
    zhTw: new Map<string, PassiveNode>(),
    ascAll: new Map<string, PassiveNode>(),
    ascZhCn: new Map<string, PassiveNode>(),
    ascZhTw: new Map<string, PassiveNode>(),
  };
  // Allocations favor main-tree notables over ascendancies and small nodes.
  // Break genuine translation ties by stable node ID, independent of insertion order.
  const priority = (node: PassiveNode) => node.kind === 'notable' || node.kind === 'keystone'
    ? (node.ascendancyId ? 1 : 2) : 0;
  const ascPriority = (node: PassiveNode) => (node.kind === 'notable' || node.kind === 'keystone' ? 2 : 1);
  const put = (map: Map<string, PassiveNode>, raw: string | undefined, node: PassiveNode, score: (n: PassiveNode) => number) => {
    const key = raw?.trim().toLowerCase();
    if (!key) return;
    const prev = map.get(key);
    if (!prev || score(node) > score(prev) || (score(node) === score(prev) && node.id < prev.id)) {
      map.set(key, node);
    }
  };
  for (const node of Object.values(tree.nodes)) {
    const { en, zh, zhTw } = node.name;
    if (!en?.trim()) continue;
    const tw = zhTw && HAS_CJK_NODE_NAME_RE.test(zhTw) ? zhTw : zh && toTraditionalZh(zh);
    put(index.all, en, node, priority);
    put(index.all, zh, node, priority);
    put(index.all, tw, node, priority);
    if (zh && HAS_CJK_NODE_NAME_RE.test(zh)) put(index.zhCn, zh, node, priority);
    if (tw && HAS_CJK_NODE_NAME_RE.test(tw)) put(index.zhTw, tw, node, priority);
    if (node.ascendancyId) {
      put(index.ascAll, en, node, ascPriority);
      put(index.ascAll, zh, node, ascPriority);
      put(index.ascAll, tw, node, ascPriority);
      if (zh && HAS_CJK_NODE_NAME_RE.test(zh)) put(index.ascZhCn, zh, node, ascPriority);
      if (tw && HAS_CJK_NODE_NAME_RE.test(tw)) put(index.ascZhTw, tw, node, ascPriority);
    }
  }
  treeNotableIndexCache.set(tree, { overlay, index });
  return index;
}

function lookupLocalizedNotableName(
  game: GameId,
  name: string,
  locale: Locale,
  options?: NotableNameLookupOptions,
): string | undefined {
  const key = name.trim().toLowerCase();
  if (!key) return undefined;
  const bucket = getTreeBucket(game);
  const candidates: PassiveTreeData[] = [];
  const latestKey = latestTreeVersion[game] ? normalizeTreeVersion(latestTreeVersion[game]) : '';
  if (latestKey) {
    const latest = bucket.get(latestKey);
    if (latest) candidates.push(latest);
  }
  for (const tree of bucket.values()) {
    if (!candidates.includes(tree)) candidates.push(tree);
  }
  const tierSelectors: Array<(idx: TreeNotableIndex) => Map<string, PassiveNode>> = options?.preferAscendancy
    ? options.sourceLocale === 'zh-TW'
      ? [(i) => i.ascZhTw, (i) => i.ascAll, (i) => i.zhTw, (i) => i.all]
      : options.sourceLocale === 'zh-CN'
        ? [(i) => i.ascZhCn, (i) => i.ascAll, (i) => i.zhCn, (i) => i.all]
        : [(i) => i.ascAll, (i) => i.all]
    : options?.sourceLocale === 'zh-TW'
      ? [(i) => i.zhTw, (i) => i.all]
      : options?.sourceLocale === 'zh-CN'
        ? [(i) => i.zhCn, (i) => i.all]
        : [(i) => i.all];

  for (const selectMap of tierSelectors) {
    for (const tree of candidates) {
      const node = selectMap(getTreeNotableIndex(tree)).get(key);
      if (!node) continue;
      if (locale === 'en') return node.name.en;
      const zhTw = node.name.zhTw?.trim();
      const zh = node.name.zh?.trim();
      if (locale === 'zh-TW') {
        if (zhTw && HAS_CJK_NODE_NAME_RE.test(zhTw)) return zhTw;
        if (zh && HAS_CJK_NODE_NAME_RE.test(zh)) return toTraditionalZh(zh);
      } else if (zh && HAS_CJK_NODE_NAME_RE.test(zh)) {
        return zh;
      }
    }
  }
  return undefined;
}

registerNotableNameLookup('poe1', (name, locale, options) => lookupLocalizedNotableName('poe1', name, locale, options));
registerNotableNameLookup('poe2', (name, locale, options) => lookupLocalizedNotableName('poe2', name, locale, options));

/**
 * Returns true when an official full tree is loaded for `game`. When `treeVersion`
 * is supplied, only that specific version counts. Passing `'latest'` requires the
 * manifest-pinned latest tree version to be loaded (never short-circuiting on a
 * previously loaded historical tree such as `0_5` when `1_0` is latest).
 */
export function hasOfficialTreeLoaded(game: GameId, treeVersion?: string): boolean {
  const bucket = getTreeBucket(game);
  if (treeVersion && treeVersion !== 'latest') {
    return Boolean(bucket.get(normalizeTreeVersion(treeVersion))?.isOfficialFull);
  }
  const latest = getLatestTreeVersion(game);
  if (latest) {
    return Boolean(bucket.get(normalizeTreeVersion(latest))?.isOfficialFull);
  }
  if (treeVersion === 'latest') return false;
  return [...bucket.values()].some((t) => t.isOfficialFull);
}

/** Lists the normalized versions of every official tree loaded for `game`. */
export function getLoadedTreeVersions(game: GameId): string[] {
  return [...getTreeBucket(game).entries()]
    .filter(([, tree]) => tree.isOfficialFull)
    .map(([key]) => key);
}

/** Latest active official tree version for `game`, if any has been loaded. */
export function getLatestTreeVersion(game: GameId): string | undefined {
  return latestTreeVersion[game];
}

/**
 * Returns the tree for `game`. If `treeVersion` is provided and that exact
 * historical tree is loaded, it wins; otherwise this falls back to the latest
 * loaded official tree, or the built-in sample tree.
 */
export function getTreeForGame(game: GameId, treeVersion?: string): PassiveTreeData {
  const bucket = getTreeBucket(game);
  if (treeVersion) {
    const exact = bucket.get(normalizeTreeVersion(treeVersion));
    if (exact) return exact;
  }
  const official = [...bucket.values()].filter((t) => t.isOfficialFull);
  if (official.length > 0) {
    const latest = getLatestTreeVersion(game);
    const preferred = latest
      ? official.find((t) => normalizeTreeVersion(t.version) === normalizeTreeVersion(latest))
      : undefined;
    return preferred ?? official[official.length - 1]!;
  }
  return game === 'poe2' ? POE2_TREE : POE1_TREE;
}

/** Resolve an official effect ID without treating it as a passive graph node. */
export function getSelectedPassiveVariantEffect(
  node: PassiveNode | undefined,
  value: string | undefined,
): PassiveNodeVariantEffect | undefined {
  return node?.variantEffects?.find(effect => String(effect.id) === value);
}

/**
 * Promote explicit multiple-choice option IDs (e.g. PoE 2 Path Seeker choices 12795 / 57253,
 * which Desktop PoB2 & GGG character exports emit directly in `nodes` / `hashes` while WebPoB's
 * compact tree stores them in `parent.variantEffects`) into `masteryEffects[parent.id]`.
 * Explicit child option allocations take precedence over legacy `<VariantOverride>` entries (#2984).
 */
export function promoteExplicitPassiveVariantNodes(
  tree: PassiveTreeData,
  allocatedNodeIds: Iterable<number>,
  rawCandidateNodeIds: Iterable<number>,
  masteryEffects: Record<number, string> = {},
  activeAscendancyId?: string,
): Record<number, string> {
  const allocatedSet = new Set(canonicalNodeIds(tree, allocatedNodeIds));
  const rawSet = new Set<number>();
  for (const rawId of rawCandidateNodeIds) {
    if (Number.isFinite(rawId)) rawSet.add(rawId);
  }
  if (rawSet.size === 0) return { ...masteryEffects };
  const matchesAscendancy = (ascendancyId?: string) =>
    activeAscendancyId === undefined ||
    !ascendancyId ||
    normalizeAscendancyTreeKey(ascendancyId) === normalizeAscendancyTreeKey(activeAscendancyId);
  const promoted = { ...masteryEffects };
  for (const id of allocatedSet) {
    const parent = tree.nodes[id];
    if (!parent?.variantEffects?.length || !matchesAscendancy(parent.ascendancyId)) continue;
    const matched = parent.variantEffects.filter(
      effect => !tree.nodes[effect.id] && rawSet.has(effect.id),
    );
    if (matched.length === 1) {
      promoted[parent.id] = String(matched[0]!.id);
    } else if (matched.length > 1) {
      const existing = promoted[parent.id];
      const keepExisting = matched.find(effect => String(effect.id) === existing);
      promoted[parent.id] = String((keepExisting ?? matched[0]!).id);
    }
  }
  return promoted;
}

/** Restore legacy variant choices only when allocated dependants agree on one effect. */
export function inferPassiveVariantEffects(
  tree: PassiveTreeData,
  allocatedNodeIds: Iterable<number>,
  masteryEffects: Record<number, string> = {},
  activeAscendancyId?: string,
): Record<number, string> {
  const allocatedSet = new Set(canonicalNodeIds(tree, allocatedNodeIds));
  const effects = new Map<number, { parentId: number; effectId: number }>();
  const matchesAscendancy = (ascendancyId?: string) => activeAscendancyId === undefined || !ascendancyId ||
    normalizeAscendancyTreeKey(ascendancyId) === normalizeAscendancyTreeKey(activeAscendancyId);
  for (const id of allocatedSet) {
    const parent = tree.nodes[id];
    if (!parent?.variantEffects?.length || !matchesAscendancy(parent.ascendancyId) ||
        getSelectedPassiveVariantEffect(parent, masteryEffects[parent.id])) continue;
    for (const effect of parent.variantEffects) {
      effects.set(effect.id, { parentId: parent.id, effectId: effect.id });
    }
  }
  const candidates = new Map<number, number | null>();
  for (const id of allocatedSet) {
    const constraint = tree.nodes[id]?.unlockConstraint;
    if (constraint?.nodes.length !== 1 || !matchesAscendancy(constraint.ascendancy)) continue;
    const effect = effects.get(constraint.nodes[0]!);
    if (!effect) continue;
    const previous = candidates.get(effect.parentId);
    candidates.set(effect.parentId, previous === undefined || previous === effect.effectId ? effect.effectId : null);
  }
  const inferred = { ...masteryEffects };
  for (const [parentId, effectId] of candidates) {
    if (effectId !== null) inferred[parentId] = String(effectId);
  }
  return inferred;
}

const nonNodeUnlockIdsCache = new WeakMap<PassiveTreeData, ReadonlySet<number>>();

function getNonNodeUnlockIds(tree: PassiveTreeData): ReadonlySet<number> {
  if (tree.isOfficialFull) {
    const cached = nonNodeUnlockIdsCache.get(tree);
    if (cached) return cached;
  }
  const ids = new Set<number>();
  for (const node of Object.values(tree.nodes)) {
    for (const effect of node.variantEffects ?? []) ids.add(effect.id);
    for (const required of node.unlockConstraint?.nodes ?? []) {
      if (!tree.nodes[required]) ids.add(required);
    }
  }
  if (tree.isOfficialFull) nonNodeUnlockIdsCache.set(tree, ids);
  return ids;
}

/** Add valid selected effect IDs for prerequisite checks only; never persist this set as allocations. */
export function resolvePassiveUnlockSet(
  tree: PassiveTreeData,
  allocatedSet: ReadonlySet<number>,
  masteryEffects: Record<number, string> = {},
  activeAscendancyId?: string,
): ReadonlySet<number> {
  allocatedSet = new Set(canonicalNodeIds(tree, allocatedSet));
  const nonNodeIds = getNonNodeUnlockIds(tree);
  // A missing prerequisite cannot be allocated. Preserve unrelated synthetic
  // cluster IDs and add effects only through a validated parent selection below.
  const unlocked = new Set<number>();
  for (const id of allocatedSet) {
    if (!nonNodeIds.has(id)) unlocked.add(id);
  }
  for (const [parentId, value] of Object.entries(masteryEffects)) {
    const parent = tree.nodes[Number(parentId)];
    if (!parent || !allocatedSet.has(parent.id)) continue;
    if (activeAscendancyId !== undefined && parent.ascendancyId &&
        normalizeAscendancyTreeKey(parent.ascendancyId) !== normalizeAscendancyTreeKey(activeAscendancyId)) continue;
    const selected = getSelectedPassiveVariantEffect(parent, value);
    if (selected) unlocked.add(selected.id);
  }
  return unlocked;
}

/** Whether a passive is unlocked by the active shared prerequisites and ascendancy. */
export function areNodeUnlockConstraintsMet(
  node: Pick<PassiveNode, 'unlockConstraint' | 'variantRequirement'> | undefined | null,
  allocatedSet: ReadonlySet<number>,
  activeAscendancyId?: string,
): boolean {
  const variant = node?.variantRequirement;
  if (variant && (!allocatedSet.has(variant.nodeId) || !allocatedSet.has(variant.effectId))) return false;
  const constraint = node?.unlockConstraint;
  if (!constraint) return true;
  if (
    activeAscendancyId !== undefined && constraint.ascendancy &&
    normalizeAscendancyTreeKey(activeAscendancyId) !== normalizeAscendancyTreeKey(constraint.ascendancy)
  ) return false;
  return constraint.nodes.every(id => allocatedSet.has(id));
}

/**
 * Mirrors upstream PoB2 `PassiveSpec.lua` (`isUnallocGlobalNode` / `allocMode = 0`):
 * Keystones, Jewel Sockets (including `Crystalline Phylactery`), Start nodes and ordinary
 * Ascendancy nodes are shared. Weapon Masteries explicitly opt into weapon-set allocation.
 */
export function isWeaponSetDisallowedNode(
  node: Pick<PassiveNode, 'kind' | 'ascendancyId' | 'isOnlyWeaponSet'> | undefined | null,
): boolean {
  return Boolean(
    node &&
    ((node.ascendancyId && !node.isOnlyWeaponSet) || node.kind === 'start' || node.kind === 'keystone' || node.kind === 'jewel'),
  );
}

const UNALLOCATABLE_WARBAND_PREVIEW_RE = /^Warband: (Introduction|Training|Fighting|Mastery)$/;
const UNALLOCATABLE_WARBAND_STAT = 'Select a Warband to reveal new Passive Skills';

/**
 * Blank preview placeholder nodes (e.g. PoE 2 `Lessons in War` unrevealed Warband slots
 * `2714 / 36093 / 56149 / 65349`) represent unrevealed positions before a variant is chosen
 * and must never be directly allocated (upstream `PassiveSpec.lua:1004`).
 */
export function isUnallocatablePlaceholderNode(
  node: Pick<PassiveNode, 'name' | 'stats'> | undefined | null,
): boolean {
  if (!node) return false;
  return (
    UNALLOCATABLE_WARBAND_PREVIEW_RE.test(node.name.en) ||
    node.stats.includes(UNALLOCATABLE_WARBAND_STAT)
  );
}

export interface FindShortestPathOptions {
  /**
   * When true (PoE 2 Weapon Set I/II/III pathing), unallocated Keystones, Jewel Sockets,
   * ordinary Ascendancy nodes, and Start nodes cannot be targeted or traversed.
   * Already allocated shared nodes remain valid roots. Only this mode allows Weapon Masteries.
   */
  forbidUnallocatedGlobalNodes?: boolean;
}

/**
 * Finds the shortest path from any currently allocated node to `targetNodeId` using BFS.
 * Returns the ordered array of newly-allocated node IDs (excluding already-allocated start).
 */
export function findShortestPathToNode(
  tree: PassiveTreeData,
  allocatedSet: Set<number>,
  targetNodeId: number,
  opts?: FindShortestPathOptions,
): number[] {
  return createShortestPathFinder(tree, allocatedSet, opts)(targetNodeId);
}

/**
 * One ordered multi-source BFS per root/unlock snapshot and allocation mode.
 * Pause between vertices so subsequent targets see exactly the same first parent
 * as a fresh traversal, even when several shortest routes tie.
 */
export function createShortestPathFinder(
  tree: PassiveTreeData,
  roots: ReadonlySet<number>,
  opts?: FindShortestPathOptions,
): (targetNodeId: number) => number[] {
  const allocated = new Set(canonicalNodeIds(tree, roots));
  const blocked = opts?.forbidUnallocatedGlobalNodes
    ? isWeaponSetDisallowedNode
    : (node: PassiveNode) => node.isOnlyWeaponSet;
  const queue: number[] = [];
  const parent = new Map<number, number | null>();
  let head = 0;
  for (const id of allocated) {
    const node = tree.nodes[id];
    if (node && areNodeUnlockConstraintsMet(node, allocated)) {
      queue.push(id);
      parent.set(id, null);
    }
  }

  return rawId => {
    const target = resolveCanonicalPassiveNodeId(tree, rawId);
    const node = tree.nodes[target];
    if (allocated.has(target) || !node || isUnallocatablePlaceholderNode(node) ||
        blocked(node) || !areNodeUnlockConstraintsMet(node, allocated)) return [];

    while (!parent.has(target) && head < queue.length) {
      const current = queue[head++]!;
      for (const neighbor of tree.nodes[current]!.adjacent) {
        if (parent.has(neighbor)) continue;
        const next = tree.nodes[neighbor];
        if (!next || !areNodeUnlockConstraintsMet(next, allocated)) continue;
        if (!allocated.has(neighbor) &&
            (next.kind === 'start' || isUnallocatablePlaceholderNode(next) || blocked(next))) continue;
        parent.set(neighbor, current);
        queue.push(neighbor);
      }
    }
    if (!parent.has(target)) return [];
    const path: number[] = [];
    for (let id: number | null = target; id !== null && !allocated.has(id); id = parent.get(id) ?? null) {
      path.push(id);
    }
    return path.reverse();
  };
}

/**
 * Maps display ascendancy names to the canonical internal `ascendancyId` key used in GGG's
 * official tree JSON (e.g. PoE 1 3.30 Ranger's "Warden" still uses internal key "Raider",
 * and PoE 2 0.5 Witch's "Abyssal Lich" shares "Lich" passive nodes).
 */
export function normalizeAscendancyTreeKey(ascendancyId?: string): string {
  const target = ascendancyId?.toLowerCase().trim() ?? '';
  if (!target || target === 'none') return '';
  if (target === 'warden') return 'raider';
  if (target === 'abyssal lich') return 'lich';
  return target;
}

/**
 * Finds the start node ID of an Ascendancy or Bloodline sub-tree (e.g. 'Elementalist', 'bloodline_aul', 'Stormweaver').
 */
export function getAscendancyStartNodeId(
  tree: PassiveTreeData,
  ascendancyId?: string,
): number | undefined {
  if (!ascendancyId) return undefined;
  const rawTarget = ascendancyId.toLowerCase().trim();
  const bloodlineDef = getBloodlineById(rawTarget);
  if (bloodlineDef && tree.nodes[bloodlineDef.startNodeId]) {
    return bloodlineDef.startNodeId;
  }
  const treeKey = normalizeAscendancyTreeKey(ascendancyId);
  if (!treeKey) return undefined;

  let nonNotableFallback: number | undefined;
  let fallbackCandidate: number | undefined;
  let nameOnlyCandidate: number | undefined;
  for (const node of Object.values(tree.nodes)) {
    if (!node.ascendancyId) continue;
    const enLower = node.name.en.toLowerCase();
    if (node.ascendancyId.toLowerCase() === treeKey) {
      if (enLower === rawTarget || enLower === treeKey || (bloodlineDef && enLower === bloodlineDef.pobName.toLowerCase())) {
        return node.id;
      }
      if (node.stats.length === 0 && node.adjacent.length >= 2) {
        if (nonNotableFallback === undefined && node.kind !== 'notable') {
          nonNotableFallback = node.id;
        }
        if (fallbackCandidate === undefined) {
          fallbackCandidate = node.id;
        }
      }
    } else if (nameOnlyCandidate === undefined && (enLower === rawTarget || enLower === treeKey)) {
      nameOnlyCandidate = node.id;
    }
  }
  return nonNotableFallback ?? fallbackCandidate ?? nameOnlyCandidate;
}

/**
 * Collects all legitimate connectivity roots for a passive tree allocation:
 * - Explicit roots passed by the caller (e.g. primary class start & ascendancy start)
 * - Any foreign class start node (`kind === 'start'`) that is allocated or has at least one allocated neighbor
 *   (supports PoE 1 Scion Path-of-the-* and PoE 2 Gemling/Tactician/Pathfinder foreign-start trees).
 */
export function collectEffectiveTreeRoots(
  tree: PassiveTreeData,
  allocatedSet: ReadonlySet<number>,
  explicitRootNodeIds: number | number[],
): number[] {
  allocatedSet = new Set(canonicalNodeIds(tree, allocatedSet));
  const seen = new Set<number>();
  const roots: number[] = [];
  const pushRoot = (rawId: number) => {
    const id = resolveCanonicalPassiveNodeId(tree, rawId);
    if (!seen.has(id) && Boolean(tree.nodes[id])) {
      seen.add(id);
      roots.push(id);
    }
  };

  for (const id of Array.isArray(explicitRootNodeIds) ? explicitRootNodeIds : [explicitRootNodeIds]) {
    pushRoot(id);
  }

  for (const node of Object.values(tree.nodes)) {
    if (node.kind !== 'start') continue;
    if (allocatedSet.has(node.id) || node.adjacent.some((adj) => allocatedSet.has(adj))) {
      pushRoot(node.id);
    }
  }

  return roots;
}

function computeReachableNodes(
  tree: PassiveTreeData,
  activeSet: ReadonlySet<number>,
  roots: readonly number[],
): Set<number> {
  const reachable = new Set<number>();
  const queue: number[] = [];
  for (const r of roots) {
    if (!tree.nodes[r] || !areNodeUnlockConstraintsMet(tree.nodes[r], activeSet)) continue;
    reachable.add(r);
    queue.push(r);
  }

  // The Unseen Path also permits isolated hidden allocations; they anchor their own branches
  // only while the shared prerequisite is active. Losing it must prune those branches too.
  for (const id of activeSet) {
    const node = tree.nodes[id];
    if (normalizeAscendancyTreeKey(node?.unlockConstraint?.ascendancy) === 'oracle' &&
        areNodeUnlockConstraintsMet(node, activeSet) && !reachable.has(id)) {
      reachable.add(id);
      queue.push(id);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    const node = tree.nodes[cur];
    if (!node || !areNodeUnlockConstraintsMet(node, activeSet)) continue;
    for (const next of node.adjacent) {
      if (activeSet.has(next) && !reachable.has(next) && areNodeUnlockConstraintsMet(tree.nodes[next], activeSet)) {
        reachable.add(next);
        queue.push(next);
      }
    }
  }

  return reachable;
}

function computeSurvivingAfterRemoval(
  tree: PassiveTreeData,
  beforeSet: ReadonlySet<number>,
  roots: readonly number[],
  removedIds: ReadonlySet<number>,
): Set<number> {
  const reachableBefore = computeReachableNodes(tree, beforeSet, roots);
  const currentSet = new Set<number>(beforeSet);
  for (const id of removedIds) currentSet.delete(id);

  // Iterate to a fixed point so indirectly disconnected prerequisites (e.g. refunding 60239
  // disconnects 49356, which locks 42078 even if 42078 still touches 59657) are pruned from
  // `currentSet` and cascade-prune every dependent constrained node and its hanging branch.
  for (;;) {
    const reachableAfter = computeReachableNodes(tree, currentSet, roots);
    let changed = false;
    for (const id of [...currentSet]) {
      if (reachableBefore.has(id) && !reachableAfter.has(id)) {
        currentSet.delete(id);
        changed = true;
        continue;
      }
      const node = tree.nodes[id];
      if (
        node?.unlockConstraint &&
        areNodeUnlockConstraintsMet(node, beforeSet) &&
        !areNodeUnlockConstraintsMet(node, currentSet)
      ) {
        currentSet.delete(id);
        changed = true;
      }
    }
    if (!changed) break;
  }

  return currentSet;
}

/**
 * Given a set of allocated nodes and one or more root start nodes (e.g. [classStart, ascStart]),
 * removes `targetNodeId` and incrementally prunes ONLY nodes that were connected to a valid root
 * BEFORE removal and lose root connectivity AFTER removal (including fixed-point unlockConstraint
 * cascades when an indirect prerequisite is removed).
 *
 * Pre-existing isolated components (anointed notables, From Nothing / Thread of Hope /
 * Controlled Metamorphosis / Intuitive Leap / Oracle Unseen Path nodes) and unrelated trees
 * (e.g. foreign-class-start main tree when toggling an ascendancy node) are 100% preserved.
 */
export function removeNodeAndPruneDisconnected(
  tree: PassiveTreeData,
  allocatedIds: number[],
  rootNodeIds: number | number[],
  targetNodeId: number,
  bridgeNodeIds?: Iterable<number>,
): number[] {
  allocatedIds = canonicalNodeIds(tree, allocatedIds);
  targetNodeId = resolveCanonicalPassiveNodeId(tree, targetNodeId);
  const fullBefore = new Set<number>(allocatedIds);
  if (bridgeNodeIds) {
    for (const id of canonicalNodeIds(tree, bridgeNodeIds)) fullBefore.add(id);
  }
  const explicitRoots = (Array.isArray(rootNodeIds) ? rootNodeIds : [rootNodeIds]).filter(
    (id) => Boolean(tree.nodes[id]),
  );
  const roots = collectEffectiveTreeRoots(tree, fullBefore, explicitRoots);

  if (roots.includes(targetNodeId) || tree.nodes[targetNodeId]?.kind === 'start') {
    return allocatedIds;
  }
  if (!fullBefore.has(targetNodeId)) {
    return allocatedIds;
  }

  const surviving = computeSurvivingAfterRemoval(tree, fullBefore, roots, new Set([targetNodeId]));
  return allocatedIds.filter((id) => surviving.has(id));
}

export interface WeaponSetTreeRemovalInput {
  allocatedNodeIds: number[];
  weaponSet1NodeIds: number[];
  weaponSet2NodeIds: number[];
  weaponSet3NodeIds?: number[];
}

export interface WeaponSetTreeRemovalResult {
  allocatedNodeIds: number[];
  weaponSet1NodeIds: number[];
  weaponSet2NodeIds: number[];
  weaponSet3NodeIds: number[];
}

/**
 * Removes `targetNodeId` in either `shared`, `set1`, `set2`, or `set3` mode using fixed-point
 * `reachableBefore` vs `reachableAfter` and unlock-constraint pruning over the full effective
 * connectivity graph (including foreign class starts and PoE 2 weapon-set bridge nodes).
 */
export function removePassiveNodeWithWeaponSets(
  tree: PassiveTreeData,
  state: WeaponSetTreeRemovalInput,
  rootNodeIds: number | number[],
  targetNodeId: number,
  mode: 'shared' | 'set1' | 'set2' | 'set3' = 'shared',
): WeaponSetTreeRemovalResult {
  state = {
    allocatedNodeIds: canonicalNodeIds(tree, state.allocatedNodeIds),
    weaponSet1NodeIds: canonicalNodeIds(tree, state.weaponSet1NodeIds),
    weaponSet2NodeIds: canonicalNodeIds(tree, state.weaponSet2NodeIds),
    weaponSet3NodeIds: canonicalNodeIds(tree, state.weaponSet3NodeIds ?? []),
  };
  targetNodeId = resolveCanonicalPassiveNodeId(tree, targetNodeId);
  const ws3Ids = state.weaponSet3NodeIds ?? [];
  const normalizedState: WeaponSetTreeRemovalResult = {
    allocatedNodeIds: state.allocatedNodeIds,
    weaponSet1NodeIds: state.weaponSet1NodeIds,
    weaponSet2NodeIds: state.weaponSet2NodeIds,
    weaponSet3NodeIds: ws3Ids,
  };

  if (mode === 'set1' || mode === 'set2' || mode === 'set3') {
    const targetList =
      mode === 'set1'
        ? state.weaponSet1NodeIds
        : mode === 'set2'
          ? state.weaponSet2NodeIds
          : ws3Ids;
    if (!targetList.includes(targetNodeId)) {
      return normalizedState;
    }
    const setBefore = new Set<number>([...state.allocatedNodeIds, ...targetList]);
    const roots = collectEffectiveTreeRoots(tree, setBefore, rootNodeIds);
    if (roots.includes(targetNodeId) || tree.nodes[targetNodeId]?.kind === 'start') {
      return normalizedState;
    }
    const surviving = computeSurvivingAfterRemoval(tree, setBefore, roots, new Set([targetNodeId]));
    const nextTargetList = targetList.filter((id) => surviving.has(id));
    if (mode === 'set1') return { ...normalizedState, weaponSet1NodeIds: nextTargetList };
    if (mode === 'set2') return { ...normalizedState, weaponSet2NodeIds: nextTargetList };
    return { ...normalizedState, weaponSet3NodeIds: nextTargetList };
  }

  const fullBefore = new Set<number>([
    ...state.allocatedNodeIds,
    ...state.weaponSet1NodeIds,
    ...state.weaponSet2NodeIds,
    ...ws3Ids,
  ]);
  const roots = collectEffectiveTreeRoots(tree, fullBefore, rootNodeIds);
  if (roots.includes(targetNodeId) || tree.nodes[targetNodeId]?.kind === 'start') {
    return normalizedState;
  }
  if (!fullBefore.has(targetNodeId)) {
    return normalizedState;
  }

  const survivingFull = computeSurvivingAfterRemoval(tree, fullBefore, roots, new Set([targetNodeId]));
  const sharedBefore = new Set<number>(state.allocatedNodeIds);
  const sharedRoots = collectEffectiveTreeRoots(tree, sharedBefore, rootNodeIds);
  const survivingShared = computeSurvivingAfterRemoval(
    tree,
    sharedBefore,
    sharedRoots,
    new Set([targetNodeId]),
  );
  const nextAllocated = state.allocatedNodeIds.filter(
    (id) => survivingFull.has(id) && survivingShared.has(id),
  );
  const nextAllocatedSet = new Set(nextAllocated);
  const removedShared = new Set<number>(
    state.allocatedNodeIds.filter((id) => !nextAllocatedSet.has(id)),
  );
  removedShared.add(targetNodeId);

  // Also prune weapon-set branches that lost their anchor or unlock prerequisites via the removed shared trunk
  const pruneWeaponSet = (wsIds: number[]): number[] => {
    if (wsIds.length === 0) return wsIds;
    const wsBefore = new Set<number>([...state.allocatedNodeIds, ...wsIds]);
    const wsRoots = collectEffectiveTreeRoots(tree, wsBefore, rootNodeIds);
    const survivingWs = computeSurvivingAfterRemoval(tree, wsBefore, wsRoots, removedShared);
    return wsIds.filter(
      (id) => !nextAllocatedSet.has(id) && survivingFull.has(id) && survivingWs.has(id),
    );
  };

  return {
    allocatedNodeIds: nextAllocated,
    weaponSet1NodeIds: pruneWeaponSet(state.weaponSet1NodeIds),
    weaponSet2NodeIds: pruneWeaponSet(state.weaponSet2NodeIds),
    weaponSet3NodeIds: pruneWeaponSet(ws3Ids),
  };
}

/**
 * Mirrors upstream PoB2 `PassiveSpec:AllocNode` mutual-exclusion for `isMultipleChoiceOption` nodes:
 * when allocating a child option connected to an allocated `isMultipleChoice` parent (e.g. Master at Arms
 * `Traditions of Combat` -> `Maraketh / Vaal / Karui Artefacts`, or historical `0_1`–`0_5` multi-choice
 * ascendancies), returns all other currently allocated sibling `isMultipleChoiceOption` IDs that must be
 * deallocated so only one choice under that parent remains active.
 */
export function findMutuallyExclusiveMultipleChoiceOptionIds(
  tree: PassiveTreeData,
  allocatedNodeIds: Iterable<number>,
  newlyAllocatedNodeIds: Iterable<number>,
): number[] {
  const allocSet = new Set<number>(canonicalNodeIds(tree, allocatedNodeIds));
  const newlyAdded = canonicalNodeIds(tree, newlyAllocatedNodeIds);
  const removed = new Set<number>();

  for (const addedId of newlyAdded) {
    const addedNode = tree.nodes[addedId];
    if (!addedNode?.isMultipleChoiceOption) continue;

    for (const rawParentId of addedNode.adjacent) {
      const parentId = resolveCanonicalPassiveNodeId(tree, rawParentId);
      if (parentId === addedId || !allocSet.has(parentId)) continue;
      const parentNode = tree.nodes[parentId];
      if (!parentNode?.isMultipleChoice) continue;

      for (const rawSiblingId of parentNode.adjacent) {
        const siblingId = resolveCanonicalPassiveNodeId(tree, rawSiblingId);
        if (siblingId === addedId || !allocSet.has(siblingId)) continue;
        if (tree.nodes[siblingId]?.isMultipleChoiceOption) {
          removed.add(siblingId);
        }
      }
    }
  }

  return [...removed];
}
