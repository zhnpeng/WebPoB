import {
  KeywordFlag,
  ModFlag,
  type Build,
  type CompiledGemMod,
  type EquipmentSlotId,
  type GameId,
  type GemDefinition,
  type GemInstance,
  type Item,
  type Mod,
  type ModType,
  type PassiveNode,
} from '@webpob/core';
import {
  getClusterNotable,
  getGemById,
  resolveGemFromPobRef,
  type ClusterNotableDef,
} from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { parseSocketedGemBonuses, resolveGemBonuses } from './gemBonus.js';
import { resolveItemEffectiveStats } from './localItem.js';
import { ModDB } from './modDb.js';
import { parseModLines } from './modParser.js';
import { canSupportActiveSkill, injectCompiledGemMods } from './skillActorRuntime.js';
import { poe1MonsterSpellDamage } from './poe1MinionRuntime.js';

// ============================================================================
// Shared Helpers
// ============================================================================

function stripPobTags(line: string): string {
  return normalizeStatLineToEn(line.replace(/\{[^}]*\}/g, '').trim()).trim();
}

function mkMod(
  name: string,
  type: ModType,
  value: number | boolean | string,
  source: string,
  flags = 0,
  keywordFlags = 0,
): Mod {
  return { name, type, value, flags, keywordFlags, source };
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function hasStatSource(
  db: ModDB,
  statName: string,
  type: ModType,
  sourceSubstr: string,
): boolean {
  const needle = sourceSubstr.toLowerCase();
  return db
    .calcStat(statName)
    .sources.some((s) => s.type === type && s.source.toLowerCase().includes(needle));
}

function collectCleanItemLines(item: Item): string[] {
  const out: string[] = [];
  for (const raw of [...item.implicits, ...item.explicits]) {
    for (const part of raw.split(/\r?\n/)) {
      const cleaned = stripPobTags(part);
      if (cleaned) out.push(cleaned);
    }
  }
  return out;
}

function scaleNumericMods(
  mods: readonly Mod[],
  multiplier: number,
  includeMore: boolean,
): Mod[] {
  if (Math.abs(multiplier - 1) < 1e-9) return [...mods];
  return mods.map((mod) => {
    if (
      typeof mod.value === 'number' &&
      (mod.type === 'BASE' || mod.type === 'INC' || (includeMore && mod.type === 'MORE'))
    ) {
      return { ...mod, value: Math.trunc(mod.value * multiplier + Math.sign(mod.value) * 1e-9) };
    }
    return mod;
  });
}

// ============================================================================
// 1. Exact PoE 1 Cluster Jewel Subgraph Allocator
// ============================================================================

/** PoB 1 signal bit (bit 16) identifying synthetic Cluster Jewel subgraph node IDs. */
export const CLUSTER_NODE_SIGNAL_BIT = 0x10000;

export type ClusterJewelSize = 'Small' | 'Medium' | 'Large';
export type ClusterJewelSizeIndex = 0 | 1 | 2;

export interface DecodedClusterNodeId {
  nodeId: number;
  /** Bits 0..3: Node index within the cluster (0..11; 12 is the blank mastery node). */
  nodeIndex: number;
  /** Bits 4..5: Cluster size index (0 = Small, 1 = Medium, 2 = Large). */
  sizeIndex: ClusterJewelSizeIndex;
  size: ClusterJewelSize;
  /** Bits 6..8: Parent outer Large socket index (0..5). */
  largeSocketIndex: number;
  /** Bits 9..10: Parent nested Medium socket index (0..2). */
  mediumSocketIndex: number;
  /** Bits 11..15: Unused / outer expansion group index (0 in current PoB 1). */
  outerGroupIndex: number;
  /** Subgraph base ID (`nodeId & ~0xF`), matching PoB 1 `PassiveSpec.subGraphs` keys. */
  subgraphBaseId: number;
}

export interface ExpansionSocketInfo {
  socketSize: ClusterJewelSizeIndex;
  largeSocketIndex: number;
  mediumSocketIndex: number;
  parentSocketId?: number;
}

/**
 * Official PoE 1 passive tree expansion jewel socket hierarchy (42 sockets across 6 outer Large
 * sockets, 18 nested Medium sockets, and 18 nested Small sockets — aligned with PoB1 `TreeData`).
 */
export const POE1_EXPANSION_SOCKETS: Readonly<Record<number, ExpansionSocketInfo>> = {
  // 6 Outer Large Jewel Sockets (size = 2)
  7960: { socketSize: 2, largeSocketIndex: 0, mediumSocketIndex: 0 },
  46882: { socketSize: 2, largeSocketIndex: 1, mediumSocketIndex: 0 },
  55190: { socketSize: 2, largeSocketIndex: 2, mediumSocketIndex: 0 },
  2491: { socketSize: 2, largeSocketIndex: 3, mediumSocketIndex: 0 },
  32763: { socketSize: 2, largeSocketIndex: 4, mediumSocketIndex: 0 },
  21984: { socketSize: 2, largeSocketIndex: 5, mediumSocketIndex: 0 },

  // 18 Nested Medium Jewel Sockets (size = 1)
  29712: { socketSize: 1, largeSocketIndex: 0, mediumSocketIndex: 0, parentSocketId: 7960 },
  48679: { socketSize: 1, largeSocketIndex: 0, mediumSocketIndex: 1, parentSocketId: 7960 },
  9408: { socketSize: 1, largeSocketIndex: 0, mediumSocketIndex: 2, parentSocketId: 7960 },

  22994: { socketSize: 1, largeSocketIndex: 1, mediumSocketIndex: 0, parentSocketId: 46882 },
  40400: { socketSize: 1, largeSocketIndex: 1, mediumSocketIndex: 1, parentSocketId: 46882 },
  46393: { socketSize: 1, largeSocketIndex: 1, mediumSocketIndex: 2, parentSocketId: 46882 },

  49080: { socketSize: 1, largeSocketIndex: 2, mediumSocketIndex: 0, parentSocketId: 55190 },
  17219: { socketSize: 1, largeSocketIndex: 2, mediumSocketIndex: 1, parentSocketId: 55190 },
  44169: { socketSize: 1, largeSocketIndex: 2, mediumSocketIndex: 2, parentSocketId: 55190 },

  10532: { socketSize: 1, largeSocketIndex: 3, mediumSocketIndex: 0, parentSocketId: 2491 },
  23756: { socketSize: 1, largeSocketIndex: 3, mediumSocketIndex: 1, parentSocketId: 2491 },
  46519: { socketSize: 1, largeSocketIndex: 3, mediumSocketIndex: 2, parentSocketId: 2491 },

  6910: { socketSize: 1, largeSocketIndex: 4, mediumSocketIndex: 0, parentSocketId: 32763 },
  49684: { socketSize: 1, largeSocketIndex: 4, mediumSocketIndex: 1, parentSocketId: 32763 },
  33753: { socketSize: 1, largeSocketIndex: 4, mediumSocketIndex: 2, parentSocketId: 32763 },

  64583: { socketSize: 1, largeSocketIndex: 5, mediumSocketIndex: 0, parentSocketId: 21984 },
  61288: { socketSize: 1, largeSocketIndex: 5, mediumSocketIndex: 1, parentSocketId: 21984 },
  13170: { socketSize: 1, largeSocketIndex: 5, mediumSocketIndex: 2, parentSocketId: 21984 },

  // 18 Nested Small Jewel Sockets (size = 0)
  12613: { socketSize: 0, largeSocketIndex: 0, mediumSocketIndex: 0, parentSocketId: 29712 },
  16218: { socketSize: 0, largeSocketIndex: 0, mediumSocketIndex: 1, parentSocketId: 48679 },
  2311: { socketSize: 0, largeSocketIndex: 0, mediumSocketIndex: 2, parentSocketId: 9408 },

  61305: { socketSize: 0, largeSocketIndex: 1, mediumSocketIndex: 0, parentSocketId: 22994 },
  12161: { socketSize: 0, largeSocketIndex: 1, mediumSocketIndex: 1, parentSocketId: 40400 },
  3109: { socketSize: 0, largeSocketIndex: 1, mediumSocketIndex: 2, parentSocketId: 46393 },

  24970: { socketSize: 0, largeSocketIndex: 2, mediumSocketIndex: 0, parentSocketId: 49080 },
  36931: { socketSize: 0, largeSocketIndex: 2, mediumSocketIndex: 1, parentSocketId: 17219 },
  14993: { socketSize: 0, largeSocketIndex: 2, mediumSocketIndex: 2, parentSocketId: 44169 },

  23984: { socketSize: 0, largeSocketIndex: 3, mediumSocketIndex: 0, parentSocketId: 10532 },
  51198: { socketSize: 0, largeSocketIndex: 3, mediumSocketIndex: 1, parentSocketId: 23756 },
  61666: { socketSize: 0, largeSocketIndex: 3, mediumSocketIndex: 2, parentSocketId: 46519 },

  18436: { socketSize: 0, largeSocketIndex: 4, mediumSocketIndex: 0, parentSocketId: 6910 },
  11150: { socketSize: 0, largeSocketIndex: 4, mediumSocketIndex: 1, parentSocketId: 49684 },
  22748: { socketSize: 0, largeSocketIndex: 4, mediumSocketIndex: 2, parentSocketId: 33753 },

  9797: { socketSize: 0, largeSocketIndex: 5, mediumSocketIndex: 0, parentSocketId: 64583 },
  41876: { socketSize: 0, largeSocketIndex: 5, mediumSocketIndex: 1, parentSocketId: 61288 },
  59585: { socketSize: 0, largeSocketIndex: 5, mediumSocketIndex: 2, parentSocketId: 13170 },
};

/**
 * Official PoE 1 cluster notable sort order (aligned with PoB1 `Data/ClusterJewels.lua`).
 * Determines which notable sits at the front vs back of a multi-notable Cluster Jewel.
 */
const POE1_CLUSTER_NOTABLE_ORDER_LIST: readonly string[] = [
  'Prodigious Defence', 'Advance Guard', 'Gladiatorial Combat', 'Strike Leader', 'Powerful Ward',
  'Enduring Ward', "Gladiator's Fortitude", 'Precise Retaliation', 'Veteran Defender', 'Iron Breaker',
  'Deep Cuts', 'Master the Fundamentals', 'Force Multiplier', 'Furious Assault', 'Vicious Skewering',
  'Grim Oath', 'Battle-Hardened', 'Replenishing Presence', 'Master of Command', 'Spiteful Presence',
  'Purposeful Harbinger', 'Destructive Aspect', 'Electric Presence', 'Volatile Presence', 'Righteous Path',
  'Skullbreaker', 'Pressure Points', 'Overwhelming Malice', 'Magnifier', 'Savage Response',
  'Eye of the Storm', 'Basics of Pain', 'Quick Getaway', 'Assert Dominance', 'Vast Power',
  'Powerful Assault', 'Intensity', 'Titanic Swings', 'Towering Threat', 'Ancestral Echo',
  'Ancestral Reach', 'Ancestral Might', 'Ancestral Preservation', 'Snaring Spirits', 'Sleepless Sentries',
  'Ancestral Guidance', 'Ancestral Inspiration', 'Vital Focus', 'Unrestrained Focus', 'Unwavering Focus',
  'Enduring Focus', 'Precise Focus', 'Stoic Focus', 'Hex Breaker', 'Arcane Adept',
  'Distilled Perfection', 'Spiked Concoction', 'Fasting', "Mender's Wellspring", 'Special Reserve',
  'Numbing Elixir', 'Mob Mentality', 'Cry Wolf', 'Haunting Shout', 'Lead By Example',
  'Provocateur', 'Warning Call', 'Rattling Bellow', 'Bloodscent', 'Run Through',
  'Wound Aggravation', 'Overlord', 'Expansive Might', 'Weight Advantage', 'Wind-up',
  'Fan of Blades', 'Disease Vector', 'Arcing Shot', 'Tempered Arrowheads', 'Broadside',
  'Explosive Force', 'Opportunistic Fusilade', "Storm's Hand", 'Battlefield Dominator', 'Martial Mastery',
  'Surefooted Striker', 'Graceful Execution', 'Brutal Infamy', 'Fearsome Warrior', 'Combat Rhythm',
  'Hit and Run', 'Insatiable Killer', 'Mage Bane', 'Martial Momentum', 'Deadly Repartee',
  'Quick and Deadly', 'Smite the Weak', 'Heavy Hitter', 'Martial Prowess', 'Calamitous',
  'Devastator', 'Fuel the Fight', 'Drive the Destruction', 'Feed the Fury', 'Seal Mender',
  'Conjured Wall', 'Arcane Heroism', 'Practiced Caster', 'Burden Projection', 'Thaumophage',
  'Essence Rush', 'Sap Psyche', 'Sadist', 'Corrosive Elements', "Doryani's Lesson",
  'Disorienting Display', 'Prismatic Heart', 'Widespread Destruction', 'Master of Fire', 'Smoking Remains',
  'Cremator', 'Snowstorm', 'Storm Drinker', 'Paralysis', 'Supercharge',
  'Blanketed Snow', 'Cold to the Core', 'Cold-Blooded Killer', 'Touch of Cruelty', 'Unwaveringly Evil',
  'Unspeakable Gifts', 'Dark Ideation', 'Unholy Grace', 'Wicked Pall', 'Renewal',
  'Raze and Pillage', 'Rotten Claws', 'Call to the Slaughter', 'Hulking Corpses', 'Vicious Bite',
  'Primordial Bond', 'Blowback', 'Fan the Flames', 'Cooked Alive', 'Burning Bright',
  'Wrapped in Flame', 'Vivid Hues', 'Rend', 'Disorienting Wounds', 'Compound Injury',
  'Septic Spells', 'Low Tolerance', 'Steady Torment', 'Eternal Suffering', 'Eldritch Inspiration',
  'Wasting Affliction', 'Haemorrhage', 'Flow of Life', 'Exposure Therapy', 'Brush with Death',
  'Vile Reinvigoration', 'Circling Oblivion', 'Brewed for Potency', 'Astonishing Affliction', 'Cold Conduction',
  'Inspired Oppression', 'Chilling Presence', 'Deep Chill', 'Blast-Freeze', 'Thunderstruck',
  'Stormrider', 'Overshock', 'Evil Eye', 'Forbidden Words', "Doedre's Spite",
  'Victim Maker', 'Master of Fear', 'Wish for Death', 'Heraldry', 'Endbringer',
  'Cult-Leader', 'Empowered Envoy', 'Dark Messenger', 'Agent of Destruction', 'Lasting Impression',
  'Self-Fulfilling Prophecy', 'Invigorating Portents', 'Pure Agony', 'Disciples', 'Dread March',
  'Blessed Rebirth', 'Life from Death', 'Feasting Fiends', 'Bodyguards', 'Follow-Through',
  'Streamlined', 'Shrieking Bolts', 'Eye to Eye', 'Repeater', 'Aerodynamics',
  'Chip Away', 'Seeker Runes', 'Remarkable', 'Brand Loyalty', 'Holy Conquest',
  'Grand Design', 'Set and Forget', 'Expert Sabotage', 'Guerilla Tactics', 'Expendability',
  'Arcane Pyrotechnics', 'Surprise Sabotage', 'Careful Handling', 'Peak Vigour', 'Fettle',
  'Feast of Flesh', 'Sublime Sensation', 'Surging Vitality', 'Peace Amidst Chaos', 'Adrenaline',
  'Wall of Muscle', 'Mindfulness', 'Liquid Inspiration', 'Openness', 'Daring Ideas',
  'Clarity of Purpose', 'Scintillating Idea', 'Holistic Health', 'Genius', 'Improvisor',
  'Stubborn Student', 'Savour the Moment', 'Energy From Naught', 'Will Shaper', 'Spring Back',
  'Conservation of Energy', 'Heart of Iron', 'Prismatic Carapace', 'Militarism', 'Second Skin',
  'Dragon Hunter', 'Enduring Composure', 'Prismatic Dance', 'Natural Vigour', 'Untouchable',
  'Shifting Shadow', 'Readiness', 'Confident Combatant', 'Flexible Sentry', 'Vicious Guard',
  'Mystical Ward', 'Rote Reinforcement', 'Mage Hunter', 'Riot Queller', 'One with the Shield',
  'Aerialist', 'Elegant Form', 'Darting Movements', 'No Witnesses', "Molten One's Mark",
  'Fire Attunement', 'Pure Might', 'Blacksmith', 'Non-Flammable', 'Winter Prowler',
  'Hibernator', 'Pure Guile', 'Alchemist', 'Antifreeze', 'Wizardry',
  'Capacitor', 'Pure Aptitude', 'Sage', 'Insulated', 'Born of Chaos',
  'Antivenom', 'Rot-Resistant', 'Blessed', 'Student of Decay', 'Skeletal Atrophy',
  'Lord of Drought', 'Blizzard Caller', 'Tempt the Storm', 'Misery Everlasting', 'Exploit Weakness',
  "Hound's Mark", "Doedre's Gluttony", "Doedre's Apathy", 'Master of the Maelstrom', 'Self-Control',
  'Uncompromising', 'Sublime Form', 'Mortifying Aspect', 'Frantic Aspect', 'Introspection',
  'Blood Artist', 'Phlebotomist', 'Aggressive Defence', 'Holy Word', 'Fiery Aegis',
];

export const POE1_CLUSTER_NOTABLE_SORT_ORDER: ReadonlyMap<string, number> = (() => {
  const map = new Map<string, number>();
  POE1_CLUSTER_NOTABLE_ORDER_LIST.forEach((name, idx) => {
    const key = name.toLowerCase();
    if (!map.has(key)) map.set(key, idx);
  });
  return map;
})();

const CLUSTER_SIZE_LABELS: readonly ClusterJewelSize[] = ['Small', 'Medium', 'Large'];

const CLUSTER_TEMPLATES: Record<
  ClusterJewelSizeIndex,
  {
    size: ClusterJewelSize;
    smallIndices: readonly number[];
    notableIndices: readonly number[];
    socketIndices: readonly number[];
    totalIndices: number;
  }
> = {
  0: {
    size: 'Small',
    smallIndices: [0, 4, 2],
    notableIndices: [4],
    socketIndices: [4],
    totalIndices: 6,
  },
  1: {
    size: 'Medium',
    smallIndices: [0, 6, 8, 4, 10, 2],
    notableIndices: [6, 10, 2, 0],
    socketIndices: [6],
    totalIndices: 12,
  },
  2: {
    size: 'Large',
    smallIndices: [0, 4, 6, 8, 10, 2, 7, 5, 9, 3, 11, 1],
    notableIndices: [6, 4, 8, 10, 2],
    socketIndices: [4, 8, 6],
    totalIndices: 12,
  },
};

/**
 * Decodes a PoE 1 Cluster Jewel subgraph node ID (`>= 65536`) into its exact PoB1 bitfields:
 * - Bits 0..3:   node index within cluster (0..11; 12 = blank mastery)
 * - Bits 4..5:   cluster size (0 = Small, 1 = Medium, 2 = Large)
 * - Bits 6..8:   parent outer Large socket index (0..5)
 * - Bits 9..10:  parent nested Medium socket index (0..2)
 * - Bits 11..15: outer group / unused bits (0 in current PoB 1)
 * - Bit 16:      signal bit (0x10000 = 65536)
 */
export function decodeClusterNodeId(nodeId: number): DecodedClusterNodeId | null {
  if (!Number.isInteger(nodeId) || nodeId < CLUSTER_NODE_SIGNAL_BIT) {
    return null;
  }
  const sizeBits = (nodeId >> 4) & 0x3;
  if (sizeBits > 2) return null;
  const sizeIndex = sizeBits as ClusterJewelSizeIndex;
  return {
    nodeId,
    nodeIndex: nodeId & 0xf,
    sizeIndex,
    size: CLUSTER_SIZE_LABELS[sizeIndex]!,
    largeSocketIndex: (nodeId >> 6) & 0x7,
    mediumSocketIndex: (nodeId >> 9) & 0x3,
    outerGroupIndex: (nodeId >> 11) & 0x1f,
    subgraphBaseId: nodeId & ~0xf,
  };
}

/**
 * Encodes PoE 1 Cluster Jewel bitfields into an official PoB 1 cluster node ID (`>= 65536`).
 */
export function encodeClusterNodeId(parts: {
  nodeIndex: number;
  sizeIndex: ClusterJewelSizeIndex;
  largeSocketIndex: number;
  mediumSocketIndex?: number;
  outerGroupIndex?: number;
}): number {
  const outer = (parts.outerGroupIndex ?? 0) & 0x1f;
  const med = (parts.mediumSocketIndex ?? 0) & 0x3;
  const large = parts.largeSocketIndex & 0x7;
  const size = parts.sizeIndex & 0x3;
  const idx = parts.nodeIndex & 0xf;
  return (
    CLUSTER_NODE_SIGNAL_BIT |
    (outer << 11) |
    (med << 9) |
    (large << 6) |
    (size << 4) |
    idx
  );
}

/**
 * Scales a Cluster Jewel small passive grant line by `smallEffectPct` using PoB integer flooring:
 * `Math.floor(val * (1 + smallEffectPct / 100))` (preserving decimal precision when floats appear).
 */
export function scaleClusterGrantLine(line: string, smallEffectPct: number): string {
  if (smallEffectPct <= 0) return line;
  const mult = 1 + smallEffectPct / 100;
  return line.replace(/([+-]?)(\d+(?:\.\d+)?)/g, (_all, sign: string, numStr: string) => {
    const val = Number(numStr);
    const dotIdx = numStr.indexOf('.');
    if (dotIdx === -1) {
      const scaled = Math.floor(val * mult + 1e-9);
      return `${sign}${scaled}`;
    }
    const decimals = numStr.length - dotIdx - 1;
    const factor = Math.pow(10, decimals);
    const scaled = Math.floor(val * mult * factor + 1e-9) / factor;
    return `${sign}${scaled}`;
  });
}

export interface ClusterTemplateLayout {
  socketIndices: number[];
  notableIndices: number[];
  smallIndices: number[];
}

/**
 * Computes exact PoB 1 node index placement for sockets, notables, and small passives
 * within a Cluster Jewel subgraph (aligned with PoB1 `PassiveSpecClass:BuildSubgraph`
 * and `itemLib.getClusterJewelNotableIndices`).
 */
export function getClusterTemplateLayout(
  sizeIndex: ClusterJewelSizeIndex,
  totalAdded: number,
  socketCount: number,
  notableCount: number,
): ClusterTemplateLayout {
  const tmpl = CLUSTER_TEMPLATES[sizeIndex];
  const occupied = new Set<number>();

  // 1. Sub-socket indices
  const socketIndices: number[] = [];
  if (sizeIndex === 2 && socketCount === 1) {
    socketIndices.push(6);
    occupied.add(6);
  } else {
    for (let i = 0; i < Math.min(socketCount, tmpl.socketIndices.length); i++) {
      const idx = tmpl.socketIndices[i]!;
      socketIndices.push(idx);
      occupied.add(idx);
    }
  }

  // 2. Notable indices (sorted ascending, matching `itemLib.getClusterJewelNotableIndices`)
  const notableIndices: number[] = [];
  if (sizeIndex === 0 && totalAdded === 1 && notableCount === 1 && socketCount === 0) {
    // Keystone Small Cluster Jewel (e.g. One With Nothing / Hollow Palm) sits at index 0
    notableIndices.push(0);
    occupied.add(0);
  } else {
    for (const rawIdx of tmpl.notableIndices) {
      if (notableIndices.length >= notableCount) break;
      let nodeIndex = rawIdx;
      if (sizeIndex === 1) {
        if (socketCount === 0 && notableCount === 2) {
          if (nodeIndex === 6) nodeIndex = 4;
          else if (nodeIndex === 10) nodeIndex = 8;
        } else if (totalAdded === 4) {
          if (nodeIndex === 10) nodeIndex = 9;
          else if (nodeIndex === 2) nodeIndex = 3;
        }
      }
      if (!occupied.has(nodeIndex)) {
        notableIndices.push(nodeIndex);
        occupied.add(nodeIndex);
      }
    }
    notableIndices.sort((a, b) => a - b);
  }

  // 3. Small passive fill indices
  const smallCount = Math.max(0, totalAdded - socketCount - notableCount);
  const smallIndices: number[] = [];
  for (const rawIdx of tmpl.smallIndices) {
    if (smallIndices.length >= smallCount) break;
    let nodeIndex = rawIdx;
    if (sizeIndex === 1) {
      if (totalAdded === 5 && nodeIndex === 4) {
        nodeIndex = 3;
      } else if (totalAdded === 4) {
        if (nodeIndex === 8) nodeIndex = 9;
        else if (nodeIndex === 4) nodeIndex = 3;
      }
    }
    if (!occupied.has(nodeIndex)) {
      smallIndices.push(nodeIndex);
      occupied.add(nodeIndex);
    }
  }

  return { socketIndices, notableIndices, smallIndices };
}

function detectClusterJewelSizeIndex(jewel: Item, totalAdded: number, socketCount: number): ClusterJewelSizeIndex {
  const lowerBase = jewel.baseName.toLowerCase();
  const lowerName = jewel.name.toLowerCase();
  if (lowerBase.includes('large cluster') || lowerName === 'voices') return 2;
  if (lowerBase.includes('medium cluster') || lowerName === 'megalomaniac') return 1;
  if (lowerBase.includes('small cluster')) return 0;
  if (socketCount >= 2 || totalAdded >= 8) return 2;
  if (totalAdded >= 4) return 1;
  return 0;
}

export function isClusterJewelItem(jewel: Item): boolean {
  const lowerBase = jewel.baseName.toLowerCase();
  const lowerName = jewel.name.toLowerCase();
  if (lowerBase.includes('cluster jewel') || lowerName === 'voices') return true;
  const lines = collectCleanItemLines(jewel);
  return lines.some(
    (l) =>
      /^Adds \d+ Passive Skills$/i.test(l) ||
      /^Adds \d+ Jewel Socket(?: Passive Skills)?s?$/i.test(l) ||
      /^Added Small Passive Skills (?:also )?grant:/i.test(l),
  );
}

interface ParsedClusterJewelMeta {
  sizeIndex: ClusterJewelSizeIndex;
  size: ClusterJewelSize;
  totalAdded: number;
  socketCount: number;
  smallEffectPct: number;
  notableNames: string[];
  smallGrants: string[];
}

function parseClusterJewelMeta(jewel: Item): ParsedClusterJewelMeta {
  const allLines = collectCleanItemLines(jewel);
  let totalAdded = 0;
  let socketCount = 0;
  let nothingCount = 0;
  let smallEffectPct = 0;
  const notableNames: string[] = [];
  const smallGrants: string[] = [];

  for (const line of allLines) {
    let m = line.match(/^Adds (\d+) Passive Skills$/i);
    if (m) {
      totalAdded = Number(m[1]);
      continue;
    }
    m = line.match(/^(\d+) Added Passive Skills? (?:is|are) (?:a )?Jewel Sockets?$/i);
    if (m) {
      socketCount = Number(m[1]);
      continue;
    }
    m = line.match(/^Adds (\d+) Jewel Socket(?: Passive Skills)?s?$/i);
    if (m) {
      socketCount = Number(m[1]);
      continue;
    }
    m = line.match(/^Adds (\d+) Small Passive Skills? which grant Nothing$/i);
    if (m) {
      nothingCount = Number(m[1]);
      continue;
    }
    m = line.match(/^(?:1 Added Passive Skill is|Adds) ([A-Za-z].+)$/i);
    if (m) {
      notableNames.push(m[1]!.trim());
      continue;
    }
    m = line.match(/^Added Small Passive Skills (?:also )?grant:\s*(.+)$/i);
    if (m) {
      const grant = m[1]!.trim();
      if (grant && !/^nothing$/i.test(grant)) {
        smallGrants.push(grant);
      }
      continue;
    }
    m = line.match(/^Added Small Passive Skills have (\d+)% increased effect$/i);
    if (m) {
      smallEffectPct += Number(m[1]);
      continue;
    }
  }

  // Fallback to PoB XML `Cluster Jewel Node Count: N` in rawText if implicit was absent
  if (totalAdded === 0 && jewel.rawText) {
    const mCount = jewel.rawText.match(/^\s*Cluster Jewel Node Count\s*:\s*(\d+)/im);
    if (mCount) {
      totalAdded = Number(mCount[1]);
    }
  }
  if (totalAdded === 0 && socketCount > 0) {
    totalAdded = socketCount + nothingCount;
  }
  // Unique keystone small cluster jewels (1 added passive skill with no `Adds N Passive Skills` line)
  if (totalAdded === 0 && notableNames.length > 0 && socketCount === 0) {
    totalAdded = notableNames.length;
  }

  const sizeIndex = detectClusterJewelSizeIndex(jewel, totalAdded, socketCount);
  return {
    sizeIndex,
    size: CLUSTER_SIZE_LABELS[sizeIndex]!,
    totalAdded,
    socketCount,
    smallEffectPct,
    notableNames,
    smallGrants,
  };
}

function orderNotablesForPlacement(notableNames: readonly string[]): string[] {
  if (notableNames.length <= 1) return [...notableNames];
  const allKnown = notableNames.every((n) =>
    POE1_CLUSTER_NOTABLE_SORT_ORDER.has(n.trim().toLowerCase()),
  );
  if (!allKnown) {
    // Keep deterministic declaration order for synthetic / unrecognized notable names
    return [...notableNames];
  }
  return [...notableNames].sort(
    (a, b) =>
      (POE1_CLUSTER_NOTABLE_SORT_ORDER.get(a.trim().toLowerCase()) ?? 0) -
      (POE1_CLUSTER_NOTABLE_SORT_ORDER.get(b.trim().toLowerCase()) ?? 0),
  );
}

export interface SocketedClusterJewel {
  nodeId: number;
  jewel: Item;
}

export type ClusterNotableLookupFn = (name: string) => ClusterNotableDef | undefined;

/** Cluster descriptions belong to the selected tree version, just like ordinary passives. */
export function createTreeClusterNotableLookup(
  nodes: Readonly<Record<number, PassiveNode>>,
  fallback: ClusterNotableLookupFn = getClusterNotable,
  treeVersion?: string,
): ClusterNotableLookupFn {
  const byName = new Map(Object.values(nodes)
    .filter((node) => node.kind === 'notable' && node.stats.length > 0)
    .map((node) => [node.name.en.trim().toLowerCase(), node]));
  return (name) => {
    const node = byName.get(name.trim().toLowerCase());
    const def = fallback(name);
    // Compact historical trees can omit unconnected cluster-only nodes. Preserve
    // the upstream pre-3.30 description rather than substituting modern distance semantics.
    const version = treeVersion?.match(/^(\d+)[_.](\d+)/);
    if (!node && def && name.trim().toLowerCase() === 'follow-through' && version &&
      Number(version[1]) === 3 && Number(version[2]) < 28) {
      return { ...def, st: ['Projectiles deal 15% increased Damage with Hits and Ailments for each remaining Chain'] };
    }
    if (!node && def && name.trim().toLowerCase() === 'eye to eye' && version &&
      Number(version[1]) === 3 && Number(version[2]) < 30) {
      return { ...def, st: ['25% increased Projectile Damage',
        'Projectiles deal 35% increased Damage with Hits against nearby Enemies'] };
    }
    return node ? { ...def, en: node.name.en, st: node.stats } : def;
  };
}

export interface EvaluatedClusterJewelEntry {
  nodeId: number;
  jewelName: string;
  size: ClusterJewelSize;
  sizeIndex: ClusterJewelSizeIndex;
  largeSocketIndex: number | null;
  mediumSocketIndex: number | null;
  totalAdded: number;
  socketCount: number;
  smallEffectPct: number;
  allocatedClusterNodeIds: number[];
  allNotableNames: string[];
  grantedNotableNames: string[];
  maxSmallCount: number;
  grantedSmallCount: number;
  scaledSmallGrants: string[];
  usedSubgraphAllocation: boolean;
  mods: Mod[];
}

export interface ClusterJewelEvaluationResult {
  usedSubgraphAllocation: boolean;
  entries: EvaluatedClusterJewelEntry[];
  mods: Mod[];
}

function subgraphKey(
  largeSocketIndex: number,
  mediumSocketIndex: number,
  sizeIndex: ClusterJewelSizeIndex,
): string {
  return `${largeSocketIndex}:${mediumSocketIndex}:${sizeIndex}`;
}

// Large cluster socket positions -> PoB1 child expansionJewel.index (`getJewels = { 0, 2, 1 }` for `{ 4, 8, 6 }`)
const LARGE_SOCKET_NODE_INDEX_TO_MED_INDEX: Readonly<Record<number, number>> = {
  4: 0,
  8: 2,
  6: 1,
};

/**
 * Evaluates all socketed PoE 1 Cluster Jewels against the exact allocated cluster subgraph
 * node IDs (`>= 65536`), matching both outer tree expansion sockets (`< 65536`) and nested
 * cluster sockets (`>= 65536` or official Medium/Small expansion socket IDs).
 *
 * - Caps granted notables and small passives to the actual allocated subgraph nodes
 *   (excluding sub-socket nodes and mastery nodes from small passive grants).
 * - Scales small passive grants using `Math.floor(val * (1 + smallEffectPct / 100))`.
 * - Falls back gracefully to full-cluster grants when `allocatedNodeIds` contains no
 *   `>= 65536` cluster node IDs (preserving compatibility with synthetic unit tests).
 */
export function evaluateAllocatedClusterJewels(
  socketedJewels: ReadonlyArray<SocketedClusterJewel>,
  allocatedNodeIds: ReadonlyArray<number> | ReadonlySet<number>,
  getClusterNotableFn: ClusterNotableLookupFn = getClusterNotable,
): ClusterJewelEvaluationResult {
  // 1. Decode all allocated >= 65536 cluster node IDs (excluding blank mastery index 12)
  const nodesBySubgraph = new Map<string, DecodedClusterNodeId[]>();
  let totalAllocatedClusterNodes = 0;

  for (const rawId of allocatedNodeIds) {
    if (rawId < CLUSTER_NODE_SIGNAL_BIT) continue;
    const decoded = decodeClusterNodeId(rawId);
    if (!decoded) continue;
    if (decoded.nodeIndex === 12) continue; // blank mastery node
    totalAllocatedClusterNodes++;
    const key = subgraphKey(decoded.largeSocketIndex, decoded.mediumSocketIndex, decoded.sizeIndex);
    let bucket = nodesBySubgraph.get(key);
    if (!bucket) {
      bucket = [];
      nodesBySubgraph.set(key, bucket);
    }
    bucket.push(decoded);
  }

  const usedSubgraphAllocation = totalAllocatedClusterNodes > 0;
  const clusterJewels = socketedJewels.filter(({ jewel }) => isClusterJewelItem(jewel));

  // Track claimed subgraph keys so fallback matching for unknown synthetic socket IDs never double-claims
  const claimedSubgraphKeys = new Set<string>();
  const resolvedCoords = new Map<
    number,
    { largeSocketIndex: number; mediumSocketIndex: number; key: string } | null
  >();

  // Pass 1: Resolve all jewels with known official tree socket IDs or encoded >= 65536 socket IDs
  const parsedMetas = clusterJewels.map(({ nodeId, jewel }) => ({
    nodeId,
    jewel,
    meta: parseClusterJewelMeta(jewel),
  }));

  if (usedSubgraphAllocation) {
    for (let i = 0; i < parsedMetas.length; i++) {
      const { nodeId, meta } = parsedMetas[i]!;
      let resolved: { largeSocketIndex: number; mediumSocketIndex: number; key: string } | null =
        null;

      if (nodeId >= CLUSTER_NODE_SIGNAL_BIT) {
        const decodedSocket = decodeClusterNodeId(nodeId);
        if (decodedSocket) {
          const directKey = subgraphKey(
            decodedSocket.largeSocketIndex,
            decodedSocket.mediumSocketIndex,
            meta.sizeIndex,
          );
          if (nodesBySubgraph.has(directKey)) {
            resolved = {
              largeSocketIndex: decodedSocket.largeSocketIndex,
              mediumSocketIndex: decodedSocket.mediumSocketIndex,
              key: directKey,
            };
          } else if (
            decodedSocket.sizeIndex === 2 &&
            meta.sizeIndex < 2 &&
            decodedSocket.mediumSocketIndex === 0
          ) {
            const mappedMed = LARGE_SOCKET_NODE_INDEX_TO_MED_INDEX[decodedSocket.nodeIndex];
            if (mappedMed !== undefined) {
              const mappedKey = subgraphKey(
                decodedSocket.largeSocketIndex,
                mappedMed,
                meta.sizeIndex,
              );
              resolved = {
                largeSocketIndex: decodedSocket.largeSocketIndex,
                mediumSocketIndex: mappedMed,
                key: mappedKey,
              };
            }
          }
          if (!resolved) {
            resolved = {
              largeSocketIndex: decodedSocket.largeSocketIndex,
              mediumSocketIndex: decodedSocket.mediumSocketIndex,
              key: directKey,
            };
          }
        }
      } else {
        const officialSocket = POE1_EXPANSION_SOCKETS[nodeId];
        if (officialSocket) {
          const key = subgraphKey(
            officialSocket.largeSocketIndex,
            officialSocket.mediumSocketIndex,
            meta.sizeIndex,
          );
          resolved = {
            largeSocketIndex: officialSocket.largeSocketIndex,
            mediumSocketIndex: officialSocket.mediumSocketIndex,
            key,
          };
        }
      }

      if (resolved) {
        if (claimedSubgraphKeys.has(resolved.key)) {
          resolvedCoords.set(i, null);
        } else {
          resolvedCoords.set(i, resolved);
          claimedSubgraphKeys.add(resolved.key);
        }
      }
    }

    // Pass 2: For any jewel using a non-standard/synthetic socket ID (< 65536 and not in POE1_EXPANSION_SOCKETS),
    // deterministically pair with the next unclaimed subgraph of the same cluster size.
    const sortedSubgraphKeys = [...nodesBySubgraph.keys()].sort();
    for (let i = 0; i < parsedMetas.length; i++) {
      if (resolvedCoords.has(i)) continue;
      const { meta } = parsedMetas[i]!;
      const matchingKey = sortedSubgraphKeys.find((k) => {
        if (claimedSubgraphKeys.has(k)) return false;
        const parts = k.split(':');
        return Number(parts[2]) === meta.sizeIndex;
      });
      if (matchingKey) {
        const parts = matchingKey.split(':');
        resolvedCoords.set(i, {
          largeSocketIndex: Number(parts[0]),
          mediumSocketIndex: Number(parts[1]),
          key: matchingKey,
        });
        claimedSubgraphKeys.add(matchingKey);
      } else {
        resolvedCoords.set(i, null);
      }
    }
  }

  const entries: EvaluatedClusterJewelEntry[] = [];
  const allMods: Mod[] = [];

  for (let i = 0; i < parsedMetas.length; i++) {
    const { nodeId, jewel, meta } = parsedMetas[i]!;
    const maxSmallCount = Math.max(0, meta.totalAdded - meta.socketCount - meta.notableNames.length);
    const scaledSmallGrants =
      meta.smallEffectPct > 0
        ? meta.smallGrants.map((g) => scaleClusterGrantLine(g, meta.smallEffectPct))
        : [...meta.smallGrants];

    const coords = resolvedCoords.get(i) ?? null;
    const matchedNodes =
      usedSubgraphAllocation && coords ? (nodesBySubgraph.get(coords.key) ?? []) : [];

    let grantedNotableNames: string[];
    let grantedSmallCount: number;

    if (!usedSubgraphAllocation) {
      // Legacy fallback: no >= 65536 cluster IDs present in build -> grant full jewel
      grantedNotableNames = [...meta.notableNames];
      grantedSmallCount = maxSmallCount;
    } else {
      const orderedNotables = orderNotablesForPlacement(meta.notableNames);
      const layout = getClusterTemplateLayout(
        meta.sizeIndex,
        meta.totalAdded,
        meta.socketCount,
        orderedNotables.length,
      );

      const socketIndexSet = new Set<number>(layout.socketIndices);
      const notableIndexToName = new Map<number, string>();
      for (let ni = 0; ni < Math.min(layout.notableIndices.length, orderedNotables.length); ni++) {
        notableIndexToName.set(layout.notableIndices[ni]!, orderedNotables[ni]!);
      }
      const smallIndexSet = new Set<number>(layout.smallIndices);

      // Deduplicate node indices and strip sub-socket indices / blank mastery 12
      const uniqueNonSocketIndices = new Set<number>();
      for (const n of matchedNodes) {
        if (n.nodeIndex >= 12) continue;
        if (socketIndexSet.has(n.nodeIndex)) continue;
        uniqueNonSocketIndices.add(n.nodeIndex);
      }

      const effectiveAllocatedCount = uniqueNonSocketIndices.size;
      if (effectiveAllocatedCount === 0) {
        grantedNotableNames = [];
        grantedSmallCount = 0;
      } else {
        const allCanonicalMatch = [...uniqueNonSocketIndices].every(
          (idx) => notableIndexToName.has(idx) || smallIndexSet.has(idx),
        );

        if (allCanonicalMatch) {
          // Exact PoB subgraph match: grant only notables and small passives at allocated node indices
          grantedNotableNames = [];
          let smallAllocated = 0;
          for (const idx of [...uniqueNonSocketIndices].sort((a, b) => a - b)) {
            const notableName = notableIndexToName.get(idx);
            if (notableName) {
              grantedNotableNames.push(notableName);
            } else if (smallIndexSet.has(idx)) {
              smallAllocated++;
            }
          }
          grantedSmallCount = Math.min(maxSmallCount, smallAllocated);
        } else {
          // Count-capped fallback for synthetic tests passing non-template node indices (e.g. 0..N-1):
          // prioritize any notables whose canonical index IS allocated, never exceed allocated count.
          const pickedNotables: string[] = [];
          const pickedSet = new Set<string>();
          for (const idx of [...uniqueNonSocketIndices].sort((a, b) => a - b)) {
            const name = notableIndexToName.get(idx);
            if (name && !pickedSet.has(name)) {
              pickedNotables.push(name);
              pickedSet.add(name);
            }
          }
          // Count non-notable allocated indices first to determine remaining capacity
          const remainingForNotables = Math.max(
            0,
            Math.min(orderedNotables.length, effectiveAllocatedCount) - pickedNotables.length,
          );
          // Only fill additional notables if allocated count exceeds maxSmallCount + already-picked notables
          const overflowNotables = Math.max(
            0,
            Math.min(
              remainingForNotables,
              effectiveAllocatedCount - pickedNotables.length - maxSmallCount,
            ),
          );
          if (overflowNotables > 0) {
            const targetNotableCount = pickedNotables.length + overflowNotables;
            for (const name of orderedNotables) {
              if (pickedNotables.length >= targetNotableCount) break;
              if (!pickedSet.has(name)) {
                pickedNotables.push(name);
                pickedSet.add(name);
              }
            }
          }
          grantedNotableNames = pickedNotables;
          grantedSmallCount = Math.max(
            0,
            Math.min(maxSmallCount, effectiveAllocatedCount - grantedNotableNames.length),
          );
        }

        // Strict safety invariant: never grant more notables + smalls than allocated non-socket nodes
        const cap = Math.min(effectiveAllocatedCount, Math.max(0, meta.totalAdded - meta.socketCount));
        if (grantedNotableNames.length > cap) {
          grantedNotableNames = grantedNotableNames.slice(0, cap);
        }
        if (grantedNotableNames.length + grantedSmallCount > cap) {
          grantedSmallCount = Math.max(0, cap - grantedNotableNames.length);
        }
      }
    }

    const jewelMods: Mod[] = [];
    for (const notableName of grantedNotableNames) {
      const def = getClusterNotableFn(notableName);
      if (def) {
        const notableSrc = `Cluster Notable (${nodeId}): ${def.en}`;
        // Join multiline-wrapped cluster notable descriptions (e.g. Purposeful Harbinger, Follow-Through, Seeker Runes)
        const joinedLines: string[] = [];
        for (let li = 0; li < def.st.length; li++) {
          let cur = def.st[li]!.trim();
          while (
            li + 1 < def.st.length &&
            /\b(?:for|with|and|of|to|on|while|if|per|from|in|or|when|your)$/i.test(cur)
          ) {
            li += 1;
            cur = `${cur} ${def.st[li]!.trim()}`;
          }
          joinedLines.push(cur);
        }
        for (const jLine of joinedLines) {
          const mPh = jLine.match(
            /^Auras from your Skills have (\d+)% increased Effect on you for each Herald affecting you, up to a maximum of (\d+)%$/i,
          );
          if (mPh) {
            jewelMods.push(mkMod('PurposefulHarbingerPerHerald', 'BASE', Number(mPh[1]), notableSrc));
            continue;
          }
          const mHeraldry = jLine.match(
            /^Enemies within \d+ metres have (Fire|Cold|Lightning) Exposure while you are affected by Herald of (Ash|Ice|Thunder)$/i,
          );
          if (mHeraldry) {
            jewelMods.push(mkMod(`HeraldryExposure:${mHeraldry[1]}`, 'FLAG', true, notableSrc));
            continue;
          }
          const mMasterExp = jLine.match(
            /^Enemies within \d+ metres have (Fire|Cold|Lightning) Exposure$/i,
          );
          if (mMasterExp) {
            const el =
              mMasterExp[1]!.charAt(0).toUpperCase() + mMasterExp[1]!.slice(1).toLowerCase();
            jewelMods.push(mkMod(`MasterOfElementExposure:${el}`, 'FLAG', true, notableSrc));
            continue;
          }
          const mSkillRes = jLine.match(
            /^([A-Za-z' ]+?) has (\d+)% increased Mana Reservation Efficiency$/i,
          );
          if (mSkillRes) {
            jewelMods.push(
              mkMod(
                `SkillManaReservationEfficiency:${mSkillRes[1]!.trim().toLowerCase()}`,
                'INC',
                Number(mSkillRes[2]),
                notableSrc,
              ),
            );
            continue;
          }
          const mPreciseFocus = jLine.match(
            /^\+(\d+)% to Critical Strike Multiplier if you've been Channelling for at least \d+ seconds?$/i,
          );
          if (mPreciseFocus) {
            jewelMods.push({
              ...mkMod('CritMultiplier', 'BASE', Number(mPreciseFocus[1]), notableSrc),
              tags: [{ type: 'Condition', var: 'Channelling' }],
            });
            continue;
          }
          const mWeightAdv = jLine.match(
            /^(\d+)% chance to deal Double Damage while wielding a Mace, Sceptre or Staff$/i,
          );
          if (mWeightAdv) {
            jewelMods.push({
              ...mkMod('DoubleDamageChance', 'BASE', Number(mWeightAdv[1]), notableSrc),
              tags: [{ type: 'Condition', var: 'UsingMace|UsingStaff' }],
            });
            continue;
          }
          const mPressurePts = jLine.match(
            /^Your Critical Strikes have a (\d+)% chance to deal Double Damage$/i,
          );
          if (mPressurePts) {
            jewelMods.push(
              mkMod('DoubleDamageChanceOnCrit', 'BASE', Number(mPressurePts[1]), notableSrc),
            );
            continue;
          }
          const mCritAilDot = jLine.match(
            /^\+(\d+)% to Damage over Time Multiplier for (Ignite|Ailments) from Critical Strikes$/i,
          );
          if (mCritAilDot) {
            jewelMods.push(
              mkMod(
                'CritAilmentDotMultiplier',
                'BASE',
                Number(mCritAilDot[1]),
                notableSrc,
                0,
                mCritAilDot[2]!.toLowerCase() === 'ignite' ? KeywordFlag.Ignite : 0,
              ),
            );
            continue;
          }
          const mTrapMinePen = jLine.match(
            /^(Trap|Mine) Damage Penetrates (\d+)% Elemental Resistances$/i,
          );
          if (mTrapMinePen) {
            const kw =
              mTrapMinePen[1]!.toLowerCase() === 'trap' ? KeywordFlag.Trap : KeywordFlag.Mine;
            const penVal = Number(mTrapMinePen[2]);
            jewelMods.push(mkMod('FirePenetration', 'BASE', penVal, notableSrc, 0, kw));
            jewelMods.push(mkMod('ColdPenetration', 'BASE', penVal, notableSrc, 0, kw));
            jewelMods.push(mkMod('LightningPenetration', 'BASE', penVal, notableSrc, 0, kw));
            continue;
          }
          const mCompoundInj = jLine.match(
            /^(\d+)% increased Damage with Bleeding you inflict on Maimed Enemies$/i,
          );
          if (mCompoundInj) {
            jewelMods.push({
              ...mkMod(
                'Damage',
                'INC',
                Number(mCompoundInj[1]),
                notableSrc,
                ModFlag.Ailment,
                KeywordFlag.Bleed,
              ),
              tags: [{ type: 'Condition', var: 'EnemyMaimed' }],
            });
            continue;
          }
          const mViciousSkew = jLine.match(
            /^(\d+)% increased Effect of Impales inflicted by Hits that also inflict Bleeding$/i,
          );
          if (mViciousSkew) {
            jewelMods.push({
              ...mkMod('ImpaleEffect', 'INC', Number(mViciousSkew[1]), notableSrc),
              tags: [{ type: 'Condition', var: 'EnemyBleeding' }],
            });
            continue;
          }
          const mRottenClaws = jLine.match(
            /^Minions have a? ?(\d+)% chance to Impale on Hit with Attacks$/i,
          );
          if (mRottenClaws) {
            jewelMods.push(
              mkMod('MinionImpaleChance', 'BASE', Number(mRottenClaws[1]), notableSrc, ModFlag.Attack),
            );
            continue;
          }
          const mRenewal = jLine.match(
            /^Minions have (\d+)% chance to deal Double Damage while they are on Full Life$/i,
          );
          if (mRenewal) {
            jewelMods.push({
              ...mkMod('MinionDoubleDamageChance', 'BASE', Number(mRenewal[1]), notableSrc),
              tags: [{ type: 'Condition', var: 'MinionFullLife' }],
            });
            continue;
          }
          const mVastPower = jLine.match(
            /^(\d+)% increased Area of Effect per Power Charge, up to a maximum of (\d+)%$/i,
          );
          if (mVastPower) {
            jewelMods.push({
              ...mkMod('AreaOfEffect', 'INC', Number(mVastPower[1]), notableSrc),
              tags: [{ type: 'Multiplier', var: 'PowerCharge', limit: Number(mVastPower[2]) }],
            });
            continue;
          }
          // Precise Retaliation
          const mPreciseRetalCrit = jLine.match(
            /^(\d+)% increased Critical Strike Chance if you haven't Blocked Recently$/i,
          );
          if (mPreciseRetalCrit) {
            jewelMods.push({
              ...mkMod('CritChance', 'INC', Number(mPreciseRetalCrit[1]), notableSrc),
              tags: [{ type: 'Condition', var: 'BlockedRecently', neg: true }],
            });
            continue;
          }
          const mPreciseRetalMulti = jLine.match(
            /^\+(\d+)% to Critical Strike Multiplier if you have Blocked Recently$/i,
          );
          if (mPreciseRetalMulti) {
            jewelMods.push({
              ...mkMod('CritMultiplier', 'BASE', Number(mPreciseRetalMulti[1]), notableSrc),
              tags: [{ type: 'Condition', var: 'BlockedRecently' }],
            });
            continue;
          }
          // Disease Vector
          const mDiseaseVec = jLine.match(
            /^\+(\d+)% to Damage over Time Multiplier for Poison while wielding a Claw or Dagger$/i,
          );
          if (mDiseaseVec) {
            jewelMods.push({
              ...mkMod('PoisonDotMultiplier', 'BASE', Number(mDiseaseVec[1]), notableSrc),
              tags: [{ type: 'Condition', var: 'UsingClaw|UsingDagger' }],
            });
            continue;
          }
          // Wound Aggravation
          const mWoundAgg = jLine.match(
            /^\+(\d+)% to Physical Damage over Time Multiplier while wielding an Axe or Sword$/i,
          );
          if (mWoundAgg) {
            jewelMods.push({
              ...mkMod('PhysicalDotMultiplier', 'BASE', Number(mWoundAgg[1]), notableSrc),
              tags: [{ type: 'Condition', var: 'UsingAxe|UsingSword' }],
            });
            continue;
          }
          // Steady Torment
          const mSteadyBleed = jLine.match(
            /^\+(\d+)% to Damage over Time Multiplier for Bleeding you inflict on Poisoned Enemies$/i,
          );
          if (mSteadyBleed) {
            jewelMods.push({
              ...mkMod('BleedDotMultiplier', 'BASE', Number(mSteadyBleed[1]), notableSrc),
              tags: [{ type: 'Condition', var: 'EnemyPoisoned' }],
            });
            continue;
          }
          const mSteadyPoison = jLine.match(
            /^\+(\d+)% to Damage over Time Multiplier for Poison you inflict on Bleeding Enemies$/i,
          );
          if (mSteadyPoison) {
            jewelMods.push({
              ...mkMod('PoisonDotMultiplier', 'BASE', Number(mSteadyPoison[1]), notableSrc),
              tags: [{ type: 'Condition', var: 'EnemyBleeding' }],
            });
            continue;
          }
          // Lord of Drought
          const mLordDrought = jLine.match(
            /^(\d+)% increased Damage with Ignites inflicted on Cursed Enemies$/i,
          );
          if (mLordDrought) {
            jewelMods.push({
              ...mkMod(
                'Damage',
                'INC',
                Number(mLordDrought[1]),
                notableSrc,
                ModFlag.Ailment,
                KeywordFlag.Ignite,
              ),
              tags: [{ type: 'Condition', var: 'EnemyCursed' }],
            });
            continue;
          }
          // Storm's Hand
          const mStormsHand = jLine.match(
            /^(\d+)% of Wand Physical Damage converted to (Fire|Cold|Lightning|Chaos) Damage$/i,
          );
          if (mStormsHand) {
            const el =
              mStormsHand[2]!.charAt(0).toUpperCase() + mStormsHand[2]!.slice(1).toLowerCase();
            jewelMods.push(
              mkMod(`PhysicalDamageConvertTo${el}`, 'BASE', Number(mStormsHand[1]), notableSrc, ModFlag.Wand),
            );
            continue;
          }
          // Heart of Iron
          const mHeartOfIron = jLine.match(/^Gain (\d+)% of Maximum Life as Extra Armour$/i);
          if (mHeartOfIron) {
            jewelMods.push({
              ...mkMod('Armour', 'BASE', Number(mHeartOfIron[1]), notableSrc),
              tags: [{ type: 'PerStat', stat: 'Life', div: 100 }],
            });
            continue;
          }
          // Master of the Maelstrom
          const mMaelstrom = jLine.match(
            /^\+(\d+)% to all maximum Elemental Resistances if you have Killed a Cursed Enemy Recently$/i,
          );
          if (mMaelstrom) {
            const v = Number(mMaelstrom[1]);
            const tags = [{ type: 'Condition' as const, var: 'KilledRecently' }];
            jewelMods.push({ ...mkMod('FireResistMax', 'BASE', v, notableSrc), tags });
            jewelMods.push({ ...mkMod('ColdResistMax', 'BASE', v, notableSrc), tags });
            jewelMods.push({ ...mkMod('LightningResistMax', 'BASE', v, notableSrc), tags });
            continue;
          }
          // Introspection & self-only Aura Effect cluster notables:
          // "Auras from your Skills have 10% increased Effect on you"
          // or "10% increased effect of (Non-Curse) Auras from your Skills on you"
          const mAuraOnSelf =
            jLine.match(/^(?:Non-Curse )?Auras from your Skills have (\d+)% increased Effect on you$/i) ??
            jLine.match(/^(\d+)% increased effect of (?:Non-Curse )?Auras from your Skills on you$/i);
          if (mAuraOnSelf) {
            jewelMods.push(mkMod('AuraEffectOnSelf', 'INC', Number(mAuraOnSelf[1]), notableSrc));
            continue;
          }
          // Savage Response
          const mSavageResp = jLine.match(
            /^\+(\d+)% to Critical Strike Multiplier if you've taken a Savage Hit Recently$/i,
          );
          if (mSavageResp) {
            jewelMods.push({
              ...mkMod('CritMultiplier', 'BASE', Number(mSavageResp[1]), notableSrc),
              tags: [{ type: 'Condition', var: 'BeenSavageHitRecently' }],
            });
            continue;
          }
          jewelMods.push(...parseModLines([jLine], notableSrc));
        }
      } else if (notableName.trim().toLowerCase() === 'rapid infusion') {
        const notableSrc = `Cluster Notable (${nodeId}): Rapid Infusion`;
        jewelMods.push(mkMod('InfusionEffect', 'INC', 50, notableSrc));
      }
    }
    if (grantedSmallCount > 0 && scaledSmallGrants.length > 0) {
      for (let s = 0; s < grantedSmallCount; s++) {
        jewelMods.push(
          ...parseModLines(scaledSmallGrants, `Cluster Small (${nodeId}): ${jewel.name}`),
        );
      }
    }

    allMods.push(...jewelMods);
    entries.push({
      nodeId,
      jewelName: jewel.name,
      size: meta.size,
      sizeIndex: meta.sizeIndex,
      largeSocketIndex: coords ? coords.largeSocketIndex : null,
      mediumSocketIndex: coords ? coords.mediumSocketIndex : null,
      totalAdded: meta.totalAdded,
      socketCount: meta.socketCount,
      smallEffectPct: meta.smallEffectPct,
      allocatedClusterNodeIds: matchedNodes.map((n) => n.nodeId),
      allNotableNames: meta.notableNames,
      grantedNotableNames,
      maxSmallCount,
      grantedSmallCount,
      scaledSmallGrants,
      usedSubgraphAllocation,
      mods: jewelMods,
    });
  }

  return {
    usedSubgraphAllocation,
    entries,
    mods: allMods,
  };
}

/**
 * Builds PoB1-exact undirected Cluster Jewel subgraph adjacency for Split Personality BFS distance.
 *
 * Uses the complete `getClusterTemplateLayout` ring (including UNALLOCATED positions) so BFS through
 * `activeTreeNodes` never teleports across an unallocated branch via a wrap-around shortcut edge
 * (e.g. an 8-passive Large Cluster with only positions `0 -> 1 -> 2 -> 4 (medSock0)` allocated must
 * traverse 3 hops instead of shortcutting `0 <-> medSock0` in 1 hop).
 */
export function buildClusterSubgraphAdjacency(
  entries: readonly EvaluatedClusterJewelEntry[],
  activeTreeNodes: ReadonlySet<number>,
): Map<number, number[]> {
  const clusterAdjacency = new Map<number, number[]>();
  if (entries.length === 0) return clusterAdjacency;

  const linkUndirected = (a: number, b: number) => {
    let la = clusterAdjacency.get(a);
    if (!la) {
      la = [];
      clusterAdjacency.set(a, la);
    }
    if (!la.includes(b)) la.push(b);
    let lb = clusterAdjacency.get(b);
    if (!lb) {
      lb = [];
      clusterAdjacency.set(b, lb);
    }
    if (!lb.includes(a)) lb.push(a);
  };

  const medSocketByLargeAndMedIdx = new Map<string, number>();
  const smallSocketByParent = new Map<number, number>();
  const smallSocketByLargeAndMedIdx = new Map<string, number>();
  for (const [sockIdStr, info] of Object.entries(POE1_EXPANSION_SOCKETS)) {
    const sockId = Number(sockIdStr);
    if (info.socketSize === 1) {
      medSocketByLargeAndMedIdx.set(`${info.largeSocketIndex}:${info.mediumSocketIndex}`, sockId);
    } else if (info.socketSize === 0) {
      if (info.parentSocketId !== undefined) {
        smallSocketByParent.set(info.parentSocketId, sockId);
      }
      smallSocketByLargeAndMedIdx.set(`${info.largeSocketIndex}:${info.mediumSocketIndex}`, sockId);
    }
  }
  const largeSlotToMedIdx: Record<number, number> = { 4: 0, 8: 2, 6: 1 };

  for (const entry of entries) {
    const expInfo = POE1_EXPANSION_SOCKETS[entry.nodeId];
    const resolvedLargeIdx = entry.largeSocketIndex ?? expInfo?.largeSocketIndex ?? null;
    if (resolvedLargeIdx === null) continue;
    const medIdx = entry.mediumSocketIndex ?? expInfo?.mediumSocketIndex ?? 0;
    const layout = getClusterTemplateLayout(
      entry.sizeIndex,
      entry.totalAdded,
      entry.socketCount,
      entry.allNotableNames.length,
    );

    const ringPosToNodeId = new Map<number, number>();
    const allPosSet = new Set<number>([
      ...layout.socketIndices,
      ...layout.notableIndices,
      ...layout.smallIndices,
    ]);
    for (const cid of entry.allocatedClusterNodeIds) {
      const pos = cid & 0xf;
      if (pos <= 11) {
        allPosSet.add(pos);
        ringPosToNodeId.set(pos, cid);
      }
    }

    for (const pos of allPosSet) {
      if (ringPosToNodeId.has(pos)) continue;
      ringPosToNodeId.set(
        pos,
        encodeClusterNodeId({
          nodeIndex: pos,
          sizeIndex: entry.sizeIndex,
          largeSocketIndex: resolvedLargeIdx,
          mediumSocketIndex: medIdx,
        }),
      );
    }

    // Override sub-socket ring positions with their official passive tree expansion socket IDs
    if (entry.sizeIndex === 2) {
      for (const [slotPosStr, subMedIdx] of Object.entries(largeSlotToMedIdx)) {
        const slotPos = Number(slotPosStr);
        if (!allPosSet.has(slotPos)) continue;
        const medSockId = medSocketByLargeAndMedIdx.get(`${resolvedLargeIdx}:${subMedIdx}`);
        if (medSockId && (activeTreeNodes.has(medSockId) || layout.socketIndices.includes(slotPos))) {
          ringPosToNodeId.set(slotPos, medSockId);
        }
      }
    } else if (entry.sizeIndex === 1) {
      if (allPosSet.has(6)) {
        // When a Medium Cluster Jewel is socketed directly into an outer Large Socket (e.g. poe1-bug-8742),
        // `smallSocketByParent.get(entry.nodeId)` is undefined because `parentSocketId` points to the Medium
        // sub-socket; fall back to the Large Socket's `mediumSocketIndex = 1` Small sub-socket (e.g. 41876).
        const smSockId =
          smallSocketByParent.get(entry.nodeId) ??
          smallSocketByLargeAndMedIdx.get(`${resolvedLargeIdx}:1`);
        if (smSockId && (activeTreeNodes.has(smSockId) || layout.socketIndices.includes(6))) {
          ringPosToNodeId.set(6, smSockId);
        }
      }
    }

    const entranceId =
      ringPosToNodeId.get(0) ??
      encodeClusterNodeId({
        nodeIndex: 0,
        sizeIndex: entry.sizeIndex,
        largeSocketIndex: resolvedLargeIdx,
        mediumSocketIndex: medIdx,
      });
    linkUndirected(entry.nodeId, entranceId);

    const sortedPositions = [...ringPosToNodeId.keys()].sort((a, b) => a - b);
    if (sortedPositions.length >= 2) {
      for (let i = 0; i < sortedPositions.length; i++) {
        const curNode = ringPosToNodeId.get(sortedPositions[i]!)!;
        const nextNode = ringPosToNodeId.get(sortedPositions[(i + 1) % sortedPositions.length]!)!;
        if (curNode !== nextNode) {
          linkUndirected(curNode, nextNode);
        }
      }
    }
  }

  return clusterAdjacency;
}

// ============================================================================
// 2. Pool-Zeroing & Conversion Keystones / Uniques
// ============================================================================

export interface PoolZeroingAndKeystoneContext {
  game: GameId;
  db: ModDB;
  allocatedNodes?: readonly PassiveNode[];
  equippedItems?: ReadonlyArray<{ slot: string; item: Item }>;
  socketedJewels?: ReadonlyArray<{ nodeId: number; jewel: Item } | Item>;
  /** Optional pre-resolved total local Energy Shield on equipped Armour items (for The Apostate). */
  armourItemsEnergyShield?: number;
  /** Optional minion Chaos Resistance % (for Fleshcrafter Life->ES conversion). */
  minionChaosResist?: number;
  /** Optional base max Attack Block chance before modifiers (default 75). */
  baseMaxBlockChance?: number;
  /** Optional raw Attack Block chance before cap (for Versatile Combatant overcap conversion). */
  rawAttackBlockChance?: number;
}

export interface PoolZeroingAndKeystoneResult {
  manaZeroed: boolean;
  energyShieldZeroed: boolean;
  bloodMagic: boolean;
  pyromanticPact: boolean;
  theAgnostic: boolean;
  dissolutionOfTheFlesh: boolean;
  immortalAmbition: boolean;
  mahuxotlsMachination: boolean;
  fleshcrafter: boolean;
  fleshcrafterMinionLifeConvertToEsPct: number;
  chaosInoculation: boolean;
  blackbraid: boolean;
  ghostwrithe: boolean;
  theApostate: boolean;
  scarredFaith: boolean;
  solipsism: boolean;
  noIntEsBonus: boolean;
  supremeEgo: boolean;
  versatileCombatant: boolean;
  glancingBlows: boolean;
  blockMultiplier: number;
  spellBlockMultiplier: number;
  versatileCombatantSpellBlockBonus: number;
  apostateConvertedArmourEs: number;
  appliedRules: string[];
}

const ARMOUR_SLOTS_FOR_APOSTATE = new Set([
  'helmet',
  'body armour',
  'gloves',
  'boots',
  'weapon 2',
  'weapon 2 swap',
]);

/**
 * Applies pool-zeroing (`Mana = 0`, `EnergyShield = 0`), Life/ES conversions, and endgame
 * Keystone / Unique defence rules for both PoE 1 and PoE 2, deduplicating against modifiers
 * already parsed into `db`.
 */
export function applyPoolZeroingAndKeystoneRules(
  ctx: PoolZeroingAndKeystoneContext,
): PoolZeroingAndKeystoneResult {
  const { game, db } = ctx;
  const allocatedNodes = ctx.allocatedNodes ?? [];
  const equippedItems = ctx.equippedItems ?? [];
  const jewelItems: Item[] = (ctx.socketedJewels ?? []).map((entry) =>
    'jewel' in entry ? entry.jewel : entry,
  );

  const nodeNames = new Set<string>();
  const allLines: string[] = [];

  for (const node of allocatedNodes) {
    if (node?.name?.en) {
      nodeNames.add(normalizeName(node.name.en));
    }
    for (const raw of node?.stats ?? []) {
      for (const part of raw.split(/\r?\n/)) {
        const clean = stripPobTags(part);
        if (clean) allLines.push(clean);
      }
    }
  }

  const equippedByName = new Map<string, Item>();
  for (const { item } of equippedItems) {
    if (!item) continue;
    equippedByName.set(normalizeName(item.name), item);
    allLines.push(...collectCleanItemLines(item));
  }

  const jewelByName = new Map<string, Item>();
  for (const jewel of jewelItems) {
    if (!jewel) continue;
    jewelByName.set(normalizeName(jewel.name), jewel);
    allLines.push(...collectCleanItemLines(jewel));
  }

  const hasNode = (name: string): boolean => nodeNames.has(name.toLowerCase());
  const hasEquipped = (name: string): boolean => equippedByName.has(name.toLowerCase());
  const hasItemOrJewel = (name: string): boolean =>
    equippedByName.has(name.toLowerCase()) || jewelByName.has(name.toLowerCase());
  const hasLine = (re: RegExp): boolean => allLines.some((l) => re.test(l));

  const appliedRules: string[] = [];
  let manaZeroed = db.override('Mana') === 0;
  let energyShieldZeroed = db.override('EnergyShield') === 0;

  // --- 1. PoE 1 & PoE 2 Blood Magic ---
  const hasBloodMagicPoe1 =
    game === 'poe1' &&
    (hasNode('blood magic') ||
      hasLine(/^(?:Removes all mana|Skills Reserve Life instead of Mana|Blood Magic)$/i) ||
      db.flag('BloodMagic'));
  const hasBloodMagicPoe2 =
    game === 'poe2' &&
    (hasNode('blood magic') ||
      hasLine(/^(?:You have no Mana|Skill Mana Costs Converted to Life Costs|Blood Magic)$/i) ||
      db.flag('BloodMagic'));
  const bloodMagic = hasBloodMagicPoe1 || hasBloodMagicPoe2;

  if (bloodMagic) {
    const src = 'Keystone: Blood Magic';
    if (db.override('Mana') !== 0) {
      db.addMod(mkMod('Mana', 'OVERRIDE', 0, src));
    }
    manaZeroed = true;
    if (!db.flag('BloodMagic')) {
      db.addMod(mkMod('BloodMagic', 'FLAG', true, src));
    }
    if (game === 'poe1') {
      // PoE 1 3.25+/3.30 Blood Magic grants 10% more maximum Life — only add if not already parsed from tree
      if (!hasStatSource(db, 'Life', 'MORE', 'blood magic')) {
        db.addMod(mkMod('Life', 'MORE', 10, src));
      }
      appliedRules.push('PoE1:BloodMagic');
    } else {
      if (db.sum('BASE', 'ManaCostConvertToLife') === 0) {
        db.addMod(mkMod('ManaCostConvertToLife', 'BASE', 100, src));
      }
      appliedRules.push('PoE2:BloodMagic');
    }
  }

  // --- 2. PoE 2 Infernalist Pyromantic Pact ---
  // Note: Official PoB 2 preserves `output.Mana` (does NOT override Mana to 0 unless `Removes all Mana` is present).
  const pyromanticPact =
    hasNode('pyromantic pact') ||
    hasLine(/Maximum Mana is replaced by .*Maximum Infernal Flame/i);
  const poe2RemovesAllMana = game === 'poe2' && hasLine(/^Removes all Mana$/i);

  if (poe2RemovesAllMana) {
    if (db.override('Mana') !== 0) {
      db.addMod(mkMod('Mana', 'OVERRIDE', 0, 'Removes all Mana'));
    }
    manaZeroed = true;
  }

  if (pyromanticPact) {
    const src = 'Ascendancy: Pyromantic Pact';
    if (!db.flag('PyromanticPact')) {
      db.addMod(mkMod('PyromanticPact', 'FLAG', true, src));
    }
    appliedRules.push('PoE2:PyromanticPact');
  }

  // --- 3. The Agnostic (ES = 0) ---
  const theAgnostic =
    hasNode('the agnostic') ||
    hasLine(/^(?:The Agnostic|Maximum Energy Shield is 0)$/i);

  if (theAgnostic) {
    const src = 'Keystone: The Agnostic';
    if (db.override('EnergyShield') !== 0) {
      db.addMod(mkMod('EnergyShield', 'OVERRIDE', 0, src));
    }
    energyShieldZeroed = true;
    if (!db.flag('TheAgnostic')) {
      db.addMod(mkMod('TheAgnostic', 'FLAG', true, src));
    }
    appliedRules.push('TheAgnostic');
  }

  // --- 4. Dissolution of the Flesh (ES = 0 + more Maximum Life) ---
  const dissolutionJewel =
    jewelByName.get('dissolution of the flesh') ?? equippedByName.get('dissolution of the flesh');
  const dissolutionOfTheFlesh =
    Boolean(dissolutionJewel) ||
    hasLine(/Life that would be lost by taking Damage is instead Reserved/i);

  if (dissolutionOfTheFlesh) {
    const src = 'Unique: Dissolution of the Flesh';
    if (db.override('EnergyShield') !== 0) {
      db.addMod(mkMod('EnergyShield', 'OVERRIDE', 0, src));
    }
    energyShieldZeroed = true;
    if (!db.flag('DissolutionOfTheFlesh')) {
      db.addMod(mkMod('DissolutionOfTheFlesh', 'FLAG', true, src));
    }
    if (!db.flag('DamageInsteadReservesLife')) {
      db.addMod(mkMod('DamageInsteadReservesLife', 'FLAG', true, src));
    }
    if (dissolutionJewel && !hasStatSource(db, 'Life', 'MORE', 'dissolution')) {
      for (const line of collectCleanItemLines(dissolutionJewel)) {
        const m = line.match(/^(\d+)% more Maximum Life$/i);
        if (m) {
          db.addMod(mkMod('Life', 'MORE', Number(m[1]), src));
          break;
        }
      }
    }
    appliedRules.push('DissolutionOfTheFlesh');
  }

  // Generic "Removes all Energy Shield" catch-all (e.g. from custom/unique sources)
  if (!energyShieldZeroed && hasLine(/^(?:Removes all Energy Shield|Maximum Energy Shield is 0)$/i)) {
    db.addMod(mkMod('EnergyShield', 'OVERRIDE', 0, 'Removes all Energy Shield'));
    energyShieldZeroed = true;
    appliedRules.push('RemovesAllEnergyShield');
  }

  // --- 5. Chaos Inoculation ---
  const chaosInoculation =
    hasNode('chaos inoculation') ||
    hasLine(/^(?:Maximum Life becomes 1, Immune to Chaos Damage|Maximum Life is 1)$/i) ||
    (db.override('Life') === 1 && db.flag('ChaosImmune'));

  if (chaosInoculation) {
    const src = 'Keystone: Chaos Inoculation';
    if (db.override('Life') !== 1) {
      db.addMod(mkMod('Life', 'OVERRIDE', 1, src));
    }
    if (!db.flag('ChaosImmune')) {
      db.addMod(mkMod('ChaosImmune', 'FLAG', true, src));
    }
    if (!db.flag('ChaosInoculation')) {
      db.addMod(mkMod('ChaosInoculation', 'FLAG', true, src));
    }
    appliedRules.push('ChaosInoculation');
  }

  // --- 6. Mahuxotl's Machination & Immortal Ambition ---
  const mahuxotlItem = equippedByName.get("mahuxotl's machination");
  const mahuxotlsMachination = Boolean(mahuxotlItem);
  const mahuxotlHasPoe1Bundle =
    mahuxotlsMachination &&
    (game === 'poe1' ||
      collectCleanItemLines(mahuxotlItem!).some((l) => /^Immortal Ambition$/i.test(l)));

  const immortalAmbition =
    hasNode('immortal ambition') ||
    hasLine(/^Immortal Ambition$/i) ||
    hasEquipped('soul tether') ||
    mahuxotlHasPoe1Bundle;

  if (mahuxotlsMachination) {
    const src = "Unique: Mahuxotl's Machination";
    if (!db.flag('MahuxotlsMachination')) {
      db.addMod(mkMod('MahuxotlsMachination', 'FLAG', true, src));
    }
    if (mahuxotlHasPoe1Bundle) {
      if (!db.flag('CorruptedSoul')) {
        db.addMod(mkMod('CorruptedSoul', 'FLAG', true, src));
      }
      if (db.sum('BASE', 'LifeAsExtraES') === 0) {
        db.addMod(mkMod('LifeAsExtraES', 'BASE', 15, src));
      }
      if (db.sum('BASE', 'EleTakenAsChaos') === 0) {
        db.addMod(mkMod('EleTakenAsChaos', 'BASE', 50, src));
      }
      if (!hasStatSource(db, 'ChaosResistMax', 'BASE', 'mahuxotl') && !hasStatSource(db, 'ChaosResistMax', 'BASE', 'divine flesh')) {
        db.addMod(mkMod('ChaosResistMax', 'BASE', 5, src));
      }
      if (!db.flag('EternalYouth')) {
        db.addMod(mkMod('EternalYouth', 'FLAG', true, src));
      }
      if (!db.flag('EverlastingSacrifice')) {
        db.addMod(mkMod('EverlastingSacrifice', 'FLAG', true, src));
      }
      if (!db.flag('VaalPact')) {
        db.addMod(mkMod('VaalPact', 'FLAG', true, src));
      }
    }
    appliedRules.push('MahuxotlsMachination');
  }

  if (immortalAmbition) {
    const src = 'Keystone: Immortal Ambition';
    if (!db.flag('ImmortalAmbition')) {
      db.addMod(mkMod('ImmortalAmbition', 'FLAG', true, src));
    }
    if (!db.flag('NoEsRecharge')) {
      db.addMod(mkMod('NoEsRecharge', 'FLAG', true, src));
    }
    if (!db.flag('NoEsRegen')) {
      db.addMod(mkMod('NoEsRegen', 'FLAG', true, src));
    }
    if (!db.flag('Overleech')) {
      db.addMod(mkMod('Overleech', 'FLAG', true, src));
    }
    if (!db.flag('EnergyShieldStartsAtZero')) {
      db.addMod(mkMod('EnergyShieldStartsAtZero', 'FLAG', true, src));
    }
    appliedRules.push('ImmortalAmbition');
  }

  // --- 7. Fleshcrafter (Minions Convert 2% Max Life to ES per 1% Chaos Res; >=50% -> 100%) ---
  const fleshcrafter =
    hasEquipped('fleshcrafter') ||
    hasLine(/Minions Convert \d+% of their Maximum Life to Maximum Energy Shield per 1% Chaos Resistance/i);
  let fleshcrafterMinionLifeConvertToEsPct = 0;

  if (fleshcrafter) {
    const src = 'Unique: Fleshcrafter';
    if (!db.flag('Fleshcrafter')) {
      db.addMod(mkMod('Fleshcrafter', 'FLAG', true, src));
    }
    if (!db.flag('MinionChaosDoesNotBypassEs')) {
      db.addMod(mkMod('MinionChaosDoesNotBypassEs', 'FLAG', true, src));
    }
    if (!db.flag('MinionHitsIgnoreEleRes')) {
      db.addMod(mkMod('MinionHitsIgnoreEleRes', 'FLAG', true, src));
    }
    const effectiveMinionChaosRes = ctx.minionChaosResist ?? db.sum('BASE', 'MinionChaosResist');
    fleshcrafterMinionLifeConvertToEsPct = Math.max(
      0,
      Math.min(100, Math.round(effectiveMinionChaosRes * 2)),
    );
    if (fleshcrafterMinionLifeConvertToEsPct > 0 && !hasStatSource(db, 'MinionLifeConvertToES', 'BASE', 'fleshcrafter')) {
      db.addMod(mkMod('MinionLifeConvertToES', 'BASE', fleshcrafterMinionLifeConvertToEsPct, src));
    }
    if (fleshcrafterMinionLifeConvertToEsPct >= 100) {
      db.addMod(mkMod('FleshcrafterMinionsZeroLife', 'FLAG', true, src));
    }
    appliedRules.push('Fleshcrafter');
  }

  // --- 8. PoE 2 Blackbraid (Armour applies to Elemental Damage) ---
  const blackbraidItem = equippedByName.get('blackbraid');
  const blackbraid = Boolean(blackbraidItem);
  if (blackbraid) {
    const src = 'Unique: Blackbraid';
    if (!db.flag('Blackbraid')) {
      db.addMod(mkMod('Blackbraid', 'FLAG', true, src));
    }
    let parsedPct = 0;
    for (const line of collectCleanItemLines(blackbraidItem!)) {
      const m = line.match(/^\+?(\d+)% of Armour also applies to Elemental Damage/i);
      if (m) {
        parsedPct += Number(m[1]);
      }
    }
    const desiredPct = parsedPct > 0 ? parsedPct : 100;
    const existingEle = db.sum('BASE', 'ArmourAppliesToEle');
    if (existingEle < desiredPct) {
      db.addMod(mkMod('ArmourAppliesToEle', 'BASE', desiredPct - existingEle, src));
    }
    appliedRules.push('Blackbraid');
  } else {
    // Bridge PoE 2 `ArmourAppliesToElementalPct` (from modParserPoe2) into `ArmourAppliesToEle`
    const poe2ArmourToEle = db.sum('BASE', 'ArmourAppliesToElementalPct');
    const existingEle = db.sum('BASE', 'ArmourAppliesToEle');
    if (poe2ArmourToEle > 0 && existingEle < poe2ArmourToEle) {
      db.addMod(
        mkMod(
          'ArmourAppliesToEle',
          'BASE',
          poe2ArmourToEle - existingEle,
          'Armour Applies to Elemental Damage',
        ),
      );
    }
  }

  // --- 9. Ghostwrithe (Life Converted to Energy Shield, respecting CI) ---
  const ghostwritheItem = equippedByName.get('ghostwrithe');
  const ghostwrithe = Boolean(ghostwritheItem);
  if (ghostwrithe) {
    const src = 'Unique: Ghostwrithe';
    if (!db.flag('Ghostwrithe')) {
      db.addMod(mkMod('Ghostwrithe', 'FLAG', true, src));
    }
    let convPct = 0;
    for (const line of collectCleanItemLines(ghostwritheItem!)) {
      const m = line.match(/^(\d+)% of Maximum Life Converted to Energy Shield$/i);
      if (m) {
        convPct += Number(m[1]);
      }
    }
    if (convPct === 0) convPct = 50;
    if (!chaosInoculation && db.sum('BASE', 'LifeConvertToES') === 0) {
      db.addMod(mkMod('LifeConvertToES', 'BASE', convPct, src));
    }
    appliedRules.push('Ghostwrithe');
  }

  // --- 10. The Apostate (Gain Maximum Life instead of Maximum ES from Equipped Armour Items) ---
  const theApostate =
    hasEquipped('the apostate') ||
    hasLine(/^Gain Maximum Life instead of Maximum Energy Shield from Equipped Armour Items$/i);
  let apostateConvertedArmourEs = 0;

  if (theApostate) {
    const src = 'Unique: The Apostate';
    const alreadyHasConvertFlag = db.flag('ConvertArmourESToLife');
    if (!db.flag('TheApostate')) {
      db.addMod(mkMod('TheApostate', 'FLAG', true, src));
    }
    if (!alreadyHasConvertFlag) {
      db.addMod(mkMod('ConvertArmourESToLife', 'FLAG', true, src));
    }
    if (ctx.armourItemsEnergyShield !== undefined) {
      apostateConvertedArmourEs = Math.max(0, Math.round(ctx.armourItemsEnergyShield));
    } else {
      let sum = 0;
      for (const { slot, item } of equippedItems) {
        if (!ARMOUR_SLOTS_FOR_APOSTATE.has(slot.trim().toLowerCase())) continue;
        const resolved = resolveItemEffectiveStats(item, game);
        sum += resolved.armourStats?.energyShield ?? 0;
      }
      apostateConvertedArmourEs = Math.max(0, Math.round(sum));
    }
    // When `ConvertArmourESToLife` is already in `db` (parsed from The Apostate by engine.ts gear
    // loading) and no explicit `armourItemsEnergyShield` override was passed, engine.ts performs the
    // exact local-armour ES -> Life conversion once at pool evaluation — do not double-add here.
    const deferToEngineConvert =
      alreadyHasConvertFlag && ctx.armourItemsEnergyShield === undefined;
    if (
      !deferToEngineConvert &&
      apostateConvertedArmourEs > 0 &&
      !hasStatSource(db, 'Life', 'BASE', 'the apostate')
    ) {
      db.addMod(mkMod('Life', 'BASE', apostateConvertedArmourEs, src));
      db.addMod(mkMod('EnergyShield', 'BASE', -apostateConvertedArmourEs, src));
    }
    appliedRules.push('TheApostate');
  }

  // --- 11. PoE 2 Scarred Faith ---
  const scarredFaith =
    hasNode('scarred faith') ||
    hasLine(/You cannot Recover Energy Shield to above Armour/i) ||
    db.flag('ScarredFaith');

  if (scarredFaith) {
    const src = 'Keystone: Scarred Faith';
    if (!db.flag('ScarredFaith')) {
      db.addMod(mkMod('ScarredFaith', 'FLAG', true, src));
    }
    if (!db.flag('NoEsRecharge')) {
      db.addMod(mkMod('NoEsRecharge', 'FLAG', true, src));
    }
    if (!db.flag('NoEsRegen')) {
      db.addMod(mkMod('NoEsRegen', 'FLAG', true, src));
    }
    if (!db.flag('EsRecoveryCappedByArmour')) {
      db.addMod(mkMod('EsRecoveryCappedByArmour', 'FLAG', true, src));
    }
    appliedRules.push('ScarredFaith');
  }

  // --- 12. Solipsism (`Intelligence provides no inherent bonus to Energy Shield` -> `NoIntEsBonus`) ---
  const solipsism =
    hasNode('solipsism') ||
    hasLine(/^Intelligence provides no (?:inherent )?bonus to Energy Shield$/i) ||
    db.flag('NoIntEsBonus') ||
    db.flag('NoIntBonusToES');
  let noIntEsBonus = db.flag('NoIntEsBonus') || db.flag('NoIntBonusToES');

  if (solipsism) {
    const src = 'Keystone: Solipsism';
    if (!db.flag('Solipsism')) {
      db.addMod(mkMod('Solipsism', 'FLAG', true, src));
    }
    if (!db.flag('NoIntEsBonus')) {
      db.addMod(mkMod('NoIntEsBonus', 'FLAG', true, src));
    }
    if (!db.flag('NoIntBonusToES')) {
      db.addMod(mkMod('NoIntBonusToES', 'FLAG', true, src));
    }
    noIntEsBonus = true;
    appliedRules.push('Solipsism');
  }

  // --- 13. Supreme Ego ---
  const supremeEgo =
    hasNode('supreme ego') ||
    hasLine(/^Auras from your Skills can only affect you$/i) ||
    db.flag('SupremeEgo');

  if (supremeEgo) {
    const src = 'Keystone: Supreme Ego';
    if (!db.flag('SupremeEgo')) {
      db.addMod(mkMod('SupremeEgo', 'FLAG', true, src));
    }
    if (!db.flag('SelfAurasOnlyAffectYou')) {
      db.addMod(mkMod('SelfAurasOnlyAffectYou', 'FLAG', true, src));
    }
    if (!db.flag('SupremeEgoAuraEffectPer2PctMana')) {
      db.addMod(mkMod('SupremeEgoAuraEffectPer2PctMana', 'FLAG', true, src));
    }
    if (!hasStatSource(db, 'AuraManaReservation', 'MORE', 'supreme ego')) {
      db.addMod(mkMod('AuraManaReservation', 'MORE', 40, src));
    }
    appliedRules.push('SupremeEgo');
  }

  // --- 14. Glancing Blows (PoE 1: BlockChance * 2, SpellBlockChance * 2) ---
  const hasExplicitDoubleBlockLine = hasLine(/^Chance to Block Attack Damage is doubled$/i);
  const glancingBlows =
    hasNode('glancing blows') ||
    hasExplicitDoubleBlockLine ||
    hasItemOrJewel('glancing blows') ||
    db.flag('GlancingBlows');
  let blockMultiplier = 1;
  let spellBlockMultiplier = 1;

  if (glancingBlows) {
    const src = 'Keystone: Glancing Blows';
    if (!db.flag('GlancingBlows')) {
      db.addMod(mkMod('GlancingBlows', 'FLAG', true, src));
    }
    if (game === 'poe1' || hasExplicitDoubleBlockLine) {
      if (!hasStatSource(db, 'BlockChance', 'MORE', 'glancing blows')) {
        db.addMod(mkMod('BlockChance', 'MORE', 100, src));
      }
      if (!hasStatSource(db, 'SpellBlockChance', 'MORE', 'glancing blows')) {
        db.addMod(mkMod('SpellBlockChance', 'MORE', 100, src));
      }
      if (db.override('DamageTakenFromBlockedHits') === null) {
        db.addMod(mkMod('DamageTakenFromBlockedHits', 'OVERRIDE', 65, src));
      }
      blockMultiplier = 2;
      spellBlockMultiplier = 2;
      appliedRules.push('PoE1:GlancingBlows');
    } else {
      if (!db.flag('EvadeChanceUnlucky')) {
        db.addMod(mkMod('EvadeChanceUnlucky', 'FLAG', true, src));
      }
      if (!db.flag('DeflectChanceLucky')) {
        db.addMod(mkMod('DeflectChanceLucky', 'FLAG', true, src));
      }
      appliedRules.push('PoE2:GlancingBlows');
    }
  }

  // --- 15. Versatile Combatant (-10% max Attack/Spell block; +2% Spell Block per 1% Overcapped Attack Block) ---
  const versatileCombatant =
    hasNode('versatile combatant') ||
    hasLine(/Chance to Block Spell Damage for each \d+% Overcapped Chance to Block Attack Damage/i) ||
    db.flag('VersatileCombatant');
  let versatileCombatantSpellBlockBonus = 0;

  if (versatileCombatant) {
    const src = 'Keystone: Versatile Combatant';
    if (!db.flag('VersatileCombatant')) {
      db.addMod(mkMod('VersatileCombatant', 'FLAG', true, src));
    }
    if (!hasStatSource(db, 'BlockChanceMax', 'BASE', 'versatile combatant')) {
      db.addMod(mkMod('BlockChanceMax', 'BASE', -10, src));
    }
    if (!hasStatSource(db, 'SpellBlockChanceMax', 'BASE', 'versatile combatant')) {
      db.addMod(mkMod('SpellBlockChanceMax', 'BASE', -10, src));
    }
    const maxAttackBlock = Math.min(
      90,
      Math.max(0, (ctx.baseMaxBlockChance ?? 75) + Math.round(db.sum('BASE', 'BlockChanceMax'))),
    );
    const rawAttackBlock = ctx.rawAttackBlockChance ?? db.calcStat('BlockChance').total;
    const overcap = Math.max(0, Math.floor(rawAttackBlock + 1e-6) - maxAttackBlock);
    if (overcap > 0) {
      versatileCombatantSpellBlockBonus = overcap * 2;
      if (!hasStatSource(db, 'SpellBlockChance', 'BASE', 'versatile combatant')) {
        db.addMod(mkMod('SpellBlockChance', 'BASE', versatileCombatantSpellBlockBonus, src));
      }
    }
    appliedRules.push('VersatileCombatant');
  }

  return {
    manaZeroed,
    energyShieldZeroed,
    bloodMagic,
    pyromanticPact,
    theAgnostic,
    dissolutionOfTheFlesh,
    immortalAmbition,
    mahuxotlsMachination,
    fleshcrafter,
    fleshcrafterMinionLifeConvertToEsPct,
    chaosInoculation,
    blackbraid,
    ghostwrithe,
    theApostate,
    scarredFaith,
    solipsism,
    noIntEsBonus,
    supremeEgo,
    versatileCombatant,
    glancingBlows,
    blockMultiplier,
    spellBlockMultiplier,
    versatileCombatantSpellBlockBonus,
    apostateConvertedArmourEs,
    appliedRules,
  };
}

// ============================================================================
// 3. Active Aura, Generosity, The Hand of Phrecia & Watcher's Eye Resolver
// ============================================================================

/** All 17 official PoE 1 Watcher's Eye aura names (ordered longest-first for regex matching). */
export const WATCHERS_EYE_AURAS: readonly string[] = [
  'Purity of Lightning',
  'Purity of Elements',
  'Purity of Fire',
  'Purity of Ice',
  'Determination',
  'Malevolence',
  'Discipline',
  'Precision',
  'Vitality',
  'Zealotry',
  'Clarity',
  'Hatred',
  'Anger',
  'Grace',
  'Haste',
  'Pride',
  'Wrath',
];

const WATCHERS_EYE_AURA_BY_LOWER = new Map<string, string>(
  WATCHERS_EYE_AURAS.map((name) => [name.toLowerCase(), name]),
);

const AURA_ALTERNATION = WATCHERS_EYE_AURAS.map((a) =>
  a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
).join('|');

const WATCHERS_EYE_PREFIX_RE = new RegExp(
  `^While (?:affected by|(?:you are )?using) (${AURA_ALTERNATION}),?\\s+(.+)$`,
  'i',
);
const WATCHERS_EYE_SUFFIX_RE = new RegExp(
  `^(.+?)\\s+while (?:affected by|(?:you are )?using) (${AURA_ALTERNATION})$`,
  'i',
);
const WATCHERS_EYE_INFIX_RE = new RegExp(
  `^(.+?)\\s+while (?:affected by|(?:you are )?using) (${AURA_ALTERNATION})\\s+(.+)$`,
  'i',
);

export interface AuraReservationEntry {
  gemId: string;
  gemName: string;
  pool: 'Mana' | 'Life';
  basePct: number;
  baseFlat: number;
  multiplier: number;
  localEfficiencyPct: number;
  effectivePct: number;
  effectiveFlat: number;
  zeroedByBlessing: boolean;
  blessingName?: string;
}

export interface EvaluatedAuraEntry {
  gemId: string;
  gemName: string;
  canonicalAuraName: string | null;
  level: number;
  isAura: boolean;
  isCurseOrMark: boolean;
  isHerald: boolean;
  appliesToPlayer: boolean;
  appliesToMinions: boolean;
  blockedFromPlayerBy: Array<'Generosity' | 'The Hand of Phrecia' | 'EnemyOnlyAura'>;
  auraEffectPctForPlayer: number;
  auraEffectPctForMinions: number;
  generosityEffectPct: number;
  arroganceEffectPct: number;
  blessingEffectPct: number;
  reservesPool: 'Mana' | 'Life' | 'None';
  reservationMult: number;
  localReservationEfficiencyPct: number;
  zeroedByBlessing: boolean;
  playerMods: Mod[];
  minionMods: Mod[];
}

export interface WatchersEyeEvaluatedLine {
  jewelName: string;
  rawLine: string;
  requiredAura: string;
  strippedModLine: string;
  active: boolean;
  mods: Mod[];
}

export interface AuraAndWatchersEyeContext {
  build: Build;
  playerDb: ModDB;
  /** Optional separate Minion ModDB (a fresh ModDB is created if omitted). */
  minionDb?: ModDB;
  /** Optional separate Enemy ModDB for Curses, Marks, and enemy-debuff Auras like Pride. */
  enemyDb?: ModDB;
  /** Optional equipped main-hand weapon type (e.g. for PoE 2 Wind Dancer weapon restriction). */
  mainWeaponType?: string;
  /** Optional gem resolver override (defaults to `@webpob/data`'s `getGemById`). */
  getGemByIdFn?: (game: GameId, gemId: string) => GemDefinition | undefined;
  /** Optional socketed jewels override (defaults to resolving `build.tree.socketedJewels`). */
  socketedJewels?: ReadonlyArray<{ nodeId: number; jewel: Item } | Item>;
  /** Optional additional AuraEffect % (e.g. from custom modifiers). */
  extraAuraEffectPct?: number;
  /** Optional additional CurseEffect % (e.g. from custom modifiers). */
  extraCurseEffectPct?: number;
  /** Optional Maximum Mana for exact flat reserved Mana calculation. */
  maxMana?: number;
  /** Optional Maximum Life for exact flat reserved Life calculation. */
  maxLife?: number;
}

export interface AuraAndWatchersEyeResult {
  playerDb: ModDB;
  minionDb: ModDB;
  enemyDb: ModDB;
  hasHandOfPhrecia: boolean;
  activeAurasAffectingPlayer: Set<string>;
  activeAurasAffectingMinions: Set<string>;
  activeAurasAll: Set<string>;
  auras: EvaluatedAuraEntry[];
  /** Unique Aura skills affecting self; excludes reservation-only buffs and duplicate Vaal/base effects. */
  auraCountAffectingPlayer: number;
  manaReservations: AuraReservationEntry[];
  lifeReservations: AuraReservationEntry[];
  totalManaReservedPct: number;
  totalManaReservedFlat: number;
  totalLifeReservedPct: number;
  totalLifeReservedFlat: number;
  totalSpiritReserved: number;
  watchersEyeLines: WatchersEyeEvaluatedLine[];
  watchersEyeMods: Mod[];
}

function resolveAuraLevelCompiledMods(def: GemDefinition, level: number): CompiledGemMod[] | undefined {
  if (!def.levelScaling || level === 20) return def.compiledMods;
  if (def.levelScaling[level]?.compiledMods) return def.levelScaling[level]!.compiledMods;
  const keys = Object.keys(def.levelScaling)
    .map(Number)
    .concat([20])
    .sort((a, b) => a - b);
  let bestKey = 20;
  let bestDist = Math.abs(level - 20);
  for (const k of keys) {
    const d = Math.abs(level - k);
    if (d < bestDist || (d === bestDist && k <= level)) {
      bestDist = d;
      bestKey = k;
    }
  }
  if (bestKey === 20) return def.compiledMods;
  return def.levelScaling[bestKey]?.compiledMods ?? def.compiledMods;
}

function collectModsFromDb(db: ModDB): Mod[] {
  const out: Mod[] = [];
  for (const [, list] of db.entriesByPrefix('')) {
    out.push(...list);
  }
  return out;
}

function resolveAuraLevelStats(def: GemDefinition, level: number): string[] {
  if (!def.levelScaling || level === 20) return def.stats;
  if (def.levelScaling[level]?.stats) return def.levelScaling[level]!.stats!;
  const keys = Object.keys(def.levelScaling)
    .map(Number)
    .concat([20])
    .sort((a, b) => a - b);
  let bestKey = 20;
  let bestDist = Math.abs(level - 20);
  for (const k of keys) {
    const d = Math.abs(level - k);
    if (d < bestDist || (d === bestDist && k <= level)) {
      bestDist = d;
      bestKey = k;
    }
  }
  if (bestKey === 20) return def.stats;
  return def.levelScaling[bestKey]?.stats ?? def.stats;
}

function extractAuraEffectFromStats(lines: readonly string[]): number {
  let sum = 0;
  for (const raw of lines) {
    const line = stripPobTags(raw);
    const m = line.match(
      /^(\d+)% increased (?:Aura Effect|effect of Non-Curse Auras(?: from your Skills)?)$/i,
    );
    if (m) sum += Number(m[1]);
  }
  return sum;
}

function stripSupportSuffix(name: string): string {
  return name.trim().toLowerCase().replace(/\s+support$/i, '').replace(/’/g, "'");
}

function getActiveEquippedItemsSimple(build: Build): Array<{ slot: EquipmentSlotId; item: Item }> {
  const result: Array<{ slot: EquipmentSlotId; item: Item }> = [];
  const hasSwap = Boolean(
    build.equipped['Weapon 1 Swap'] || build.equipped['Weapon 2 Swap'],
  );
  for (const [slotKey, itemId] of Object.entries(build.equipped)) {
    if (!itemId) continue;
    const slot = slotKey as EquipmentSlotId;
    if (build.activeWeaponSet === 1 && (slot === 'Weapon 1 Swap' || slot === 'Weapon 2 Swap')) {
      continue;
    }
    if (build.activeWeaponSet === 2 && hasSwap && (slot === 'Weapon 1' || slot === 'Weapon 2')) {
      continue;
    }
    const item = build.items[itemId];
    if (item) result.push({ slot, item });
  }
  return result;
}

function detectAuraApplicationRestrictions(equipped: ReadonlyArray<{ slot: string; item: Item }>): {
  onlyAllies: boolean;
  onlyYouAndLinked: boolean;
} {
  let onlyAllies = false;
  let onlyYouAndLinked = false;
  for (const { item } of equipped) {
    let matchedExplicitRestriction = false;
    for (const line of collectCleanItemLines(item)) {
      if (/Non-Curse Auras from your Skills only apply to Allies/i.test(line)) {
        onlyAllies = true;
        matchedExplicitRestriction = true;
      } else if (/Non-Curse Auras from your Skills only apply to you and Linked Targets/i.test(line)) {
        onlyYouAndLinked = true;
        matchedExplicitRestriction = true;
      }
    }
    if (!matchedExplicitRestriction && normalizeName(item.name) === 'the hand of phrecia') {
      onlyYouAndLinked = true;
    }
  }
  return { onlyAllies, onlyYouAndLinked };
}

function inspectSlotItemAuraModifiers(slotItem: Item | undefined): {
  reservesLifeInsteadOfMana: boolean;
  localReservationEfficiencyPct: number;
  itemGrantedSupports: Array<{ name: string; level: number }>;
} {
  if (!slotItem) {
    return {
      reservesLifeInsteadOfMana: false,
      localReservationEfficiencyPct: 0,
      itemGrantedSupports: [],
    };
  }
  let reservesLifeInsteadOfMana = normalizeName(slotItem.name) === 'prism guardian';
  let localReservationEfficiencyPct = 0;
  const itemGrantedSupports: Array<{ name: string; level: number }> = [];

  for (const line of collectCleanItemLines(slotItem)) {
    if (
      /Socketed Gems (?:Cost and )?Reserve Life instead of Mana/i.test(line) ||
      /Socketed Gems have Blood Magic/i.test(line)
    ) {
      reservesLifeInsteadOfMana = true;
    }
    const mEff = line.match(
      /^Socketed Gems have (\d+)% increased (?:Mana )?Reservation Efficiency$/i,
    );
    if (mEff) {
      localReservationEfficiencyPct += Number(mEff[1]);
    }
    const mSup = line.match(
      /^Socketed Gems are Supported by Level (\d+) (Generosity|Awakened Generosity|Arrogance|Eternal Blessing|Divine Blessing|Guardian'?s Blessing|Enlighten|Empower)$/i,
    );
    if (mSup) {
      itemGrantedSupports.push({ name: mSup[2]!, level: Number(mSup[1]) });
    }
  }

  return {
    reservesLifeInsteadOfMana,
    localReservationEfficiencyPct,
    itemGrantedSupports,
  };
}

/**
 * Extracts `{ requiredAura, strippedModLine }` from a Watcher's Eye conditional line.
 * Supports all three official/community formats:
 * - Prefix: `While affected by Determination, +1000 to Armour`
 * - Suffix: `+5% Chance to Block Attack Damage while affected by Determination`
 *           `10% chance to deal Double Damage while using Pride`
 * - Infix:  `18% of Damage taken while affected by Clarity Recouped as Mana`
 */
export function parseWatchersEyeCondition(
  rawLine: string,
): { requiredAura: string; strippedModLine: string } | null {
  const clean = stripPobTags(rawLine);
  if (!clean) return null;

  let m = clean.match(WATCHERS_EYE_PREFIX_RE);
  if (m) {
    const canonical = WATCHERS_EYE_AURA_BY_LOWER.get(m[1]!.toLowerCase());
    if (canonical) {
      return { requiredAura: canonical, strippedModLine: m[2]!.trim() };
    }
  }

  m = clean.match(WATCHERS_EYE_SUFFIX_RE);
  if (m) {
    const canonical = WATCHERS_EYE_AURA_BY_LOWER.get(m[2]!.toLowerCase());
    if (canonical) {
      return { requiredAura: canonical, strippedModLine: m[1]!.trim() };
    }
  }

  m = clean.match(WATCHERS_EYE_INFIX_RE);
  if (m) {
    const canonical = WATCHERS_EYE_AURA_BY_LOWER.get(m[2]!.toLowerCase());
    if (canonical) {
      return {
        requiredAura: canonical,
        strippedModLine: `${m[1]!.trim()} ${m[3]!.trim()}`.replace(/\s+/g, ' '),
      };
    }
  }

  return null;
}

/**
 * Parses the stripped effect portion of an active Watcher's Eye modifier line into `Mod[]`,
 * delegating first to `parseModLines` and covering Watcher's Eye-specific phrasings.
 */
function parseWatchersEyeEffectLine(strippedLine: string, source: string): Mod[] {
  // Handle Zealotry Consecrated Ground CritChance BEFORE parseModLines, which otherwise emits
  // non-canonical `ConditionalCritChance` and drops the +100..120% INC CritChance.
  const mZealotryCrit = strippedLine.match(
    /^(\d+)% increased Critical Strike Chance against Enemies on Consecrated Ground$/i,
  );
  if (mZealotryCrit) return [mkMod('CritChance', 'INC', Number(mZealotryCrit[1]), source)];

  const direct = parseModLines([strippedLine], source);
  if (direct.length > 0) return direct;

  let m: RegExpMatchArray | null;

  // Clarity: "(6-10)% of Damage taken from Mana before Life" (without "is")
  m = strippedLine.match(/^(\d+)% of Damage (?:is )?taken from Mana before Life$/i);
  if (m) return [mkMod('DamageTakenFromManaBeforeLife', 'BASE', Number(m[1]), source)];

  // Wrath/Anger/Vitality: "(1-1.5)% of [Element] Damage is Leeched as (Life|Mana|Energy Shield)"
  m = strippedLine.match(
    /^(\d+(?:\.\d+)?)% of (?:(?:Physical|Fire|Cold|Lightning|Chaos|Elemental|Attack|Spell) )?Damage (?:is )?Leeched as (Life|Mana|Energy Shield)$/i,
  );
  if (m) {
    const target = m[2]!.toLowerCase() === 'energy shield' ? 'Es' : m[2]!;
    return [mkMod(`${target}Leech`, 'BASE', Number(m[1]), source)];
  }

  // Discipline: "Regenerate (1.5-2.5)% of Energy Shield per Second"
  m = strippedLine.match(/^Regenerate (\d+(?:\.\d+)?)% of Energy Shield per Second$/i);
  if (m) return [mkMod('EnergyShieldRegenPercent', 'BASE', Number(m[1]), source)];

  // Grace: "+(5-8)% chance to Evade Attack Hits"
  m = strippedLine.match(/^\+?(\d+)% chance to Evade Attack Hits$/i);
  if (m) return [mkMod('EvadeChance', 'BASE', Number(m[1]), source)];

  // Purity of Fire/Ice/Lightning: "(10-20)% of X and Y Damage taken as Z Damage"
  m = strippedLine.match(
    /^(\d+)% of (Fire|Cold|Lightning) and (Fire|Cold|Lightning) Damage taken as (Fire|Cold|Lightning) Damage$/i,
  );
  if (m) {
    const v = Number(m[1]);
    return [
      mkMod(`${m[2]}TakenAs${m[4]}`, 'BASE', v, source),
      mkMod(`${m[3]}TakenAs${m[4]}`, 'BASE', v, source),
    ];
  }

  // Zealotry: "Critical Strikes Penetrate (8-10)% of Enemy Elemental Resistances"
  m = strippedLine.match(/^Critical Strikes Penetrate (\d+)% of Enemy Elemental Resistances$/i);
  if (m) {
    const v = Number(m[1]);
    return [
      mkMod('FirePenetration', 'BASE', v, source),
      mkMod('ColdPenetration', 'BASE', v, source),
      mkMod('LightningPenetration', 'BASE', v, source),
    ];
  }

  // Malevolence: "(8-12)% increased Recovery rate of Life and Energy Shield"
  m = strippedLine.match(/^(\d+)% increased Recovery rate of Life and Energy Shield$/i);
  if (m) {
    const v = Number(m[1]);
    return [
      mkMod('LifeRecoveryRate', 'INC', v, source),
      mkMod('EnergyShieldRecoveryRate', 'INC', v, source),
    ];
  }

  // Discipline/Vitality/Clarity: "(10-15)% increased (Life|Mana|Energy Shield) Recovery Rate"
  m = strippedLine.match(/^(\d+)% increased (Life|Mana|Energy Shield) Recovery Rate$/i);
  if (m) {
    const stat = m[2]!.toLowerCase() === 'energy shield' ? 'EnergyShield' : m[2]!;
    return [mkMod(`${stat}RecoveryRate`, 'INC', Number(m[1]), source)];
  }

  // Clarity: "-(10-5) to Total Mana Cost of Skills"
  m = strippedLine.match(/^([+-]?\d+) to Total Mana Cost of Skills$/i);
  if (m) return [mkMod('ManaCost', 'BASE', Number(m[1]), source)];

  // Malevolence: "Damaging Ailments you inflict deal Damage (10-15)% Faster"
  m = strippedLine.match(/^Damaging Ailments you inflict deal Damage (\d+)% Faster$/i);
  if (m) return [mkMod('AilmentDealDamageFaster', 'INC', Number(m[1]), source)];

  // Zealotry: "Consecrated Ground you create causes enemies to take (8-10)% increased Damage"
  m = strippedLine.match(
    /^Consecrated Ground you create causes enemies to take (\d+)% increased Damage$/i,
  );
  if (m) return [mkMod('EnemyDamageTaken', 'INC', Number(m[1]), source)];

  // Zealotry: "(100-120)% increased Critical Strike Chance against Enemies on Consecrated Ground"
  m = strippedLine.match(
    /^(\d+)% increased Critical Strike Chance against Enemies on Consecrated Ground$/i,
  );
  if (m) return [mkMod('CritChance', 'INC', Number(m[1]), source)];

  // Precision/Anger/Hatred/Wrath attack/spell/crit/immunities
  m = strippedLine.match(/^Immune to (Ignite|Freeze|Shock)$/i);
  if (m) return [mkMod(`${m[1]}Immune`, 'FLAG', true, source)];

  m = strippedLine.match(/^Cannot be Blinded$/i);
  if (m) return [mkMod('BlindImmune', 'FLAG', true, source)];

  m = strippedLine.match(/^You have Phasing$/i);
  if (m) return [mkMod('Phasing', 'FLAG', true, source)];

  m = strippedLine.match(/^Your Hits Intimidate Enemies for \d+ seconds$/i);
  if (m) return [mkMod('IntimidateOnHit', 'FLAG', true, source)];

  m = strippedLine.match(/^Unaffected by ([A-Za-z ]+)$/i);
  if (m) {
    const token = m[1]!.trim().replace(/\s+/g, '');
    return [mkMod(`UnaffectedBy${token}`, 'FLAG', true, source)];
  }

  // Impale Watcher's Eye lines (Pride)
  m = strippedLine.match(/^(\d+)% chance to Impale Enemies on Hit with Attacks$/i);
  if (m) return [mkMod('ImpaleChance', 'BASE', Number(m[1]), source, ModFlag.Attack)];

  return [];
}

function computeReservationAmounts(
  basePct: number,
  baseFlat: number,
  mult: number,
  totalEfficiencyPct: number,
  poolMax: number,
): { effectivePct: number; effectiveFlat: number } {
  const clampedEff = Math.max(-90, totalEfficiencyPct);
  const effDiv = 1 + clampedEff / 100;
  let effectivePct = 0;
  let effectiveFlat = 0;

  if (basePct > 0) {
    // Matches PoB1 CalcPerform: basePercentVal = trunc(pct * 100 * mult); reservedPercent = round(basePercentVal / effDiv) / 100
    const basePercentVal = Math.trunc(basePct * 100 * mult + 1e-6);
    effectivePct = Math.max(0, Math.round(basePercentVal / effDiv) / 100);
    if (poolMax > 0) {
      effectiveFlat += Math.ceil(poolMax * (effectivePct / 100) - 1e-9);
    }
  }
  if (baseFlat > 0) {
    const baseFlatVal = Math.trunc(baseFlat * mult + 1e-6);
    const flatRes = Math.max(0, Math.round(baseFlatVal / effDiv));
    effectiveFlat += flatRes;
    if (poolMax > 0) {
      effectivePct += Math.round((flatRes / poolMax) * 10000) / 100;
    }
  }

  return {
    effectivePct: Math.round(effectivePct * 100) / 100,
    effectiveFlat,
  };
}

/**
 * Resolves all active Auras, Curses/Marks, Persistent Buffs, `Generosity` / `Awakened Generosity`,
 * `The Hand of Phrecia`, `Eternal/Divine/Guardian's Blessing`, `Arrogance`, `Prism Guardian`,
 * `Blood Magic` life reservations, and `Watcher's Eye` conditional lines.
 *
 * - Non-curse auras affected by `Generosity` or `The Hand of Phrecia` STILL reserve Mana/Life,
 *   do NOT grant stats to `playerDb`, DO grant scaled aura stats (`1 + (auraEffectPct + generosityAuraEffectPct) / 100`)
 *   to `minionDb`, and do NOT count as affecting the player for `Watcher's Eye`.
 * - `Watcher's Eye` lines activate ONLY when their required aura is active AND affecting the player.
 */
export function evaluateAurasAndWatchersEye(
  ctx: AuraAndWatchersEyeContext,
): AuraAndWatchersEyeResult {
  const { build, playerDb } = ctx;
  const minionDb = ctx.minionDb ?? new ModDB();
  const enemyDb = ctx.enemyDb ?? new ModDB();
  const lookupGem = ctx.getGemByIdFn ?? getGemById;

  const equipped = getActiveEquippedItemsSimple(build);
  const auraRestrict = detectAuraApplicationRestrictions(equipped);
  const globalBloodMagic = playerDb.flag('BloodMagic');
  const supremeEgo = playerDb.flag('SupremeEgo') || playerDb.flag('SelfAurasOnlyAffectYou');

  // Collect socketed jewels upfront (used for Sublime Vision, per-skill effect, and Watcher's Eye Pass 2)
  const jewelsToScan: Item[] = [];
  if (ctx.socketedJewels) {
    for (const entry of ctx.socketedJewels) {
      jewelsToScan.push('jewel' in entry ? entry.jewel : entry);
    }
  } else if (build.tree.socketedJewels) {
    for (const itemId of Object.values(build.tree.socketedJewels)) {
      const jewel = build.items[itemId];
      if (jewel) jewelsToScan.push(jewel);
    }
  }

  // Pre-scan equipped gear & socketed jewels for per-skill aura/herald/golem effect, reservation efficiency,
  // Sublime Vision restrictions, Curse-on-Hit gear mods, Replica Farrul's Fur, Annihilation's Approach, and item Exposure.
  const perSkillEffectPct = new Map<string, number>();
  const perSkillEffectScannedSources = new Set<string>();
  const perSkillResEffPct = new Map<string, number>();
  let sublimeOnlyAuraLower: string | null = null;
  const curseOnHitEntries: Array<{ curseName: string; effectPct: number; source: string }> = [];
  let hasReplicaFarrulOnslaught = false;
  let hasAnnihilationsApproachAdrenaline = false;
  const itemExposureBase: Record<'Fire' | 'Cold' | 'Lightning', number> = {
    Fire: 0,
    Cold: 0,
    Lightning: 0,
  };

  const scanItemsForAuraHooks: Array<{ label: string; item: Item }> = [
    ...equipped.map(({ slot, item }) => ({ label: `Item (${slot}): ${item.name}`, item })),
    ...jewelsToScan.map((item) => ({ label: `Jewel: ${item.name}`, item })),
  ];
  for (const { label, item } of scanItemsForAuraHooks) {
    for (const line of collectCleanItemLines(item)) {
      const mSkillEff = line.match(
        /^([A-Za-z' ]+?) has (\d+)% increased (?:Aura|Buff) Effect$/i,
      );
      if (mSkillEff) {
        const key = mSkillEff[1]!.trim().toLowerCase();
        perSkillEffectPct.set(key, (perSkillEffectPct.get(key) ?? 0) + Number(mSkillEff[2]));
        perSkillEffectScannedSources.add(`${key}|${label}`);
        continue;
      }
      // PoE 1 Eldritch / Enchant / Item per-curse & per-mark effect:
      // e.g. "11% increased Vulnerability Curse Effect",
      // "While a Unique Enemy is in your Presence, 17% increased Elemental Weakness Curse Effect",
      // "Vulnerability has 15% increased Curse Effect"
      const mPresencePrefix = line.match(
        /^While a Unique Enemy is in your Presence,\s*(.+)$/i,
      );
      const effCandidateLine = mPresencePrefix ? mPresencePrefix[1]!.trim() : line;
      const presenceActive =
        !mPresencePrefix ||
        build.config.enemyIsBoss !== 'None' ||
        Boolean(playerDb.getEvalContext().conditions.UniqueEnemyInPresence);
      if (presenceActive) {
        const mCurseEff = effCandidateLine.match(
          /^(\d+)% increased (Vulnerability|Despair|Flammability|Frostbite|Conductivity|Elemental Weakness|Punishment|Enfeeble|Temporal Chains|Assassin's Mark|Sniper's Mark|Poacher's Mark|Warlord's Mark|Alchemist's Mark) (?:Curse |Mark )?Effect$/i,
        );
        if (mCurseEff) {
          const key = mCurseEff[2]!.trim().toLowerCase();
          perSkillEffectPct.set(key, (perSkillEffectPct.get(key) ?? 0) + Number(mCurseEff[1]));
          perSkillEffectScannedSources.add(`${key}|${label}`);
          continue;
        }
        const mCurseHasEff = effCandidateLine.match(
          /^(Vulnerability|Despair|Flammability|Frostbite|Conductivity|Elemental Weakness|Punishment|Enfeeble|Temporal Chains|Assassin's Mark|Sniper's Mark|Poacher's Mark|Warlord's Mark|Alchemist's Mark) has (\d+)% increased (?:Curse |Mark )?Effect$/i,
        );
        if (mCurseHasEff) {
          const key = mCurseHasEff[1]!.trim().toLowerCase();
          perSkillEffectPct.set(key, (perSkillEffectPct.get(key) ?? 0) + Number(mCurseHasEff[2]));
          perSkillEffectScannedSources.add(`${key}|${label}`);
          continue;
        }
        if (mPresencePrefix) {
          const mPresAuraEff = effCandidateLine.match(
            /^([A-Za-z' ]+?) has (\d+)% increased (?:Aura|Buff) Effect$/i,
          );
          if (mPresAuraEff) {
            const key = mPresAuraEff[1]!.trim().toLowerCase();
            perSkillEffectPct.set(key, (perSkillEffectPct.get(key) ?? 0) + Number(mPresAuraEff[2]));
            perSkillEffectScannedSources.add(`${key}|${label}`);
            continue;
          }
        }
      }
      const mGolemEff = line.match(
        /^(\d+)% increased Effect of the Buff granted by your (Flame|Ice|Lightning|Chaos|Stone|Carrion) Golems$/i,
      );
      if (mGolemEff) {
        const key = `summon ${mGolemEff[2]!.toLowerCase()} golem`;
        perSkillEffectPct.set(key, (perSkillEffectPct.get(key) ?? 0) + Number(mGolemEff[1]));
        continue;
      }
      const mSkillRes = line.match(
        /^([A-Za-z' ]+?) has (\d+)% increased (?:Mana )?Reservation Efficiency$/i,
      );
      if (mSkillRes) {
        const key = mSkillRes[1]!.trim().toLowerCase();
        perSkillResEffPct.set(key, (perSkillResEffPct.get(key) ?? 0) + Number(mSkillRes[2]));
        continue;
      }
      const mSublime = line.match(/^Aura Skills other than ([A-Za-z' ]+?) are Disabled$/i);
      if (mSublime) {
        sublimeOnlyAuraLower = mSublime[1]!.trim().toLowerCase();
        continue;
      }
      const mCurseHit = line.match(
        /^Curse Enemies with (Vulnerability|Temporal Chains|Flammability|Frostbite|Conductivity|Elemental Weakness|Despair|Enfeeble|Punishment|Poacher's Mark|Assassin's Mark|Sniper's Mark|Warlord's Mark) on Hit(?:, with (\d+)% increased Effect)?$/i,
      );
      if (mCurseHit) {
        curseOnHitEntries.push({
          curseName: mCurseHit[1]!,
          effectPct: mCurseHit[2] ? Number(mCurseHit[2]) : 0,
          source: label,
        });
        continue;
      }
      if (/^You have Onslaught while you have Cat's Agility$/i.test(line)) {
        hasReplicaFarrulOnslaught = true;
        continue;
      }
      if (/^Gain Adrenaline when you become Flame-Touched$/i.test(line)) {
        hasAnnihilationsApproachAdrenaline = true;
        continue;
      }
      const mExpApply = line.match(
        /^Inflict (Fire|Cold|Lightning) Exposure on Hit, applying -(\d+)% to (?:Fire|Cold|Lightning) Resistance$/i,
      );
      if (mExpApply) {
        const el = (mExpApply[1]!.charAt(0).toUpperCase() +
          mExpApply[1]!.slice(1).toLowerCase()) as 'Fire' | 'Cold' | 'Lightning';
        itemExposureBase[el] = Math.max(itemExposureBase[el], Number(mExpApply[2]));
        continue;
      }
      const mExpChance = line.match(
        /^(\d+)% chance to inflict (Fire|Cold|Lightning) Exposure on Hit$/i,
      );
      if (mExpChance) {
        const el = (mExpChance[2]!.charAt(0).toUpperCase() +
          mExpChance[2]!.slice(1).toLowerCase()) as 'Fire' | 'Cold' | 'Lightning';
        itemExposureBase[el] = Math.max(itemExposureBase[el], 10);
      }
    }
  }

  // Sync Blood/Sand Stance onto enemyDb so Flesh and Stone's enemy cmod (`Condition:BloodStance`) activates.
  // Honor explicit `rawInputs.bloodSandStance` case-insensitively (e.g. "SAND" / "BLOOD" / 1 / 2),
  // and otherwise mirror whatever stance engine.ts already resolved from `skillPart` onto enemyDb.
  if (build.game === 'poe1') {
    // An enabled Plague Bearer starts incubating until the configuration selects infecting.
    const plagueState = build.config.rawInputs?.plagueBearerState;
    const plagueStateKey = typeof plagueState === 'string' ? plagueState.trim().toUpperCase() : '';
    const hasPlagueBearer = build.skills.some(group => group.enabled && group.gems.some(gem =>
      gem.enabled && getGemById('poe1', gem.gemId)?.name.en === 'Plague Bearer'));
    playerDb.setCondition('PlagueBearerIncubating', plagueStateKey === 'INC' || (plagueStateKey === '' && hasPlagueBearer));
    playerDb.setCondition('PlagueBearerInfecting', plagueStateKey === 'INF');
    const pConds = playerDb.getEvalContext().conditions;
    const rawStance = build.config.rawInputs?.bloodSandStance;
    const rawStanceStr = typeof rawStance === 'string' ? rawStance.trim().toLowerCase() : '';
    if (rawStance !== undefined) {
      const isSand = rawStance === 2 || rawStanceStr === 'sand';
      const isBlood = !isSand;
      playerDb.setCondition('BloodStance', isBlood);
      playerDb.setCondition('SandStance', isSand);
      enemyDb.setCondition('BloodStance', isBlood);
      enemyDb.setCondition('SandStance', isSand);
    } else if (pConds.BloodStance || pConds.SandStance) {
      enemyDb.setCondition('BloodStance', Boolean(pConds.BloodStance));
      enemyDb.setCondition('SandStance', Boolean(pConds.SandStance));
    }
  }

  // Sync EnemyLowLife onto enemyDb (`Condition:LowLife`) so Punishment's enemy cmod
  // ("Cursed enemies take X% increased Damage while on Low Life") activates when configured.
  if (
    build.config.rawInputs?.conditionEnemyLowLife ||
    playerDb.getEvalContext().conditions.EnemyLowLife
  ) {
    playerDb.setCondition('EnemyLowLife', true);
    enemyDb.setCondition('LowLife', true);
  }

  const savedPlayerCtx = playerDb.getEvalContext();
  playerDb.setEvalContext({
    ...savedPlayerCtx,
    skillTypes: {
      ...(savedPlayerCtx.skillTypes ?? {}),
      Aura: true,
      aura: true,
      Spell: true,
      spell: true,
      Area: true,
      area: true,
      Buff: true,
      buff: true,
      HasReservation: true,
      hasreservation: true,
    },
  });
  const auraQueryFlags = ModFlag.Spell | ModFlag.Area;
  const auraQueryKw = KeywordFlag.Aura;
  const baseAuraEffectPct =
    playerDb.sum('INC', 'AuraEffect', auraQueryFlags, auraQueryKw) + (ctx.extraAuraEffectPct ?? 0);
  let selfOnlyAuraEffectPct = playerDb.sum(
    'INC',
    'AuraEffectOnSelf',
    auraQueryFlags,
    auraQueryKw,
  );
  const genericResEff = playerDb.sum('INC', 'ReservationEfficiency', auraQueryFlags, auraQueryKw);
  const globalManaResEff =
    playerDb.sum('INC', 'ManaReservationEfficiency', auraQueryFlags, auraQueryKw) + genericResEff;
  const globalLifeResEff =
    playerDb.sum('INC', 'LifeReservationEfficiency', auraQueryFlags, auraQueryKw) + genericResEff;
  playerDb.setEvalContext({
    ...savedPlayerCtx,
    skillTypes: {
      ...(savedPlayerCtx.skillTypes ?? {}),
      Curse: true,
      curse: true,
      Hex: true,
      hex: true,
      Mark: true,
      mark: true,
      Spell: true,
      spell: true,
    },
  });
  const baseCurseEffectPct =
    playerDb.sum('INC', 'CurseEffect', ModFlag.Spell, KeywordFlag.Curse) +
    enemyDb.sum('INC', 'CurseEffectOnSelf') +
    (ctx.extraCurseEffectPct ?? 0);
  const baseMarkEffectPct = baseCurseEffectPct + playerDb.sum('INC', 'MarkEffect');
  playerDb.setEvalContext(savedPlayerCtx);

  interface CandidateAura {
    def: GemDefinition;
    gemInst: GemInstance;
    effLevel: number;
    canonicalAuraName: string | null;
    isAura: boolean;
    isCurseOrMark: boolean;
    isHerald: boolean;
    isGolemBuff: boolean;
    isStanceBuff: boolean;
    isSpectralTigerBuff: boolean;
    isApproachingFlamesBuff: boolean;
    isEnemyOnlyAura: boolean;
    isMark: boolean;
    effQuality: number;
    groupCurseEffectInc: number;
    groupMarkEffectInc: number;
    groupCurseEffectMoreMult: number;
    groupHasBonechill: boolean;
    groupBonechillColdTakenInc: number;
    groupSkitterbotAilmentEffectInc: number;
    groupHasGenerosity: boolean;
    generosityEffectPct: number;
    groupHasArrogance: boolean;
    arroganceEffectPct: number;
    arroganceResMult: number;
    groupHasBlessing: boolean;
    blessingName?: string;
    blessingEffectPct: number;
    groupHasPrismGuardian: boolean;
    groupHasAtziriCommunion: boolean;
    localResEffPct: number;
    enlightenMult: number;
    extraSpiritReservation: number;
    slotName?: string;
    socketIndex: number;
    isAuraCurse: boolean;
  }

  const deduped = new Map<string, CandidateAura>();
  const nonGlobalPersistentExtraSpirit = new Map<string, number>();
  let hasCombustionGroup = false;
  let skitterbotAppliedBonechill = false;
  let nonSkitterBonechillFound = false;
  let nonSkitterBonechillHasChillingArea = false;
  let nonSkitterBonechillLevel = 0;
  let nonSkitterBonechillAilmentInc = 0;
  let mainGroupHasMaim = false;
  let secondaryGroupMaimBonus = 0;
  let hasFeedingFrenzyMinionGroup = false;
  let hasAnyStanceSkill = false;
  const skillExposureBase: Record<'Fire' | 'Cold' | 'Lightning', number> = {
    Fire: 0,
    Cold: 0,
    Lightning: 0,
  };
  const activePacts: Array<{
    key: 'Beidat' | 'Ghorr' | 'Ktash' | 'Lycia';
    name: string;
    effLevel: number;
    effQuality: number;
    groupCdrInc: number;
  }> = [];
  const resolvedMainIdx = build.skills.findIndex((g) => g.id === build.mainSkillGroupId);
  const mainGroupIndex = resolvedMainIdx >= 0 ? resolvedMainIdx : 0;
  if (build.game === 'poe1') {
    const mainDef = build.skills[mainGroupIndex]?.gems
      .filter((gem) => gem.enabled)
      .map((gem) => lookupGem('poe1', gem.gemId))
      .find((gem) => gem?.category === 'active');
    const mainTypes = new Set(mainDef?.skillTypes?.map((type) => type.toLowerCase()));
    const mainTags = new Set(mainDef?.tags.map((tag) => tag.toLowerCase()));
    const usedTemporaryMinionSkill = mainTags.has('minion') && mainTypes.has('duration') &&
      !['triggered', 'trapped', 'remotemined', 'summonstotem', 'permanentminion'].some((type) => mainTypes.has(type)) &&
      !mainTags.has('herald') && !mainTags.has('aura');
    if (usedTemporaryMinionSkill || playerDb.getEvalContext().conditions.UsedMinionSkillRecently) {
      playerDb.setCondition('UsedMinionSkillRecently', true);
      minionDb.setCondition('UsedMinionSkillRecently', true);
    }
  }
  // PoE 2 `Ice Bite I/II` GlobalEffect support buff:
  // Only applies when linked to an Attack/Warcry active skill (never spells like Orb of Storms / Ice Nova),
  // never stacks across multiple skill groups (keep single highest tier), and must NOT re-inject into
  // `playerDb` when already socketed on the main active skill group (where engine.ts already injects it
  // into `skillDb`, otherwise Attack skills like Ice Shot double-count +30% -> +60% DamageGainAsCold!).
  let poe2IceBiteOnMain = false;
  let poe2IceBiteBest: { def: GemDefinition; effLevel: number; tier: number } | null = null;
  const poe2PersistentSupFamilyBest = new Map<string, { def: GemDefinition; effLevel: number; tier: number }>();
  const poe2OnHitSupportBuffs = new Map<string, { mod: CompiledGemMod; source: string }>();
  const resolvePoe2PersistentSupFamily = (
    supNameL: string,
  ): { family: string; tier: number } | null => {
    for (const fam of ['precision', 'clarity', 'vitality', 'mysticism', 'herbalism', 'cannibalism'] as const) {
      if (supNameL === fam || supNameL === `${fam} i`) return { family: fam, tier: 1 };
      if (supNameL === `${fam} ii`) return { family: fam, tier: 2 };
    }
    return null;
  };

  const auraSkillGroups = [...build.skills];
  if (build.game === 'poe1') {
    for (const { slot, item } of equipped) {
      if (!slot.startsWith('Flask ') || !build.activeFlaskSlots?.[slot]) continue;
      for (const line of collectCleanItemLines(item)) {
        const grant = line.match(/^Grants Level (\d+) (.+?) Curse Aura during Effect$/i);
        if (!grant) continue;
        const curse = resolveGemFromPobRef('poe1', { nameSpec: grant[2]! });
        if (!curse) continue;
        auraSkillGroups.push({ id: `flask-curse-${slot}`, label: 'Flask Curse Aura', enabled: true, slot,
          gems: [{ instanceId: `flask-curse-${slot}`, gemId: curse.id, level: Number(grant[1]), quality: 0, enabled: true, fromItem: true }] });
      }
    }
  }
  for (let groupIdx = 0; groupIdx < auraSkillGroups.length; groupIdx++) {
    const group = auraSkillGroups[groupIdx]!;
    if (!group.enabled) continue;
    if (
      build.game === 'poe2' &&
      group.weaponSets &&
      !group.weaponSets.includes(build.activeWeaponSet)
    ) {
      continue;
    }
    if (build.game === 'poe1' && group.slot) {
      const isSwapSlot = group.slot === 'Weapon 1 Swap' || group.slot === 'Weapon 2 Swap';
      const isMainWeaponSlot = group.slot === 'Weapon 1' || group.slot === 'Weapon 2';
      if (build.activeWeaponSet === 1 && isSwapSlot) continue;
      if (build.activeWeaponSet === 2 && isMainWeaponSlot) continue;
    }

    const slotItem =
      group.slot && build.equipped[group.slot]
        ? build.items[build.equipped[group.slot]!]
        : undefined;
    const groupSocketedRules = slotItem
      ? parseSocketedGemBonuses([...slotItem.implicits, ...slotItem.explicits])
      : [];
    const socketColorByGem = new Map<string, string>();
    if (build.game === 'poe1' && slotItem) {
      let colors: string[] = slotItem.sockets?.toUpperCase().match(/[RGBWA]/g) ?? [];
      if (!slotItem.sockets) {
        const armour = slotItem.armourStats;
        const weapon = slotItem.weaponStats?.weaponType;
        const dominant = armour
          ? (armour.armour ?? 0) >= Math.max(armour.evasion ?? 0, armour.energyShield ?? 0) && (armour.armour ?? 0) > 0
            ? 'R' : (armour.evasion ?? 0) >= (armour.energyShield ?? 0) && (armour.evasion ?? 0) > 0 ? 'G' : (armour.energyShield ?? 0) > 0 ? 'B' : undefined
          : weapon ? /^(Wand|Staff)$/.test(weapon) ? 'B' : /^(Bow|Claw|Dagger)$/.test(weapon) ? 'G' : 'R' : undefined;
        if (dominant) colors = Array<string>(6).fill(dominant);
      }
      group.gems.filter((gem) => !gem.fromItem).forEach((gem, index) => {
        if (colors[index]) socketColorByGem.set(gem.instanceId, colors[index]!);
      });
    }
    const slotAuraInfo = inspectSlotItemAuraModifiers(slotItem);

    let groupEmpowerBonus = 0;
    let groupEnhanceQualityBonus = 0;
    const groupSupportedGemLevelByTag = new Map<string, number>();
    let groupAwakenedGenAuraLevelBonus = 0;
    let groupEnlightenMult = 1;
    let groupHasGenerosity = false;
    let generosityEffectPct = 0;
    let groupHasArrogance = false;
    let arroganceEffectPct = 0;
    let arroganceResMult = 1;
    let groupHasBlessing = false;
    let blessingName: string | undefined;
    let blessingEffectPct = 0;
    let groupCurseEffectInc = 0;
    let groupCurseEffectMoreMult = 1;
    let groupHasBonechill = false;
    let groupBonechillColdTakenInc = 0;
    let groupSkitterbotAilmentEffectInc = 0;
    let groupHasAtziriCommunion = false;
    let groupHasCombustion = false;
    let groupHasMaim = false;
    let groupHasFeedingFrenzy = false;
    let groupCdrInc = 0;

    const applySupportByName = (
      rawName: string,
      effLevel: number,
      effQuality: number,
      resolvedStats?: readonly string[],
    ) => {
      const lower = stripSupportSuffix(rawName);
      if (lower === 'empower' || lower === 'awakened empower') {
        groupEmpowerBonus += Math.max(0, effLevel - 1);
      } else if (lower === 'enhance' || lower === 'awakened enhance') {
        groupEnhanceQualityBonus += Math.max(0, effLevel - 1) * 8;
      } else if (lower === 'mark on hit') {
        // Official PoB1 Mark On Hit Support (`Data/Skills/sup_dex.lua`):
        // Lv1 = -30%, Lv10 = -26%, Lv20 = -21%, Lv21 = -20% INC CurseEffect + 0.25% per quality
        const basePenalty = -(31 - Math.ceil(effLevel / 2));
        const qualBonus = Math.trunc(Math.max(0, effQuality) * 0.25);
        groupCurseEffectInc += basePenalty + qualBonus;
      } else if (lower === 'hextouch' || lower === 'awakened hextouch') {
        // The curse-support variant applies 35% LESS curse effect (separate from duration).
        if (build.game === 'poe1') groupCurseEffectMoreMult *= 0.65;
      } else if (lower === 'blasphemy' || lower === 'awakened blasphemy') {
        const isAwk = lower === 'awakened blasphemy';
        const basePenalty = isAwk ? -(22 - Math.floor(effLevel / 2)) : -(25 - Math.floor(effLevel / 4));
        const qualBonus = Math.trunc(Math.max(0, effQuality) * 0.5);
        groupCurseEffectInc += basePenalty + qualBonus;
      } else if (lower === 'bonechill') {
        groupHasBonechill = true;
        // PoB1 Data/Skills/sup_int.lua:566-587: Bonechill grants (24 + effLevel)% increased Effect of Chill (Lv20 = 44%)
        groupBonechillColdTakenInc = Math.max(groupBonechillColdTakenInc, 24 + effLevel);
      } else if (lower === 'combustion') {
        groupHasCombustion = true;
      } else if (lower === 'maim') {
        groupHasMaim = true;
      } else if (lower === 'feeding frenzy') {
        groupHasFeedingFrenzy = true;
      } else if (lower === 'second wind') {
        groupCdrInc += Math.max(0, 5 + effLevel);
      } else if (lower === 'unbound ailments' || lower === 'awakened unbound ailments') {
        const isAwk = lower === 'awakened unbound ailments';
        groupSkitterbotAilmentEffectInc += (isAwk ? 55 + effLevel * 2 : 35 + effLevel) + Math.trunc(Math.max(0, effQuality) * 0.5);
      } else if (lower === 'enlighten' || lower === 'awakened enlighten') {
        groupEnlightenMult *= Math.max(0.5, 1 - Math.max(0, effLevel - 1) * 0.04);
      } else if (lower === 'generosity' || lower === 'awakened generosity') {
        groupHasGenerosity = true;
        const fromStats = resolvedStats ? extractAuraEffectFromStats(resolvedStats) : 0;
        const isAwakened = lower === 'awakened generosity';
        const fallback = isAwakened
          ? effLevel <= 6
            ? 39 + effLevel
            : 45 + Math.floor((effLevel - 6) / 2)
          : 19 + effLevel;
        generosityEffectPct += fromStats > 0 ? fromStats : fallback;
        if (isAwakened && effLevel >= 5) {
          groupAwakenedGenAuraLevelBonus += effLevel >= 10 ? 2 : 1;
        }
      } else if (lower === 'arrogance') {
        groupHasArrogance = true;
        // Official PoB1 sup_str.lua: Lv.1 = +120% (2.20x), Lv.20 = +101% (2.01x), Lv.21 = +100% (2.00x)
        arroganceResMult *= Math.max(1.86, 1 + (121 - effLevel) / 100);
        const fromStats = resolvedStats ? extractAuraEffectFromStats(resolvedStats) : 0;
        const baseEff = fromStats > 0 ? fromStats : Math.floor((effLevel + 19) / 2);
        const qualBonus = Math.trunc(Math.max(0, effQuality) * 0.25);
        arroganceEffectPct += baseEff + qualBonus;
      } else if (
        lower === 'eternal blessing' ||
        lower === 'divine blessing' ||
        lower === "guardian's blessing" ||
        lower === 'guardians blessing'
      ) {
        groupHasBlessing = true;
        blessingName = rawName;
        const fromStats = resolvedStats ? extractAuraEffectFromStats(resolvedStats) : 0;
        let baseEff = fromStats;
        if (baseEff === 0) {
          if (lower === 'eternal blessing') baseEff = Math.max(0, effLevel - 1);
          else if (lower === 'divine blessing') baseEff = 9 + effLevel;
          else baseEff = 7 + effLevel;
        }
        const qualBonus =
          lower === 'eternal blessing' ? Math.trunc(Math.max(0, effQuality) * 0.25) : 0;
        blessingEffectPct += baseEff + qualBonus;
      } else if (lower === "atziri's communion" || lower === 'atziris communion') {
        groupHasAtziriCommunion = true;
      }
    };

    // Item-granted supports in the skill group's slot
    for (const itemSup of slotAuraInfo.itemGrantedSupports) {
      applySupportByName(itemSup.name, itemSup.level, 0);
    }

    // Linked support gems in this skill group
    const poe2PersistentPlayerSupportMods: Array<{ def: GemDefinition; effLevel: number; effQuality: number }> = [];
    const poe2GroupSpiritSupportByFamily = new Map<string, { def: GemDefinition; spiritCost: number }>();
    for (const supInst of group.gems) {
      if (!supInst.enabled) continue;
      const supDef = lookupGem(build.game, supInst.gemId);
      if (!supDef || supDef.category !== 'support') continue;
      if (build.game === 'poe2') {
        const supSpirit = supInst.spiritReservationOverride ?? supDef.spiritReservation ?? 0;
        if (supSpirit > 0) {
          const famKey = stripSupportSuffix(supDef.name.en)
            .replace(/\s+(?:i|ii|iii|iv|v)$/i, '')
            .trim();
          const prevSup = poe2GroupSpiritSupportByFamily.get(famKey);
          if (!prevSup || supSpirit > prevSup.spiritCost) {
            poe2GroupSpiritSupportByFamily.set(famKey, { def: supDef, spiritCost: supSpirit });
          }
        }
      }
      const supBon = resolveGemBonuses(supDef, playerDb, groupSocketedRules);
      const effSupLevel = Math.min(40, Math.max(1, supInst.level + supBon.levelBonus));
      const effSupQuality = supInst.quality + supBon.qualityBonus;
      const supStats = resolveAuraLevelStats(supDef, effSupLevel);
      applySupportByName(supDef.name.en, effSupLevel, effSupQuality, supStats);
      if (build.game === 'poe2') {
        // Apply PoE 2 support-granted SupportedGemLevel / SupportedGemQuality (e.g. Dialla's Desire, Uhtred's Augury/Omen/Exodus, Elemental Mastery)
        if (supDef.compiledMods) {
          for (const cm of supDef.compiledMods) {
            if (cm.type !== 'BASE' || typeof cm.value !== 'number') continue;
            if (cm.name === 'SupportedGemLevel') {
              groupEmpowerBonus += cm.value;
            } else if (cm.name === 'SupportedGemQuality') {
              groupEnhanceQualityBonus += cm.value;
            } else if (cm.name.startsWith('SupportedGemLevel:')) {
              const reqTag = cm.name.slice('SupportedGemLevel:'.length).trim().toLowerCase();
              if (reqTag) {
                groupSupportedGemLevelByTag.set(
                  reqTag,
                  (groupSupportedGemLevelByTag.get(reqTag) ?? 0) + cm.value,
                );
              }
            }
          }
        }
        const supNameL = stripSupportSuffix(supDef.name.en);
        if (supNameL === 'fire exposure') {
          enemyDb.addMod({ name: 'FireExposure', type: 'BASE', value: 20, flags: 0, keywordFlags: 0, source: 'Support: Fire Exposure' });
        } else if (supNameL === 'cold exposure') {
          enemyDb.addMod({ name: 'ColdExposure', type: 'BASE', value: 20, flags: 0, keywordFlags: 0, source: 'Support: Cold Exposure' });
        } else if (supNameL === 'lightning exposure') {
          enemyDb.addMod({ name: 'LightningExposure', type: 'BASE', value: 20, flags: 0, keywordFlags: 0, source: 'Support: Lightning Exposure' });
        } else if (supNameL === 'potent exposure') {
          enemyDb.addMod({ name: 'ExposureEffect', type: 'INC', value: 20, flags: 0, keywordFlags: 0, source: 'Support: Potent Exposure' });
        }
        if (
          supNameL === 'blazing critical' ||
          supNameL === 'direstrike' ||
          supNameL === 'direstrike i' ||
          supNameL === 'direstrike ii'
        ) {
          const globalSupCmods = resolveAuraLevelCompiledMods(supDef, effSupLevel);
          if (globalSupCmods && globalSupCmods.length > 0) {
            const pMods = globalSupCmods.filter((m) => m.target === 'player');
            for (const mod of pMods) {
              // Multiple skills can grant the same named buff; only its
              // strongest value applies to the player (CalcPerform buffList).
              const family = supNameL;
              const key = JSON.stringify([family, mod.name, mod.type, mod.flags, mod.keywordFlags, mod.tags]);
              const previous = poe2OnHitSupportBuffs.get(key);
              if (!previous || Number(mod.value) > Number(previous.mod.value)) {
                poe2OnHitSupportBuffs.set(key, { mod, source: `Support Buff: ${supDef.name.en}` });
              }
            }
          }
        } else if (supNameL === 'ice bite' || supNameL === 'ice bite i' || supNameL === 'ice bite ii') {
          if (groupIdx === mainGroupIndex) {
            poe2IceBiteOnMain = true;
          } else {
            const groupHasAttackOrWarcry = group.gems.some((g) => {
              if (!g.enabled) return false;
              const gd = lookupGem('poe2', g.gemId);
              if (!gd || gd.category !== 'active') return false;
              return gd.tags.some((t) => /^(attack|warcry)$/i.test(t));
            });
            if (groupHasAttackOrWarcry) {
              const tier = supNameL === 'ice bite ii' ? 2 : 1;
              if (
                !poe2IceBiteBest ||
                tier > poe2IceBiteBest.tier ||
                (tier === poe2IceBiteBest.tier && effSupLevel > poe2IceBiteBest.effLevel)
              ) {
                poe2IceBiteBest = { def: supDef, effLevel: effSupLevel, tier };
              }
            }
          }
        } else if (resolvePoe2PersistentSupFamily(supNameL)) {
          poe2PersistentPlayerSupportMods.push({ def: supDef, effLevel: effSupLevel, effQuality: effSupQuality });
        }
      }
    }
    if (build.game === 'poe2' && poe2PersistentPlayerSupportMods.length > 0) {
      const groupHasPersistentActive = group.gems.some((g) => {
        if (!g.enabled) return false;
        const gd = lookupGem('poe2', g.gemId);
        if (!gd || gd.category !== 'active') return false;
        const tl = new Set(gd.tags.map((t) => t.toLowerCase()));
        return Boolean(gd.isAuraOrBuff || (gd.spiritReservation ?? 0) > 0 || tl.has('persistent') || tl.has('aura') || tl.has('herald'));
      });
      if (groupHasPersistentActive) {
        for (const ps of poe2PersistentPlayerSupportMods) {
          const fam = resolvePoe2PersistentSupFamily(stripSupportSuffix(ps.def.name.en));
          if (fam) {
            const prev = poe2PersistentSupFamilyBest.get(fam.family);
            if (!prev || fam.tier > prev.tier || (fam.tier === prev.tier && ps.effLevel > prev.effLevel)) {
              poe2PersistentSupFamilyBest.set(fam.family, { def: ps.def, effLevel: ps.effLevel, tier: fam.tier });
            }
          }
        }
      }
    }

    // Track PoE 1 group-level global support effects (Combustion, Bonechill, Maim, Feeding Frenzy, Bane curse penalty)
    if (build.game === 'poe1') {
      for (const gm of group.gems) {
        if (!gm.enabled) continue;
        const gd = lookupGem('poe1', gm.gemId);
        if (!gd || gd.category !== 'active') continue;
        const gn = gd.name.en.trim().toLowerCase();
        if (gn === 'bane' || gn === 'bane of condemnation') {
          // Upstream PoB1 act_int.lua: Bane & Bane of Condemnation apply -25% MORE Curse Effect (0.75x) to linked Hexes;
          // base Bane quality also grants +1% INC Curse Effect per 1% Q.
          groupCurseEffectMoreMult *= 0.75;
          if (gn === 'bane') {
            const gBon = resolveGemBonuses(gd, playerDb, groupSocketedRules);
            const effQ = Math.max(0, (gm.quality ?? 0) + gBon.qualityBonus + groupEnhanceQualityBonus);
            groupCurseEffectInc += effQ;
          }
          break;
        }
      }
      const groupActiveDefs = group.gems
        .filter((g) => g.enabled)
        .map((g) => lookupGem('poe1', g.gemId))
        .filter((d): d is GemDefinition => Boolean(d && d.category === 'active'));
      if (groupHasCombustion && groupActiveDefs.length > 0) {
        const groupHasEleFocus = group.gems.some((g) => {
          if (!g.enabled) return false;
          const sd = lookupGem('poe1', g.gemId);
          const sn = sd ? stripSupportSuffix(sd.name.en) : '';
          return sn === 'elemental focus' || sn === 'awakened elemental focus';
        });
        if (!groupHasEleFocus) {
          hasCombustionGroup = true;
        }
      }
      if (groupHasMaim && groupActiveDefs.length > 0) {
        if (groupIdx === mainGroupIndex) {
          mainGroupHasMaim = true;
        } else {
          secondaryGroupMaimBonus = Math.max(secondaryGroupMaimBonus, 10);
        }
      }
      if (
        groupHasFeedingFrenzy &&
        groupActiveDefs.some((d) => d.tags.some((t) => /^(minion|golem)$/i.test(t)))
      ) {
        hasFeedingFrenzyMinionGroup = true;
      }
      if (groupHasBonechill) {
        const groupHasEleFocusForChill = group.gems.some((g) => {
          if (!g.enabled) return false;
          const sd = lookupGem('poe1', g.gemId);
          const sn = sd ? stripSupportSuffix(sd.name.en) : '';
          return sn === 'elemental focus' || sn === 'awakened elemental focus';
        });
        // PoB1 CalcPerform.lua:1433: Bonechill applies to ANY enabled attack/spell/chilling skill unless CannotChill
        const nonSkitterActive = groupActiveDefs.find(
          (d) => d.name.en.trim().toLowerCase() !== 'summon skitterbots',
        );
        if (nonSkitterActive && !groupHasEleFocusForChill) {
          nonSkitterBonechillFound = true;
          nonSkitterBonechillLevel = Math.max(nonSkitterBonechillLevel, groupBonechillColdTakenInc);
          nonSkitterBonechillAilmentInc = Math.max(
            nonSkitterBonechillAilmentInc,
            groupSkitterbotAilmentEffectInc,
          );
          const hasAreaChill = groupActiveDefs.some((d) => {
            const n = d.name.en.trim().toLowerCase();
            return (
              n.includes('cold snap') ||
              n.includes('vortex') ||
              n.includes('creeping frost') ||
              n.includes('arctic armour') ||
              n.includes('wintertide')
            );
          });
          if (hasAreaChill) {
            nonSkitterBonechillHasChillingArea = true;
          }
        }
      }
    }

    // In PoE 2, MetaDeadeyeMarks (Called Shots) cannot apply multiple Marks simultaneously
    // (e.g. Sniper's Mark + Freezing Mark in the same group). Keep only the highest-level Mark
    // (tie-breaking to last-socketed) in a MetaDeadeyeMarks group.
    let poe2DeadeyeMetaWinnerGemId: string | null = null;
    if (build.game === 'poe2') {
      const hasMetaDeadeyeMarks = group.gems.some(
        (g) => g.enabled && /metadeadeyemarks/i.test(g.gemId),
      );
      if (hasMetaDeadeyeMarks) {
        const markGemsInGroup = group.gems
          .filter((g) => {
            if (!g.enabled) return false;
            const d = lookupGem('poe2', g.gemId);
            return Boolean(d && d.category === 'active' && d.tags.some((t) => t.toLowerCase() === 'mark'));
          });
        if (markGemsInGroup.length > 1) {
          let best = markGemsInGroup[0]!;
          for (let mi = 1; mi < markGemsInGroup.length; mi++) {
            const cur = markGemsInGroup[mi]!;
            if (cur.level >= best.level) {
              best = cur;
            }
          }
          poe2DeadeyeMetaWinnerGemId = best.gemId;
        }
      }
    }

    // Evaluate active auras / buffs / curses in this skill group
    const chayulaInstance = build.game === 'poe2' ? group.gems.find((gem) =>
      gem.enabled && lookupGem('poe2', gem.gemId)?.id === 'poe2_handofchayula') : undefined;
    const chayulaDefinition = chayulaInstance && lookupGem('poe2', chayulaInstance.gemId);
    let chayulaMarkEffect = 0;
    if (chayulaInstance && chayulaDefinition) {
      const bonus = resolveGemBonuses(chayulaDefinition, playerDb, groupSocketedRules);
      const level = Math.max(1, Math.min(40, chayulaInstance.level + bonus.levelBonus + groupEmpowerBonus));
      const quality = Math.max(0, chayulaInstance.quality + bonus.qualityBonus + groupEnhanceQualityBonus);
      // SupportHandOfChayulaPlayer: 20..39% MarkEffect, plus 0.5% per quality.
      chayulaMarkEffect = 20 + Math.floor((level - 1) / 2) + Math.trunc(quality * 0.5);
    }
    const groupHasBlasphemy = group.gems.some((gm) => {
      if (!gm.enabled) return false;
      const gd = lookupGem(build.game, gm.gemId);
      const ln = gd?.name.en.trim().toLowerCase() ?? '';
      return ln === 'blasphemy' || ln === 'awakened blasphemy' || ln === 'eldritch blasphemy';
    });
    if (build.game === 'poe2' && groupHasBlasphemy) {
      const instance = group.gems.find((gem) => gem.enabled && lookupGem('poe2', gem.gemId)?.id === 'poe2_blasphemy');
      const definition = instance && lookupGem('poe2', instance.gemId);
      if (instance && definition) {
        const bonus = resolveGemBonuses(definition, playerDb, groupSocketedRules);
        const level = Math.max(1, Math.min(40, instance.level + bonus.levelBonus + groupEmpowerBonus));
        // HiddenSupportBlasphemyPlayer applies MORE CurseEffect, not reduced effect.
        groupCurseEffectMoreMult *= 1 - (50 - Math.floor((level - 1) / 2)) / 100;
        groupCurseEffectInc += Math.max(0, instance.quality + bonus.qualityBonus + groupEnhanceQualityBonus);
      }
    }
    for (let gemIdx = 0; gemIdx < group.gems.length; gemIdx++) {
      const gemInst = group.gems[gemIdx]!;
      if (!gemInst.enabled) continue;
      if (poe2DeadeyeMetaWinnerGemId && gemInst.gemId !== poe2DeadeyeMetaWinnerGemId) {
        const maybeMark = lookupGem('poe2', gemInst.gemId);
        if (maybeMark && maybeMark.tags.some((t) => t.toLowerCase() === 'mark')) {
          continue;
        }
      }
      const rawDef = lookupGem(build.game, gemInst.gemId);
      if (!rawDef) continue;

      const subGems: Array<{ def: GemDefinition; fromVaalGem: boolean }> = [];
      if (build.game === 'poe1' && /^Vaal\s+/i.test(rawDef.name.en)) {
        // In PoB 1 SkillsTab/CalcSetup, Vaal aura/buff gems list Base skill as [1] (enableGlobal1, default ON)
        // and the temporary Vaal active skill as [2] (enableGlobal2, default OFF unless explicitly true).
        const vaalFirst = rawDef.name.en === 'Vaal Blight';
        if ((vaalFirst ? gemInst.enableGlobal2 : gemInst.enableGlobal1) !== false) {
          const baseName = rawDef.name.en
            .replace(/^Vaal\s+Impurity\s+of\s+/i, 'Purity of ')
            .replace(/^Vaal\s+/i, '')
            .trim();
          const slug = `poe1_${baseName.toLowerCase().replace(/[^a-z0-9]+/g, '')}`;
          const baseDef =
            lookupGem('poe1', slug) ??
            resolveGemFromPobRef('poe1', { nameSpec: baseName });
          if (baseDef && baseDef.id !== rawDef.id) {
            subGems.push({ def: baseDef, fromVaalGem: true });
          }
        }
        if (vaalFirst ? gemInst.enableGlobal1 !== false : gemInst.enableGlobal2 === true) {
          subGems.push({ def: rawDef, fromVaalGem: true });
        }
      } else {
        if (gemInst.enableGlobal1 === false) continue;
        subGems.push({ def: rawDef, fromVaalGem: false });
      }

      for (const { def, fromVaalGem } of subGems) {
        const tags = new Set(def.tags.map((t) => t.toLowerCase()));
        const lowerGemName = def.name.en.trim().toLowerCase();

        // PoE 1 Exposure utility skills & Pacts (even when not isGlobalBuff)
        if (build.game === 'poe1' && def.category === 'active') {
          const gemBonUtil = resolveGemBonuses(def, playerDb, groupSocketedRules);
          const utilLevel = Math.min(40, Math.max(1, gemInst.level + gemBonUtil.levelBonus + groupEmpowerBonus));
          const utilQual = Math.max(0, (gemInst.quality ?? 0) + gemBonUtil.qualityBonus + groupEnhanceQualityBonus);
          if (lowerGemName === 'wave of conviction') {
            const rawWoc = build.config.rawInputs?.waveOfConvictionExposureType;
            const wocEl: 'Fire' | 'Cold' | 'Lightning' =
              rawWoc === 'Cold' || rawWoc === 2
                ? 'Cold'
                : rawWoc === 'Lightning' || rawWoc === 3
                  ? 'Lightning'
                  : 'Fire';
            skillExposureBase[wocEl] = Math.max(skillExposureBase[wocEl], 15);
          } else if (lowerGemName === 'frost bomb') {
            skillExposureBase.Cold = Math.max(skillExposureBase.Cold, 15);
          } else if (lowerGemName === 'scorching ray') {
            skillExposureBase.Fire = Math.max(
              skillExposureBase.Fire,
              25 + Math.floor(utilQual * 0.25 + 1e-9),
            );
          } else if (lowerGemName === 'hydrosphere') {
            skillExposureBase.Cold = Math.max(skillExposureBase.Cold, 10);
            skillExposureBase.Lightning = Math.max(skillExposureBase.Lightning, 10);
          } else if (lowerGemName === 'pact of beidat') {
            activePacts.push({ key: 'Beidat', name: def.name.en, effLevel: utilLevel, effQuality: utilQual, groupCdrInc });
          } else if (lowerGemName === 'pact of ghorr') {
            activePacts.push({ key: 'Ghorr', name: def.name.en, effLevel: utilLevel, effQuality: utilQual, groupCdrInc });
          } else if (lowerGemName === "pact of k'tash" || lowerGemName === 'pact of ktash') {
            activePacts.push({ key: 'Ktash', name: def.name.en, effLevel: utilLevel, effQuality: utilQual, groupCdrInc });
          } else if (lowerGemName === 'pact of lycia') {
            activePacts.push({ key: 'Lycia', name: def.name.en, effLevel: utilLevel, effQuality: utilQual, groupCdrInc });
          }
          if (tags.has('stance')) {
            hasAnyStanceSkill = true;
          }
        }

        const canonicalAuraName =
          WATCHERS_EYE_AURA_BY_LOWER.get(lowerGemName) ?? null;
        const isMark = tags.has('mark');
        const isCurseOrMark = tags.has('curse') || isMark;
        const isHerald = tags.has('herald');
        const isGolemBuff =
          build.game === 'poe1' && tags.has('golem') && def.category === 'active';
        const isStanceBuff =
          build.game === 'poe1' && tags.has('stance') && !tags.has('aura');
        const isSpectralTigerBuff =
          build.game === 'poe1' && lowerGemName === 'summon spectral tiger';
        const isApproachingFlamesBuff =
          build.game === 'poe1' && lowerGemName === 'approaching flames';
        const isRighteousFireBuff =
          build.game === 'poe1' &&
          (lowerGemName === 'righteous fire' || lowerGemName === 'righteous fire of arcane devotion');
        const isSmiteBuff = build.game === 'poe1' && lowerGemName === 'smite';
        const isBloodRageBuff = build.game === 'poe1' && lowerGemName === 'blood rage';
        const isOfferingBuff = build.game === 'poe1' && def.skillTypes?.some((type) => type.toLowerCase() === 'offering');
        const isFlameSurgeBuff = build.game === 'poe1' && lowerGemName === 'flame surge';
        const isFlameWallBuff =
          build.game === 'poe2' &&
          lowerGemName === 'flame wall' &&
          Boolean(
            playerDb.getEvalContext().conditions.FlameWallAddedDamage ||
              build.config.rawInputs?.flameWallAddedDamage,
          );
        if (isFlameWallBuff) {
          playerDb.setCondition('FlameWallAddedDamage', true);
          playerDb.setCondition('FlameWallInfused', Boolean(build.config.rawInputs?.flameWallInfused));
        }
        const isArcaneCloakBuff =
          build.game === 'poe1' &&
          lowerGemName === 'arcane cloak' &&
          (Boolean(
            playerDb.getEvalContext().conditions.ArcaneCloakUsedRecently ||
              build.config.activeGuardSkill === 'ArcaneCloak',
          ) ||
            (build.config.activeGuardSkill !== 'MoltenShell' &&
              build.config.activeGuardSkill !== 'Steelskin' &&
              build.config.rawInputs?.arcaneCloakUsedRecentlyCheck !== false));
        // Upstream PoB 1 ConfigOptions.lua:263: `arcaneCloakUsedRecentlyCheck` defaults to false;
        // never auto-enable `ArcaneCloakUsedRecently` unless explicitly checked in Config!
        if (isArcaneCloakBuff && build.config.rawInputs?.arcaneCloakUsedRecentlyCheck === true) {
          playerDb.setCondition('ArcaneCloakUsedRecently', true);
        }
        const explicitSigilZero =
          build.config.rawInputs?.sigilOfPowerStages === 0 ||
          build.config.rawInputs?.sigilOfPowerStage === 0;
        const isSigilOfPowerBuff =
          lowerGemName === 'sigil of power' &&
          !explicitSigilZero &&
          (build.game === 'poe2' ||
            (playerDb.getEvalContext().multipliers.SigilOfPowerStage ?? 0) > 0 ||
            build.config.rawInputs?.sigilOfPowerStages === undefined);
        if (
          isSigilOfPowerBuff &&
          (hasStatSource(playerDb, 'Damage', 'MORE', 'Sigil of Power') ||
            hasStatSource(playerDb, 'LightningMin', 'BASE', 'Sigil of Power'))
        ) {
          continue;
        }
        if (
          isSigilOfPowerBuff &&
          (playerDb.getEvalContext().multipliers.SigilOfPowerStage ?? 0) <= 0
        ) {
          playerDb.setMultiplier('SigilOfPowerStage', 1);
        }
        if (isCurseOrMark) {
          const cleanCurseKey = def.name.en.replace(/[^A-Za-z]/g, '');
          if (cleanCurseKey) {
            playerDb.setCondition(`SelfCast${cleanCurseKey}`, true);
          }
        }
        const isElementalConfluxBuff =
          build.game === 'poe2' && lowerGemName === 'elemental conflux';
        const hasGlobalEffectCmod =
          build.game === 'poe2' &&
          def.category === 'active' &&
          Boolean(
            def.compiledMods?.some(
              (m) =>
                m.target === 'enemy' &&
                (m.name.endsWith('Exposure') ||
                  m.name === 'DamageTaken' ||
                  m.name === 'SelfCritChance' ||
                  m.name === 'SelfCritMultiplier'),
            ) ||
              def.compiledMods?.some(
                (m) =>
                  m.target === 'player' &&
                  (lowerGemName === 'charged staff' ||
                    lowerGemName === 'war banner' ||
                    lowerGemName === 'electrocuting arrow' ||
                    lowerGemName === 'voltaic mark' ||
                    lowerGemName === 'freezing mark' ||
                    lowerGemName === 'pain offering' ||
                    lowerGemName === 'soul offering' ||
                    (lowerGemName === 'demon form' && Boolean(playerDb.getEvalContext().conditions.DemonForm))),
              ) ||
              def.qualityCompiledMods?.some(
                (m) => m.target === 'player' && canonicalAuraName === null && !tags.has('aura') &&
                  (lowerGemName === 'electrocuting arrow' ||
                  (def.skillTypes ?? []).some((type) => ['Meta', 'Persistent'].includes(type))),
              ) ||
              def.compiledMods?.some((m) => m.target === 'minion' && lowerGemName === 'pain offering'),
          );
        const isAura =
          !isCurseOrMark &&
          !isHerald &&
          !isGolemBuff &&
          !isStanceBuff &&
          !isSpectralTigerBuff &&
          !isApproachingFlamesBuff &&
          !isRighteousFireBuff &&
          !isBloodRageBuff &&
          !isFlameWallBuff &&
          !isArcaneCloakBuff &&
          !isSigilOfPowerBuff &&
          !isElementalConfluxBuff &&
          !hasGlobalEffectCmod &&
          (isSmiteBuff || tags.has('aura') || (def.manaReservationPct ?? 0) > 0 || canonicalAuraName !== null);
        const isGlobalBuff =
          (build.game === 'poe1' && lowerGemName === 'vaal blight') ||
          (build.game === 'poe1' && tags.has('buff') &&
            Boolean(def.compiledMods?.some(mod => mod.target === 'player'))) ||
          Boolean(def.isAuraOrBuff) ||
          isOfferingBuff ||
          (build.game === 'poe1' && lowerGemName === 'thirst for blood') ||
          isHerald ||
          isGolemBuff ||
          isStanceBuff ||
          isSpectralTigerBuff ||
          isApproachingFlamesBuff ||
          isRighteousFireBuff ||
          isBloodRageBuff ||
          isFlameWallBuff ||
          isSmiteBuff ||
          isFlameSurgeBuff ||
          isArcaneCloakBuff ||
          isSigilOfPowerBuff ||
          isElementalConfluxBuff ||
          hasGlobalEffectCmod ||
          (def.category === 'active' && (isAura || isCurseOrMark || (def.spiritReservation ?? 0) > 0));
        if (!isGlobalBuff) {
          if (
            build.game === 'poe2' &&
            def.category === 'active' &&
            poe2GroupSpiritSupportByFamily.size > 0 &&
            (tags.has('persistent') || tags.has('companion'))
          ) {
            const activeIsFromItem = Boolean(gemInst.fromItem || group.slot);
            let extraSpirit = 0;
            for (const supEntry of poe2GroupSpiritSupportByFamily.values()) {
              if (canSupportActiveSkill(supEntry.def, def, { activeIsFromItem })) {
                extraSpirit += supEntry.spiritCost;
              }
            }
            if (extraSpirit > (nonGlobalPersistentExtraSpirit.get(def.id) ?? 0)) {
              nonGlobalPersistentExtraSpirit.set(def.id, extraSpirit);
            }
          }
          continue;
        }

        const isEnemyOnlyAura = canonicalAuraName === 'Pride';
        const defForBonus =
          fromVaalGem && !tags.has('vaal')
            ? { ...def, tags: [...def.tags, 'vaal'] }
            : def;
        const gemBon = resolveGemBonuses(defForBonus, playerDb, groupSocketedRules);
        const awakenedBonus = isAura && !isEnemyOnlyAura ? groupAwakenedGenAuraLevelBonus : 0;
        let groupTaggedLevelBonus = 0;
        for (const [reqTag, bonus] of groupSupportedGemLevelByTag.entries()) {
          if (tags.has(reqTag)) groupTaggedLevelBonus += bonus;
        }
        const effLevel = Math.min(
          40,
          Math.max(1, gemInst.level + gemBon.levelBonus + groupEmpowerBonus + groupTaggedLevelBonus + awakenedBonus),
        );
        const buffColor = def.color === 'green' ? 'G' : def.color === 'red' ? 'R' : def.color === 'blue' ? 'B' : undefined;
        const matchingSocketQuality = build.game === 'poe1' && (isBloodRageBuff || isOfferingBuff || isArcaneCloakBuff) && buffColor && socketColorByGem.get(gemInst.instanceId) === buffColor ? 10 : 0;
        const effQuality = Math.max(0, (gemInst.quality ?? 0) + gemBon.qualityBonus + groupEnhanceQualityBonus + matchingSocketQuality);

        let extraSpiritReservation = 0;
        if (build.game === 'poe2' && poe2GroupSpiritSupportByFamily.size > 0 && def.category === 'active') {
          const canReserveSpirit =
            (gemInst.spiritReservationOverride ?? def.spiritReservation ?? 0) > 0 ||
            tags.has('persistent') ||
            tags.has('aura') ||
            tags.has('herald') ||
            tags.has('companion') ||
            Boolean(def.minionBase);
          if (canReserveSpirit) {
            const activeIsFromItem = Boolean(gemInst.fromItem || group.slot);
            for (const supEntry of poe2GroupSpiritSupportByFamily.values()) {
              if (canSupportActiveSkill(supEntry.def, def, { activeIsFromItem })) {
                extraSpiritReservation += supEntry.spiritCost;
              }
            }
          }
        }

        const candidate: CandidateAura = {
          def,
          gemInst,
          effLevel,
          effQuality,
          canonicalAuraName,
          isAura,
          isCurseOrMark,
          isMark,
          isHerald,
          isGolemBuff,
          isStanceBuff,
          isSpectralTigerBuff,
          isApproachingFlamesBuff,
          isEnemyOnlyAura,
          groupCurseEffectInc,
          groupMarkEffectInc: isMark ? chayulaMarkEffect : 0,
          groupCurseEffectMoreMult,
          groupHasBonechill,
          groupBonechillColdTakenInc,
          groupSkitterbotAilmentEffectInc,
          groupHasGenerosity,
          generosityEffectPct,
          groupHasArrogance,
          arroganceEffectPct,
          arroganceResMult,
          groupHasBlessing,
          blessingName,
          blessingEffectPct,
          groupHasPrismGuardian: slotAuraInfo.reservesLifeInsteadOfMana,
          groupHasAtziriCommunion,
          localResEffPct: slotAuraInfo.localReservationEfficiencyPct,
          enlightenMult: groupEnlightenMult,
          extraSpiritReservation,
          slotName: group.slot,
          socketIndex: Math.min(gemIdx + 1, 8),
          isAuraCurse: groupHasBlasphemy || tags.has('aura'),
        };

        const prev = deduped.get(def.id);
        if (
          !prev ||
          candidate.effLevel > prev.effLevel ||
          (candidate.effLevel === prev.effLevel &&
            (candidate.enlightenMult < prev.enlightenMult ||
              (candidate.enlightenMult === prev.enlightenMult &&
                candidate.extraSpiritReservation > prev.extraSpiritReservation)))
        ) {
          deduped.set(def.id, candidate);
        }
      }
    }
  }

  // Default stance when a stance skill is enabled and neither stance is explicitly set
  if (
    build.game === 'poe1' &&
    hasAnyStanceSkill &&
    !playerDb.getEvalContext().conditions.BloodStance &&
    !playerDb.getEvalContext().conditions.SandStance
  ) {
    playerDb.setCondition('BloodStance', true);
    enemyDb.setCondition('BloodStance', true);
  }

  // Pre-Pass-1: populate Herald count (for Herald of the Hive & Purposeful Harbinger),
  // GolemBuffEffect (with PoE 3.28+ Liege of the Primordial stale-source guard),
  // Aspect of the Cat, Summon Spectral Tiger, Approaching Flames, and RF Arcane Devotion thresholds.
  const allCandidates = [...deduped.values()];
  const activeHeraldCountPre = allCandidates.filter((c) => c.isHerald).length;
  if (activeHeraldCountPre > 0) {
    playerDb.setMultiplier('Herald', activeHeraldCountPre);
    const phPerHerald = playerDb.sum('BASE', 'PurposefulHarbingerPerHerald');
    if (phPerHerald > 0) {
      selfOnlyAuraEffectPct += Math.min(40, phPerHerald * activeHeraldCountPre);
    }
  }

  const maxMana = ctx.maxMana ?? Math.round(playerDb.calcStat('Mana').total);
  const maxLife = ctx.maxLife ?? Math.round(playerDb.calcStat('Life').total);

  if (!playerDb.flag('ChaosInoculation') && (playerDb.getEvalContext().stats.LifeUnreserved ?? 0) <= 0) {
    playerDb.setStat('LifeUnreserved', Math.max(2, maxLife));
  }
  if ((playerDb.getEvalContext().stats.ManaUnreserved ?? 0) <= 0 && maxMana > 0) {
    playerDb.setStat('ManaUnreserved', maxMana);
  }
  if (build.game === 'poe1') {
    const lifeUnres = playerDb.getEvalContext().stats.LifeUnreserved ?? (playerDb.flag('ChaosInoculation') ? 1 : maxLife);
    playerDb.setCondition('StatThreshold:LifeUnreserved:2', !playerDb.flag('ChaosInoculation') && lifeUnres >= 2);
    playerDb.setCondition('StatThreshold:Mana:1', maxMana >= 1);
  }

  // Compute PoE 1 GolemBuffEffect filtering legacy ascendancyMods.ts Liege of the Primordial values on 3.28+
  const treeVerMatch = (build.tree?.treeVersion ?? '').match(/^(\d+)_(\d+)/);
  const treeMajor = treeVerMatch ? Number(treeVerMatch[1]) : 3;
  const treeMinor = treeVerMatch ? Number(treeVerMatch[2]) : 28;
  let poe1GolemBuffEffectPct = 0;
  let seenLiegeLegacy = false;
  for (const s of playerDb.calcStat('GolemBuffEffect').sources) {
    if (s.type !== 'INC' || typeof s.value !== 'number') continue;
    if (s.source === 'Ascendancy: Liege of the Primordial') {
      if (!seenLiegeLegacy) {
        seenLiegeLegacy = true;
        if (treeMajor === 3 && treeMinor === 27) poe1GolemBuffEffectPct += 50;
        else if (treeMajor < 3 || (treeMajor === 3 && treeMinor <= 26)) poe1GolemBuffEffectPct += 100;
      }
      continue;
    }
    poe1GolemBuffEffectPct += s.value;
  }

  // Aspect of the Cat & Replica Farrul's Fur Onslaught
  if (
    build.game === 'poe1' &&
    allCandidates.some((c) => c.def.name.en.trim().toLowerCase() === 'aspect of the cat')
  ) {
    const raw = build.config.rawInputs;
    const stealth = Boolean(raw?.aspectOfTheCatCatsStealth);
    const agility =
      raw?.aspectOfTheCatCatsAgility !== undefined ? Boolean(raw.aspectOfTheCatCatsAgility) : !stealth;
    playerDb.setCondition('CatsAgilityActive', agility);
    playerDb.setCondition('CatsStealthActive', stealth);
    if (
      agility &&
      hasReplicaFarrulOnslaught &&
      !hasStatSource(playerDb, 'MovementSpeed', 'INC', 'Onslaught')
    ) {
      const onslaughtEffMult = Math.max(0, 1 + playerDb.sum('INC', 'OnslaughtEffect') / 100);
      const onslaughtVal = Math.floor(20 * onslaughtEffMult + 1e-9);
      if (onslaughtVal > 0) {
        playerDb.addMod(mkMod('Speed', 'INC', onslaughtVal, "Replica Farrul's Fur (Onslaught)", ModFlag.Attack));
        playerDb.addMod(mkMod('Speed', 'INC', onslaughtVal, "Replica Farrul's Fur (Onslaught)", ModFlag.Spell));
        playerDb.addMod(mkMod('MovementSpeed', 'INC', onslaughtVal, "Replica Farrul's Fur (Onslaught)"));
        playerDb.setCondition('Onslaught', true);
      }
    }
  }

  // Soul Eater (Coiling Whisper / Headhunter / config multiplierSoulEater: +5% Attack & Cast Speed per stack, max 45)
  if (
    build.game === 'poe1' &&
    typeof build.config.rawInputs?.multiplierSoulEater === 'number' &&
    build.config.rawInputs.multiplierSoulEater > 0 &&
    !hasStatSource(playerDb, 'Speed', 'INC', 'Soul Eater')
  ) {
    const seStacks = Math.min(45, Math.max(0, Math.floor(build.config.rawInputs.multiplierSoulEater)));
    if (seStacks > 0) {
      const seSrc = `Soul Eater (${seStacks} stacks)`;
      playerDb.addMod(mkMod('Speed', 'INC', seStacks * 5, seSrc, ModFlag.Attack));
      playerDb.addMod(mkMod('Speed', 'INC', seStacks * 5, seSrc, ModFlag.Spell));
    }
  }

  // Inject deduplicated PoE 2 Ice Bite & persistent support buffs (one highest-tier entry per family;
  // skip Ice Bite when already socketed on the main active skill group so engine.ts never double-counts it).
  if (build.game === 'poe2') {
    for (const { mod, source } of poe2OnHitSupportBuffs.values()) {
      injectCompiledGemMods(playerDb, enemyDb, minionDb, [mod], source, { game: 'poe2' });
    }
    if (poe2IceBiteBest && !poe2IceBiteOnMain) {
      const globalSupCmods = resolveAuraLevelCompiledMods(poe2IceBiteBest.def, poe2IceBiteBest.effLevel);
      if (globalSupCmods && globalSupCmods.length > 0) {
        const pMods = globalSupCmods.filter((m) => m.target === 'player');
        if (pMods.length > 0) {
          injectCompiledGemMods(playerDb, enemyDb, minionDb, pMods, `Support Buff: ${poe2IceBiteBest.def.name.en}`, {
            game: 'poe2',
          });
        }
      }
    }
    for (const best of poe2PersistentSupFamilyBest.values()) {
      const cmods = resolveAuraLevelCompiledMods(best.def, best.effLevel);
      if (cmods && cmods.length > 0) {
        const pMods = cmods.filter((m) => m.target === 'player');
        if (pMods.length > 0) {
          injectCompiledGemMods(playerDb, enemyDb, minionDb, pMods, `Support Buff: ${best.def.name.en}`, {
            game: 'poe2',
          });
        }
      }
    }
  }

  // Summon Spectral Tiger stack count & tree/item trigger synthesis (Huntleader node 35011 / Farrul's Chase)
  if (build.game === 'poe1') {
    const hasTigerCandidate = allCandidates.some((c) => c.isSpectralTigerBuff);
    const hasTigerFromTreeOrItem =
      !hasTigerCandidate &&
      (build.tree.allocatedNodeIds.includes(35011) ||
        getActiveEquippedItemsSimple(build).some(({ item }) =>
          collectCleanItemLines(item).some((l) => /Triggers?\s+Level\s+\d+\s+Summon\s+Spectral\s+Tiger/i.test(l)),
        ));
    if (hasTigerCandidate || hasTigerFromTreeOrItem) {
      const tigerCount =
        typeof build.config.rawInputs?.multiplierSpectralTigerCount === 'number'
          ? build.config.rawInputs.multiplierSpectralTigerCount
          : 5;
      playerDb.setMultiplier('SpectralTigerCount', Math.max(0, tigerCount));
      if (hasTigerFromTreeOrItem && tigerCount > 0) {
        const tigerSrc = `Skill: Summon Spectral Tiger (${tigerCount} tigers)`;
        playerDb.addMod(mkMod('Speed', 'INC', 7 * tigerCount, tigerSrc, ModFlag.Attack));
        playerDb.addMod(mkMod('Speed', 'INC', 7 * tigerCount, tigerSrc, ModFlag.Spell));
        playerDb.addMod(mkMod('CritChance', 'INC', 25 * tigerCount, tigerSrc));
      }
    }
  }

  // Approaching Flames (Annihilation's Approach boots) -> Adrenaline
  if (
    build.game === 'poe1' &&
    allCandidates.some((c) => c.isApproachingFlamesBuff) &&
    hasAnnihilationsApproachAdrenaline &&
    !hasStatSource(playerDb, 'Damage', 'INC', 'Adrenaline')
  ) {
    const src = "Annihilation's Approach (Adrenaline)";
    playerDb.addMod(mkMod('Damage', 'INC', 100, src));
    playerDb.addMod(mkMod('Speed', 'INC', 25, src, ModFlag.Attack));
    playerDb.addMod(mkMod('Speed', 'INC', 25, src, ModFlag.Spell));
    playerDb.addMod(mkMod('MovementSpeed', 'INC', 25, src));
    playerDb.addMod(mkMod('PhysDamageReduction', 'BASE', 10, src));
    playerDb.setCondition('Adrenaline', true);
  }

  const activeAurasAffectingPlayer = new Set<string>();
  const activeAurasAffectingMinions = new Set<string>();
  const activeAurasAll = new Set<string>();
  const auras: EvaluatedAuraEntry[] = [];
  const manaReservations: AuraReservationEntry[] = [];
  const lifeReservations: AuraReservationEntry[] = [];
  let totalManaReservedPct = 0;
  let totalManaReservedFlat = 0;
  let totalLifeReservedPct = 0;
  let totalLifeReservedFlat = 0;
  let totalSpiritReserved = 0;

  let appliedHexCount = 0;
  let appliedMarkCount = 0;
  const appliedCurseNamesLower = new Set<string>();

  // Upstream PoB 1 Data.lua:328-355 & CalcPerform.lua:601-631 exact curse priority (higher wins).
  const POB1_CURSE_BASE_PRIORITY: Record<string, number> = {
    'temporal chains': 1,
    enfeeble: 2,
    vulnerability: 3,
    'elemental weakness': 4,
    flammability: 5,
    frostbite: 6,
    conductivity: 7,
    despair: 8,
    punishment: 9,
    "warlord's mark": 10,
    "assassin's mark": 11,
    "sniper's mark": 12,
    "poacher's mark": 13,
  };
  const POB1_CURSE_SLOT_PRIORITY: Record<string, number> = {
    'Weapon 1': 1000,
    Amulet: 2000,
    Helmet: 3000,
    'Weapon 2': 4000,
    'Body Armour': 5000,
    Gloves: 6000,
    Boots: 7000,
    'Ring 1': 8000,
    'Ring 2': 9000,
    'Ring 3': 10000,
  };
  const determineCursePriority = (cand: CandidateAura): number => {
    const nm = cand.def.name.en.trim().toLowerCase();
    if (build.game === 'poe1') {
      const basePrio = POB1_CURSE_BASE_PRIORITY[nm] ?? 0;
      const socketPrio = cand.socketIndex * 100;
      const cleanSlot = (cand.slotName ?? '').replace(/ \(Swap\)$/i, '');
      const slotPrio = POB1_CURSE_SLOT_PRIORITY[cleanSlot] ?? 0;
      const sourcePrio = cand.isAuraCurse ? 20000 : 0;
      return basePrio + socketPrio + slotPrio + sourcePrio;
    }
    if (cand.isMark) return 100;
    if (
      nm === 'elemental weakness' ||
      nm === 'conductivity' ||
      nm === 'flammability' ||
      nm === 'frostbite' ||
      nm === 'despair' ||
      nm === 'vulnerability' ||
      nm === 'punishment'
    ) {
      return 50;
    }
    return 10;
  };
  const rawNonCurseCandidates = allCandidates.filter((c) => !c.isCurseOrMark);
  // Deduplicate Sigil of Power candidates (e.g. Chiming Staff item-granted + gem slot in PoE 2):
  // keep only the single highest-level Sigil of Power so its MORE Spell Damage is never double-counted.
  let bestSigilIdx = -1;
  let bestSigilLv = -1;
  for (let i = 0; i < rawNonCurseCandidates.length; i++) {
    const c = rawNonCurseCandidates[i]!;
    if (c.def.name.en.trim().toLowerCase() === 'sigil of power') {
      if (c.effLevel > bestSigilLv) {
        bestSigilLv = c.effLevel;
        bestSigilIdx = i;
      }
    }
  }
  const nonCurseCandidates = rawNonCurseCandidates.filter(
    (c, idx) => c.def.name.en.trim().toLowerCase() !== 'sigil of power' || idx === bestSigilIdx,
  );
  const curseCandidates = allCandidates
    .filter((c) => c.isCurseOrMark)
    .sort((a, b) => determineCursePriority(b) - determineCursePriority(a));

  let curseLimit = 1;

  const evaluateCandidate = (cand: CandidateAura) => {
    const {
      def,
      gemInst,
      effLevel,
      effQuality,
      isAura,
      isCurseOrMark,
      isMark,
      isHerald,
      isGolemBuff,
      isEnemyOnlyAura,
    } = cand;
    const lowerAuraName = def.name.en.trim().toLowerCase();

    // Sublime Vision: Aura Skills other than <X> are Disabled (applies strictly to gems with the `aura` tag,
    // never disabling Arctic Armour / Tempest Shield / Petrified Blood / Heralds / Aspects / Stances,
    // and permitting Vaal <X> alongside base <X>).
    const gemHasAuraTag = def.tags.some((t) => t.toLowerCase() === 'aura');
    if (
      sublimeOnlyAuraLower &&
      gemHasAuraTag &&
      !isCurseOrMark &&
      !isHerald &&
      lowerAuraName !== sublimeOnlyAuraLower &&
      lowerAuraName !== `vaal ${sublimeOnlyAuraLower}`
    ) {
      return;
    }

    if (isCurseOrMark) {
      const lowerCurseMark = lowerAuraName;
      // PoE 2 Freezing Mark / Voltaic Mark grant a 10s player buff on activation; Pounce (Predator's Mark) stacks with utility marks
      const isPoe2SecondaryMarkBuff =
        build.game === 'poe2' &&
        (lowerCurseMark === 'freezing mark' ||
          lowerCurseMark === 'voltaic mark' ||
          lowerCurseMark === 'pounce');
      if (isMark) {
        if (appliedMarkCount >= 1 && !isPoe2SecondaryMarkBuff) return;
        if (!isPoe2SecondaryMarkBuff) appliedMarkCount++;
      } else {
        if (appliedHexCount >= curseLimit) return;
        appliedHexCount++;
      }
      appliedCurseNamesLower.add(lowerCurseMark);
      if (build.game === 'poe2' && lowerCurseMark === 'pounce') {
        const capVal = 45 + Math.floor(Math.max(0, effQuality) * 0.75);
        const perVal = 3 + Math.max(0, effQuality) * 0.05;
        // Upstream PoB 2 CalcPerform.lua:1352-1356 (`Multiplier:MinionPresenceCount`):
        // Sum active minion limits across enabled non-Pounce minion skills (`WolfLimit` on Pounce itself is 0).
        let rawMinions: number;
        if (typeof build.config.rawInputs?.multiplierMinionsInPresence === 'number') {
          rawMinions = build.config.rawInputs.multiplierMinionsInPresence;
        } else if (typeof build.config.rawInputs?.multiplierSummonedMinion === 'number') {
          rawMinions = build.config.rawInputs.multiplierSummonedMinion;
        } else {
          const limitByKind = new Map<string, number>();
          for (const grp of build.skills) {
            if (!grp.enabled) continue;
            if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) {
              continue;
            }
            for (const gm of grp.gems) {
              if (!gm.enabled) continue;
              const gd = lookupGem('poe2', gm.gemId);
              if (!gd) continue;
              const gn = gd.name.en.trim().toLowerCase();
              if (gn === 'pounce' || gn === 'summon wolf') continue;
              if (gn.includes('living lightning')) {
                limitByKind.set('living_lightning', Math.max(limitByKind.get('living_lightning') ?? 0, 8));
              } else if (gn.includes('cackling companions')) {
                limitByKind.set('hyena', Math.max(limitByKind.get('hyena') ?? 0, 8));
              } else if (gn.includes('wolf pack')) {
                limitByKind.set('wolf_pack', Math.max(limitByKind.get('wolf_pack') ?? 0, 4));
              } else if (gn.includes('ancestral spirits')) {
                limitByKind.set('ancestral_spirits', Math.max(limitByKind.get('ancestral_spirits') ?? 0, 2));
              } else if (gn.includes('raging spirits')) {
                limitByKind.set('srs', Math.max(limitByKind.get('srs') ?? 0, 10));
              } else if (gn.includes('unearth')) {
                limitByKind.set('unearth', Math.max(limitByKind.get('unearth') ?? 0, 12));
              } else if (gn.includes('raise zombie')) {
                limitByKind.set('zombie', Math.max(limitByKind.get('zombie') ?? 0, 6));
              } else if (
                gn.includes('skeletal') ||
                gn.includes('skeleton') ||
                gn.includes('spectre') ||
                gn.includes('arsonist') ||
                gn.includes('sniper') ||
                gn.includes('reaver') ||
                gn.includes('brute') ||
                gn.includes('cleric') ||
                gn.includes('frost mage') ||
                gn.includes('storm mage')
              ) {
                const cnt = typeof gm.count === 'number' && gm.count > 0 ? gm.count : 4;
                limitByKind.set(gn, Math.max(limitByKind.get(gn) ?? 0, cnt));
              } else if (
                gn.includes('companion') ||
                gn.includes('tame beast') ||
                gn.includes('rhoa mount') ||
                gd.tags.some((t) => t.toLowerCase() === 'companion')
              ) {
                limitByKind.set('companion', Math.max(limitByKind.get('companion') ?? 0, 1));
              }
            }
          }
          rawMinions = 0;
          for (const v of limitByKind.values()) rawMinions += v;
        }
        const markEffInc =
          baseMarkEffectPct + cand.groupCurseEffectInc + playerDb.sum('INC', 'MarkEffect');
        const rawPredTaken = Math.min(capVal, Math.floor(rawMinions * perVal + 1e-9));
        const scaledPredTaken = Math.floor(rawPredTaken * Math.max(0, 1 + markEffInc / 100) + 1e-9);
        if (scaledPredTaken > 0) {
          enemyDb.addMod({
            name: 'DamageTaken',
            type: 'INC',
            value: scaledPredTaken,
            flags: 0,
            keywordFlags: 0,
            source: `Predator's Mark (Pounce Q${effQuality})`,
          });
        }
        enemyDb.setCondition('Marked', true);
        playerDb.setCondition('EnemyMarked', true);
        return;
      }
      enemyDb.setCondition('Cursed', true);
      playerDb.setCondition('EnemyCursed', true);
      if (isMark) {
        enemyDb.setCondition('Marked', true);
        playerDb.setCondition('EnemyMarked', true);
      }
    }
    const rawStats = resolveAuraLevelStats(def, effLevel);
    const baseCompiledMods = resolveAuraLevelCompiledMods(def, effLevel);
    let qualCurseEffInc = 0;
    let qualGolemBuffEffInc = 0;
    let qualArcaneCloakBuffEffInc = 0;
    let qualOfferingBuffEffInc = 0;
    const isOfferingBuff = build.game === 'poe1' && Boolean(def.skillTypes?.some((type) => type.toLowerCase() === 'offering'));
    const isArcaneCloakCand = build.game === 'poe1' && lowerAuraName === 'arcane cloak';
    const scaledQualityMods =
      effQuality > 0 && def.qualityCompiledMods
        ? def.qualityCompiledMods
            .map((qm) => {
              if (isOfferingBuff && qm.name === 'BuffEffect' && qm.type === 'INC' && typeof qm.value === 'number') {
                qualOfferingBuffEffInc += qm.value * effQuality;
                return null;
              }
              if (qm.name === 'CurseEffect' && qm.type === 'INC' && typeof qm.value === 'number') {
                qualCurseEffInc += Math.trunc(qm.value * effQuality + Math.sign(qm.value) * 1e-9);
                return null;
              }
              if (isGolemBuff && qm.name === 'BuffEffect' && qm.type === 'INC' && typeof qm.value === 'number') {
                qualGolemBuffEffInc += Math.trunc(qm.value * effQuality + Math.sign(qm.value) * 1e-9);
                return null;
              }
              if (isArcaneCloakCand && qm.name === 'BuffEffect' && qm.type === 'INC' && typeof qm.value === 'number') {
                qualArcaneCloakBuffEffInc += Math.trunc(qm.value * effQuality + Math.sign(qm.value) * 1e-9);
                return null;
              }
              if (typeof qm.value === 'number') {
                const v = Math.trunc(qm.value * effQuality + Math.sign(qm.value) * 1e-9);
                return v !== 0 ? { ...qm, value: v } : null;
              }
              return qm;
            })
            .filter((m): m is NonNullable<typeof m> => m !== null)
        : [];
    // PoE 2 Hex gems (`Despair`, `Elemental Weakness`, `Vulnerability`, `Temporal Chains`, `Enfeeble`,
    // `Flammability`, `Frostbite`, `Conductivity`) grant `+0.5%` increased Curse Effect per 1% Quality
    // in upstream PoB2 (`act_int.lua` `qualityStats = { { "curse_effect_+%", 0.5 } }`), even when `qcm`
    // is omitted from compact `poe2-gems.json`.
    if (build.game === 'poe2' && isCurseOrMark && !isMark && effQuality > 0 && qualCurseEffInc === 0) {
      qualCurseEffInc += Math.trunc(effQuality * 0.5 + 1e-9);
    }
    if (build.game === 'poe2' && def.id === 'poe2_archmage' && playerDb.flag('GemlingQuality')) {
      // ArchmagePlayer.altQualityStats: truncate the quality stat before its
      // per-100-Mana scaling, just like CalcTools.buildSkillInstanceStats.
      const tags = def.compiledMods?.find((mod) => mod.name === 'DamageGainAsLightning')?.tags;
      const extraGain = Math.trunc(effQuality * 0.05 + 1e-9);
      if (extraGain > 0) scaledQualityMods.push({ name: 'DamageGainAsLightning', type: 'BASE',
        value: extraGain, target: 'player', flags: 0, keywordFlags: 0, tags });
      if (effQuality > 0) scaledQualityMods.push({ name: 'ManaCostNoMult', type: 'BASE',
        value: effQuality * 0.1, target: 'player', flags: 0, keywordFlags: 0, tags });
    }
    const rawCombinedMods =
      baseCompiledMods && baseCompiledMods.length > 0
        ? [...baseCompiledMods, ...scaledQualityMods]
        : scaledQualityMods.length > 0
          ? scaledQualityMods
          : undefined;
    let compiledMods =
      rawCombinedMods && lowerAuraName === 'sigil of power'
        ? rawCombinedMods.filter((m, idx, arr) => {
            const sig = `${m.name}|${m.type}|${m.value}|${m.flags ?? 0}|${m.keywordFlags ?? 0}|${m.target ?? ''}|${JSON.stringify(m.tags ?? [])}`;
            return (
              arr.findIndex(
                (x) =>
                  `${x.name}|${x.type}|${x.value}|${x.flags ?? 0}|${x.keywordFlags ?? 0}|${x.target ?? ''}|${JSON.stringify(x.tags ?? [])}` ===
                  sig,
              ) === idx
            );
          })
        : rawCombinedMods;
    if (build.game === 'poe2' && lowerAuraName === 'charged staff' && compiledMods) {
      const group = build.skills.find((group) => group.gems.includes(gemInst));
      let linkedEffect = 0;
      for (const support of group?.gems ?? []) {
        if (!support.enabled) continue;
        const supportDef = lookupGem(build.game, support.gemId);
        if (supportDef?.category !== 'support') continue;
        for (const mod of resolveAuraLevelCompiledMods(supportDef, support.level) ?? []) {
          if (mod.name === 'Multiplier:ConsumedPowerChargeEffect' && mod.type === 'BASE' && typeof mod.value === 'number') {
            linkedEffect += mod.value;
          }
        }
      }
      const consumedEffect = Math.max(0, 1 + (linkedEffect + playerDb.sum('INC', 'ConsumedPowerChargeEffect') +
        playerDb.sum('BASE', 'Multiplier:ConsumedPowerChargeEffect')) / 100);
      compiledMods = compiledMods.map((mod) => typeof mod.value === 'number' &&
        mod.tags?.some((tag) => tag.type === 'Multiplier' && tag.var === 'RemovablePowerCharge')
        ? { ...mod, value: mod.value * consumedEffect } : mod);
    }
    const sourceLabel = `Aura/Buff: ${def.name.en}${effLevel !== gemInst.level ? ` (Lv.${effLevel})` : ''}`;
    if (build.game === 'poe1' && lowerAuraName === 'aspect of the avian') {
      const effect = Math.max(0, 1 + playerDb.sum('INC', 'AspectOfTheAvianBuffEffect') / 100);
      compiledMods = compiledMods?.map((mod) => typeof mod.value === 'number'
        ? { ...mod, value: mod.value * effect } : mod);
      for (const db of [playerDb, minionDb]) {
        db.setCondition('AviansMightActive', Boolean(build.config.rawInputs?.aspectOfTheAvianAviansMight));
        db.setCondition('AviansFlightActive', Boolean(build.config.rawInputs?.aspectOfTheAvianAviansFlight));
      }
      if (playerDb.flag('AspectOfTheAvianBuffsAffectAllies') && compiledMods) {
        injectCompiledGemMods(playerDb, enemyDb, minionDb, compiledMods.filter((mod) => mod.target === 'player')
          .map((mod) => ({ ...mod, target: 'minion' as const })), `${sourceLabel} (Nearby allies)`, { game: build.game });
      }
    }
    const parsedBaseMods =
      compiledMods && compiledMods.length > 0 ? [] : parseModLines(rawStats, sourceLabel);

    // PoE 1 Flame Surge (3.25+): creates Burning Ground dealing 30% of Ignite DPS (unscalable global buff)
    if (build.game === 'poe1' && lowerAuraName === 'flame surge') {
      enemyDb.addMod({
        name: 'IgniteDpsAsBurningGround',
        type: 'MAX',
        value: 30,
        flags: 0,
        keywordFlags: 0,
        source: sourceLabel,
      });
    }
    // PoE 1 Alchemist's Mark: Caustic Ground (% of single Poison DPS) & Burning Ground (% of Ignite DPS)
    if (build.game === 'poe1' && lowerAuraName === "alchemist's mark") {
      const clampedLv = Math.min(40, Math.max(1, effLevel));
      const baseCausticPct = 59 + clampedLv;
      const baseBurningPct =
        clampedLv >= 36 ? 31 : clampedLv >= 30 ? 30 : 20 + Math.floor(clampedLv / 3);
      const effectiveMarkQualInc =
        qualCurseEffInc !== 0 ? qualCurseEffInc : Math.trunc(Math.max(0, effQuality) * 0.5);
      const totalMarkEffInc =
        baseMarkEffectPct +
        cand.groupCurseEffectInc +
        effectiveMarkQualInc +
        (perSkillEffectPct.get("alchemist's mark") ?? 0);
      const markEffMult = Math.max(0, 1 + totalMarkEffInc / 100);
      const causticPct = Math.floor(baseCausticPct * markEffMult + 1e-9);
      const burningPct = Math.floor(baseBurningPct * markEffMult + 1e-9);
      if (causticPct > 0) {
        enemyDb.addMod({
          name: 'PoisonDpsAsCausticGround',
          type: 'MAX',
          value: causticPct,
          flags: 0,
          keywordFlags: 0,
          source: sourceLabel,
        });
      }
      if (burningPct > 0) {
        enemyDb.addMod({
          name: 'IgniteDpsAsBurningGround',
          type: 'MAX',
          value: burningPct,
          flags: 0,
          keywordFlags: 0,
          source: sourceLabel,
        });
      }
    }
    // PoE 2 Elemental Conflux (act_int.lua:5652, ConfigOptions.lua:401-419): Average divides by 3 (`invert = true`)
    if (build.game === 'poe2' && lowerAuraName === 'elemental conflux') {
      const clampedLv = Math.min(40, Math.max(1, effLevel));
      const lvBase =
        clampedLv <= 30 ? 39 + clampedLv : 69 + Math.floor((clampedLv - 30) / 2);
      const qualMore = Math.trunc(Math.max(0, effQuality) * 0.5);
      const fullMore = lvBase + qualMore;
      const confluxMode = Number(build.config.rawInputs?.elementalConfluxElement ?? 1);
      if (confluxMode === 2) {
        playerDb.addMod({ name: 'LightningDamage', type: 'MORE', value: fullMore, flags: 0, keywordFlags: 0, source: sourceLabel });
      } else if (confluxMode === 3) {
        playerDb.addMod({ name: 'ColdDamage', type: 'MORE', value: fullMore, flags: 0, keywordFlags: 0, source: sourceLabel });
      } else if (confluxMode === 4) {
        playerDb.addMod({ name: 'FireDamage', type: 'MORE', value: fullMore, flags: 0, keywordFlags: 0, source: sourceLabel });
      } else {
        const avgMore = Math.round((fullMore / 3) * 100) / 100;
        playerDb.addMod({ name: 'LightningDamage', type: 'MORE', value: avgMore, flags: 0, keywordFlags: 0, source: sourceLabel });
        playerDb.addMod({ name: 'ColdDamage', type: 'MORE', value: avgMore, flags: 0, keywordFlags: 0, source: sourceLabel });
        playerDb.addMod({ name: 'FireDamage', type: 'MORE', value: avgMore, flags: 0, keywordFlags: 0, source: sourceLabel });
      }
    }
    if (build.game === 'poe1' && lowerAuraName === 'summon skitterbots') {
      const skitterShockInc =
        (baseCompiledMods?.find((m) => m.name === 'EnemyShockEffect' && typeof m.value === 'number')?.value as number | undefined) ??
        Math.min(20, Math.floor(effLevel));
      const skitterChillInc =
        (baseCompiledMods?.find((m) => m.name === 'EnemyChillEffect' && typeof m.value === 'number')?.value as number | undefined) ??
        Math.min(20, Math.floor(effLevel));
      const totalSkitterAilInc =
        playerDb.sum('INC', ['SkitterbotAilmentEffect', 'SkitterbotsAilmentEffect']) + cand.groupSkitterbotAilmentEffectInc;
      if (playerDb.flag('ScorchingSkitterbot')) {
        const scorchEff = Math.min(30, Math.floor(10 * Math.max(0, 1 + totalSkitterAilInc / 100)));
        const configuredScorch = build.config.rawInputs?.conditionEnemyScorched
          ? Number(build.config.rawInputs?.conditionScorchedEffect ?? 10) : 0;
        if (scorchEff > configuredScorch) {
          enemyDb.addMod({ name: 'ElementalResist', type: 'BASE', value: -(scorchEff - configuredScorch),
            flags: 0, keywordFlags: 0, source: 'Scorching Skitterbot' });
        }
        playerDb.setCondition('EnemyScorched', true);
        enemyDb.setCondition('Scorched', true);
      }
      const shockEff = Math.floor(15 * Math.max(0, 1 + (skitterShockInc + totalSkitterAilInc) / 100));
      const bonechillChillEffInc = cand.groupHasBonechill ? cand.groupBonechillColdTakenInc : 0;
      const chillEff = Math.floor(
        10 * Math.max(0, 1 + (skitterChillInc + totalSkitterAilInc + bonechillChillEffInc) / 100),
      );
      if (shockEff > 0) {
        playerDb.addMod({
          name: 'ShockOverride',
          type: 'BASE',
          value: shockEff,
          flags: 0,
          keywordFlags: 0,
          source: 'Summon Skitterbots',
        });
        playerDb.setCondition('EnemyShocked', true);
        enemyDb.setCondition('Shocked', true);
      }
      if (chillEff > 0) {
        playerDb.setCondition('EnemyChilled', true);
        enemyDb.setCondition('Chilled', true);
        if (cand.groupHasBonechill) {
          skitterbotAppliedBonechill = true;
          const rawChillCfg = build.config.rawInputs?.conditionEnemyChilledEffect;
          const effectiveBonechill =
            typeof rawChillCfg === 'number' && rawChillCfg > 0
              ? Math.max(chillEff, Math.min(40, Math.floor(rawChillCfg)))
              : Math.min(30, chillEff);
          enemyDb.addMod({
            name: 'ColdDamageTaken',
            type: 'INC',
            value: effectiveBonechill,
            flags: 0,
            keywordFlags: 0,
            source: 'Summon Skitterbots (Bonechill)',
          });
        }
      }
    }

    const blockedFromPlayerBy: EvaluatedAuraEntry['blockedFromPlayerBy'] = [];
    const affectedByGenerosity = isAura && !isEnemyOnlyAura && cand.groupHasGenerosity;
    const affectedByPhrecia = isAura && !isEnemyOnlyAura && auraRestrict.onlyAllies;
    if (affectedByGenerosity) blockedFromPlayerBy.push('Generosity');
    if (affectedByPhrecia) blockedFromPlayerBy.push('The Hand of Phrecia');
    if (isEnemyOnlyAura) blockedFromPlayerBy.push('EnemyOnlyAura');

    const appliesToPlayer = isOfferingBuff ? playerDb.flag('OfferingsAffectPlayer') : isAura
      ? !affectedByGenerosity && !affectedByPhrecia && !isEnemyOnlyAura
      : true;
    const appliesToMinions =
      isOfferingBuff || (isAura && !isEnemyOnlyAura && !supremeEgo &&
        (!auraRestrict.onlyYouAndLinked || (build.game === 'poe1' && build.config.rawInputs?.linkedToMinion === true)));
    const offeringEffectMult = Math.max(0, 1 + (qualOfferingBuffEffInc + playerDb.sum('INC', 'OfferingEffect')) / 100);

    const isBannerAura =
      build.game === 'poe1' &&
      (lowerAuraName === 'war banner' ||
        lowerAuraName === 'dread banner' ||
        lowerAuraName === 'defiance banner');
    const bannerAuraEffInc = isBannerAura ? playerDb.sum('INC', 'BannerAuraEffect') : 0;

    const baseAuraNameLower = lowerAuraName.replace(/^vaal\s+/, '');
    const auraEffectDbKeys: string[] = [];
    const auraLabelForKey = cand.canonicalAuraName ?? def.name.en;
    if (auraLabelForKey) {
      auraEffectDbKeys.push(`AuraEffect:${auraLabelForKey}`);
      const noSpaceAura = auraLabelForKey.replace(/\s+/g, '');
      if (noSpaceAura !== auraLabelForKey) {
        auraEffectDbKeys.push(`AuraEffect:${noSpaceAura}`);
      }
      auraEffectDbKeys.push(`${noSpaceAura}AuraEffect`);
      if (/^vaal\s+/i.test(auraLabelForKey)) {
        const baseLabel = auraLabelForKey.replace(/^vaal\s+/i, '');
        const baseNoSpace = baseLabel.replace(/\s+/g, '');
        auraEffectDbKeys.push(`AuraEffect:${baseLabel}`);
        if (baseNoSpace !== baseLabel) {
          auraEffectDbKeys.push(`AuraEffect:${baseNoSpace}`);
        }
        auraEffectDbKeys.push(`${baseNoSpace}AuraEffect`);
      }
    }
    let dbPerAuraEffectPct = 0;
    for (const statKey of new Set(auraEffectDbKeys)) {
      const statRes = playerDb.calcStat(statKey);
      for (const s of statRes.sources) {
        if (s.type !== 'INC' || typeof s.value !== 'number') continue;
        const normSrc = s.source.replace(/\s*\[Implicit\]$/i, '');
        if (
          perSkillEffectScannedSources.has(`${lowerAuraName}|${normSrc}`) ||
          (baseAuraNameLower !== lowerAuraName &&
            perSkillEffectScannedSources.has(`${baseAuraNameLower}|${normSrc}`))
        ) {
          continue;
        }
        dbPerAuraEffectPct += s.value;
      }
    }
    const skillSpecificCurseEffectPct = (() => {
      if (!isCurseOrMark) return 0;
      const curseKeys: string[] = [];
      const curseLabel = def.name.en;
      if (curseLabel) {
        curseKeys.push(`CurseEffect:${curseLabel}`);
        const noSpace = curseLabel.replace(/[^A-Za-z0-9]/g, '');
        if (noSpace && noSpace !== curseLabel) {
          curseKeys.push(`CurseEffect:${noSpace}`);
        }
        if (noSpace) {
          curseKeys.push(`${noSpace}CurseEffect`);
          if (isMark) {
            curseKeys.push(`MarkEffect:${curseLabel}`);
            curseKeys.push(`MarkEffect:${noSpace}`);
            curseKeys.push(`${noSpace}MarkEffect`);
          }
        }
      }
      let dbCurseEff = 0;
      for (const ck of curseKeys) {
        const res = playerDb.calcStat(ck);
        for (const s of res.sources) {
          if (s.type !== 'INC' || typeof s.value !== 'number') continue;
          const normSrc = s.source.replace(/\s*\[Implicit\]$/i, '');
          if (perSkillEffectScannedSources.has(`${lowerAuraName}|${normSrc}`)) continue;
          dbCurseEff += s.value;
        }
      }
      return (perSkillEffectPct.get(lowerAuraName) ?? 0) + dbCurseEff;
    })();
    const itemSkillSpecificEffectPct =
      (perSkillEffectPct.get(lowerAuraName) ?? 0) +
      (baseAuraNameLower !== lowerAuraName ? (perSkillEffectPct.get(baseAuraNameLower) ?? 0) : 0);
    const skillSpecificEffectPct = itemSkillSpecificEffectPct + dbPerAuraEffectPct;
    const skillSpecificResEffPct =
      (perSkillResEffPct.get(lowerAuraName) ?? 0) +
      (baseAuraNameLower !== lowerAuraName ? (perSkillResEffPct.get(baseAuraNameLower) ?? 0) : 0) +
      playerDb.sum('INC', `SkillManaReservationEfficiency:${lowerAuraName}`) +
      (baseAuraNameLower !== lowerAuraName
        ? playerDb.sum('INC', `SkillManaReservationEfficiency:${baseAuraNameLower}`)
        : 0);

    const auraEffectPctForPlayer = isAura
      ? baseAuraEffectPct +
        selfOnlyAuraEffectPct +
        cand.arroganceEffectPct +
        cand.blessingEffectPct +
        bannerAuraEffInc +
        skillSpecificEffectPct
      : 0;
    const auraEffectPctForMinions = isAura
      ? baseAuraEffectPct +
        cand.generosityEffectPct +
        cand.arroganceEffectPct +
        cand.blessingEffectPct +
        bannerAuraEffInc +
        skillSpecificEffectPct
      : 0;

    // Reservation calculation (Generosity & The Hand of Phrecia STILL reserve Mana/Life!)
    const basePct = def.manaReservationPct ?? 0;
    const baseFlat = def.manaReservationFlat ?? 0;
    const hasManaOrLifeRes = basePct > 0 || baseFlat > 0;
    const zeroedByBlessing = isAura && cand.groupHasBlessing;

    let reservesPool: 'Mana' | 'Life' | 'None' = 'None';
    let reservationMult = 1;
    let effectiveReservedPctForSupremeEgo = 0;

    if (hasManaOrLifeRes) {
      if (zeroedByBlessing) {
        reservesPool = 'None';
        reservationMult = 0;
        manaReservations.push({
          gemId: def.id,
          gemName: def.name.en,
          pool: 'Mana',
          basePct,
          baseFlat,
          multiplier: 0,
          localEfficiencyPct: cand.localResEffPct + skillSpecificResEffPct,
          effectivePct: 0,
          effectiveFlat: 0,
          zeroedByBlessing: true,
          blessingName: cand.blessingName,
        });
      } else {
        const reservesLife =
          cand.groupHasArrogance || cand.groupHasPrismGuardian || globalBloodMagic;
        reservesPool = reservesLife ? 'Life' : 'Mana';
        reservationMult =
          cand.enlightenMult *
          (cand.groupHasArrogance ? cand.arroganceResMult : 1) *
          (supremeEgo && isAura ? 1.4 : 1);

        const totalEff =
          (reservesLife ? globalLifeResEff : globalManaResEff) +
          cand.localResEffPct +
          skillSpecificResEffPct;
        const { effectivePct, effectiveFlat } = computeReservationAmounts(
          basePct,
          baseFlat,
          reservationMult,
          totalEff,
          reservesLife ? maxLife : maxMana,
        );
        if (!reservesLife) {
          effectiveReservedPctForSupremeEgo = effectivePct;
        }

        const entry: AuraReservationEntry = {
          gemId: def.id,
          gemName: def.name.en,
          pool: reservesPool,
          basePct,
          baseFlat,
          multiplier: Math.round(reservationMult * 1000) / 1000,
          localEfficiencyPct: cand.localResEffPct + skillSpecificResEffPct,
          effectivePct,
          effectiveFlat,
          zeroedByBlessing: false,
        };

        if (reservesLife) {
          lifeReservations.push(entry);
          totalLifeReservedPct += effectivePct;
          totalLifeReservedFlat += effectiveFlat;
        } else {
          manaReservations.push(entry);
          totalManaReservedPct += effectivePct;
          totalManaReservedFlat += effectiveFlat;
        }
      }
    }

    const supremeEgoMoreMult =
      supremeEgo && isAura && effectiveReservedPctForSupremeEgo > 0
        ? 1 + Math.floor(effectiveReservedPctForSupremeEgo / 2) / 100
        : 1;

    if (build.game === 'poe1' && isAura && appliesToPlayer) {
      // Aura-granted speed is magnified by each aura's effect before it reaches
      // the player. The generic per-aura multiplier already supplies the base.
      for (const [, mods] of playerDb.entriesByPrefix('Speed')) {
        for (const mod of [...mods]) {
          if (mod.name !== 'Speed' || mod.type !== 'INC' || typeof mod.value !== 'number' ||
            !mod.tags?.some((tag) => tag.type === 'Multiplier' && tag.var === 'AuraAffectingSelf')) continue;
          const scaled = Math.floor(mod.value * (1 + auraEffectPctForPlayer / 100) * supremeEgoMoreMult + 1e-9);
          const delta = scaled - mod.value;
          if (delta !== 0) playerDb.addMod({ ...mod, value: delta,
            tags: mod.tags.filter((tag) => !(tag.type === 'Multiplier' && tag.var === 'AuraAffectingSelf')),
            source: `${mod.source} (${def.name.en} Aura Effect)` });
        }
      }
    }

    let playerMods: Mod[] = [];
    let minionMods: Mod[] = [];

    if (compiledMods && compiledMods.length > 0) {
      if (build.game === 'poe1' && lowerAuraName === 'summon carrion golem') {
        const buff = compiledMods.filter((m) => m.target === 'minion' && /^Physical(?:Min|Max)$/.test(m.name));
        injectCompiledGemMods(playerDb, enemyDb, minionDb, buff, sourceLabel, {
          game: build.game,
          effectMultiplier: Math.max(0, 1 + (poe1GolemBuffEffectPct + qualGolemBuffEffInc + skillSpecificEffectPct) / 100),
        });
      }
      const enemyCmods = compiledMods.filter((m) => m.target === 'enemy');
      // Only `target === 'player'` modifiers are global aura/buff grants; `target === undefined` or `'skill'`
      // on Heralds / Tempest Shield are local to that skill's own secondary hit/orb.
      const allyCmods = compiledMods.filter((m) => m.target === 'player');

      if (enemyCmods.length > 0 && !(isEnemyOnlyAura && auraRestrict.onlyYouAndLinked)) {
        const poe2BossHexMult =
          build.game === 'poe2' && isCurseOrMark && !isMark && build.config.enemyIsBoss !== 'None'
            ? 0.5
            : 1;
        const totalCurseInc =
          (isMark ? baseMarkEffectPct : baseCurseEffectPct) +
          cand.groupCurseEffectInc +
          cand.groupMarkEffectInc +
          qualCurseEffInc +
          skillSpecificCurseEffectPct;
        const spiderWebStacks =
          build.game === 'poe1' && lowerAuraName === 'aspect of the spider'
            ? Math.max(
                0,
                Number(
                  build.config.rawInputs?.aspectOfTheSpiderWebStacks ??
                    enemyDb.getEvalContext().multipliers.SpiderWeb ??
                    0,
                ),
              )
            : 1;
        const baneHexMoreMult = isCurseOrMark && !isMark ? cand.groupCurseEffectMoreMult : 1;
        const enemyMult = isCurseOrMark
          ? Math.max(0, 1 + totalCurseInc / 100) * baneHexMoreMult * poe2BossHexMult
          : lowerAuraName === 'aspect of the spider'
            ? spiderWebStacks
            : (1 + auraEffectPctForPlayer / 100) * supremeEgoMoreMult;
        const enemyLowLifeNow = Boolean(enemyDb.getEvalContext().conditions.LowLife);
        const resolvedEnemyCmods = enemyLowLifeNow
          ? enemyCmods.map((m) => {
              if (!m.tags || !m.tags.some((t) => t.type === 'Condition' && t.var === 'LowLife' && !t.neg)) {
                return m;
              }
              const nextTags = m.tags.filter((t) => !(t.type === 'Condition' && t.var === 'LowLife' && !t.neg));
              return { ...m, tags: nextTags.length > 0 ? nextTags : undefined };
            })
          : enemyCmods;
        injectCompiledGemMods(playerDb, enemyDb, minionDb, resolvedEnemyCmods, sourceLabel, {
          game: build.game,
          effectMultiplier: enemyMult,
          scaleMore: !isCurseOrMark,
        });
      }

      const isPoe2MinionOffering =
        build.game === 'poe2' && lowerAuraName === 'pain offering';
      if (allyCmods.length > 0 && isPoe2MinionOffering) {
        const forcedMinionOffering = allyCmods.map((m) => ({
          ...m,
          target: 'player' as const,
        }));
        const tmpMin = new ModDB();
        const tmpUnused = new ModDB();
        injectCompiledGemMods(tmpMin, tmpUnused, tmpUnused, forcedMinionOffering, `${sourceLabel} [Minion Offering]`, {
          game: build.game,
        });
        minionMods = collectModsFromDb(tmpMin);
        minionDb.addMods(minionMods);
      } else if (allyCmods.length > 0 && appliesToPlayer) {
        const tmpPlayer = new ModDB();
        const tmpEnemy = new ModDB();
        const tmpMinion = new ModDB();
        tmpPlayer.setEvalContext(playerDb.getEvalContext());
        const poe2BossHexMult =
          build.game === 'poe2' && isCurseOrMark && !isMark && build.config.enemyIsBoss !== 'None'
            ? 0.5
            : 1;
        const totalCurseInc =
          (isMark ? baseMarkEffectPct : baseCurseEffectPct) +
          cand.groupCurseEffectInc +
          qualCurseEffInc +
          skillSpecificCurseEffectPct;
        let dbPerHeraldBuffEffPct = 0;
        if (isHerald && def.name.en) {
          const heraldStatRes = playerDb.calcStat(`HeraldBuffEffect:${def.name.en}`);
          for (const s of heraldStatRes.sources) {
            if (s.type !== 'INC' || typeof s.value !== 'number') continue;
            const normSrc = s.source.replace(/\s*\[Implicit\]$/i, '');
            if (perSkillEffectScannedSources.has(`${lowerAuraName}|${normSrc}`)) continue;
            dbPerHeraldBuffEffPct += s.value;
          }
        }
        const heraldEffectMult = isHerald
          ? Math.max(
              0,
              1 +
                (playerDb.sum('INC', ['HeraldBuffEffect', 'BuffEffectOnSelf']) +
                  dbPerHeraldBuffEffPct +
                  skillSpecificEffectPct) /
                  100,
            )
          : 1;
        const golemEffectMult = isGolemBuff
          ? Math.max(
              0,
              1 +
                (poe1GolemBuffEffectPct +
                  qualGolemBuffEffInc +
                  playerDb.sum('INC', 'BuffEffectOnSelf') +
                  skillSpecificEffectPct) /
                  100,
            )
          : 1;
        let bannerValourMult = 1;
        if (isBannerAura) {
          const isPlanted = Boolean(
            playerDb.getEvalContext().conditions.BannerPlanted ||
              build.config.rawInputs?.bannerPlanted,
          );
          if (isPlanted) {
            const maxValour = 50 + playerDb.sum('BASE', ['MaximumValour', 'MaxValour']);
            const rawCfgValour = build.config.rawInputs?.bannerValour;
            const rawValour =
              typeof rawCfgValour === 'number'
                ? rawCfgValour
                : Math.max(maxValour, playerDb.getEvalContext().multipliers.BannerValour ?? 0);
            const effValour = Math.max(0, Math.min(maxValour, rawValour));
            playerDb.setCondition('BannerPlanted', true);
            playerDb.setMultiplier('BannerValour', effValour);
            playerDb.setMultiplier('ValourStacks', effValour);
            const valourMorePerStack =
              (baseCompiledMods?.find(
                (m) =>
                  m.name === 'AuraEffect' &&
                  m.type === 'MORE' &&
                  typeof m.value === 'number' &&
                  m.tags?.some((t) => t.type === 'Multiplier' && t.var === 'BannerValour'),
              )?.value as number | undefined) ?? 10;
            bannerValourMult = 1 + (valourMorePerStack / 100) * effValour;
          } else {
            bannerValourMult = 0;
          }
        }
        const playerMult = isOfferingBuff
          ? Math.max(0, offeringEffectMult + playerDb.sum('INC', 'OfferingEffectOnSelf') / 100)
          : isAura
          ? (1 + auraEffectPctForPlayer / 100) * supremeEgoMoreMult * bannerValourMult
          : isHerald
            ? heraldEffectMult
            : isGolemBuff
              ? golemEffectMult
              : isCurseOrMark
                ? Math.max(0, 1 + totalCurseInc / 100) * poe2BossHexMult
                : 1;
        const shouldScaleMore =
          (isAura || isHerald) &&
          lowerAuraName !== 'righteous fire' &&
          lowerAuraName !== 'righteous fire of arcane devotion';
        if (isArcaneCloakCand) {
          // Upstream PoB1 act_int.lua: Arcane Cloak's LightningMin/LightningMax are scalable Buff mods
          // (scaled by gem quality `+1% BuffEffect` per 1% Q, `BuffEffectOnSelf`, and skill-specific buff effect),
          // while GuardAbsorbRate, GuardAbsorbLimit, ArcaneCloakConsumedMana, and ManaSpentRecently are `unscalable = true`.
          const arcaneCloakBuffMult = Math.max(
            0,
            1 +
              (qualArcaneCloakBuffEffInc +
                playerDb.sum('INC', 'BuffEffectOnSelf') +
                skillSpecificEffectPct) /
                100,
          );
          const scalableCloakMods = allyCmods.filter(
            (m) => m.name === 'LightningMin' || m.name === 'LightningMax',
          );
          const unscalableCloakMods = allyCmods.filter(
            (m) => m.name !== 'LightningMin' && m.name !== 'LightningMax',
          );
          if (unscalableCloakMods.length > 0) {
            injectCompiledGemMods(tmpPlayer, tmpEnemy, tmpMinion, unscalableCloakMods, sourceLabel, {
              game: build.game,
              effectMultiplier: 1,
              scaleMore: false,
            });
          }
          if (scalableCloakMods.length > 0 && arcaneCloakBuffMult > 0) {
            injectCompiledGemMods(tmpPlayer, tmpEnemy, tmpMinion, scalableCloakMods, sourceLabel, {
              game: build.game,
              effectMultiplier: arcaneCloakBuffMult,
              scaleMore: false,
            });
          }
        } else if (playerMult > 0) {
          injectCompiledGemMods(tmpPlayer, tmpEnemy, tmpMinion, allyCmods, sourceLabel, {
            game: build.game,
            effectMultiplier: playerMult,
            scaleMore: shouldScaleMore,
          });
        }
        playerMods = collectModsFromDb(tmpPlayer);
        playerDb.addMods(playerMods);
        // Propagate Condition:* flags set by allyCmods (e.g. HaveFireGolem / HaveLightningGolem) onto playerDb
        const tmpConds = tmpPlayer.getEvalContext().conditions;
        for (const [ck, cv] of Object.entries(tmpConds)) {
          if (cv && !playerDb.getEvalContext().conditions[ck]) {
            playerDb.setCondition(ck, true);
          }
        }
        // Propagate PoE 1 Herald of Agony VirulenceStack multiplier (clamped by VirulenceStacksMax)
        if (build.game === 'poe1' && lowerAuraName === 'herald of agony') {
          const rawVir = Number(
            build.config.rawInputs?.heraldOfAgonyVirulenceStack ??
              playerDb.getEvalContext().multipliers.VirulenceStack ??
              0,
          );
          if (Number.isFinite(rawVir) && rawVir > 0) {
            const baseMaxVir =
              tmpPlayer.getEvalContext().multipliers.VirulenceStacksMax ??
              playerDb.getEvalContext().multipliers.VirulenceStacksMax ??
              40;
            const bonusMaxVir = playerDb.sum('BASE', ['VirulenceStacksMax', 'MaxVirulenceStacks']);
            const effVir = Math.max(0, Math.min(Math.max(40, baseMaxVir + bonusMaxVir), rawVir));
            playerDb.setMultiplier('VirulenceStack', effVir);
            minionDb.setMultiplier('VirulenceStack', effVir);
          }
        }
        enemyDb.addMods(collectModsFromDb(tmpEnemy));
        minionDb.addMods(collectModsFromDb(tmpMinion));
      }

      if (allyCmods.length > 0 && appliesToMinions) {
        const minionSource = `${sourceLabel} [Minion Aura]`;
        const tmpMinion = new ModDB();
        const tmpUnused = new ModDB();
        const forcedMinionTarget = allyCmods.map((m) => ({
          ...m,
          target: 'player' as const,
        }));
        injectCompiledGemMods(tmpMinion, tmpUnused, tmpUnused, forcedMinionTarget, minionSource, {
          game: build.game,
          effectMultiplier: isOfferingBuff ? offeringEffectMult : 1 + auraEffectPctForMinions / 100,
          scaleMore: true,
        });
        minionMods = collectModsFromDb(tmpMinion);
        minionDb.addMods(minionMods);
      }
    } else {
      if (appliesToPlayer) {
        if (isAura && (auraEffectPctForPlayer > 0 || supremeEgoMoreMult !== 1)) {
          const totalMult = (1 + auraEffectPctForPlayer / 100) * supremeEgoMoreMult;
          playerMods = scaleNumericMods(parsedBaseMods, totalMult, true);
        } else if (isCurseOrMark && baseCurseEffectPct + skillSpecificCurseEffectPct > 0) {
          playerMods = scaleNumericMods(
            parsedBaseMods,
            1 + (baseCurseEffectPct + skillSpecificCurseEffectPct) / 100,
            false,
          );
        } else {
          playerMods = [...parsedBaseMods];
        }
        playerDb.addMods(playerMods);
      }

      if (appliesToMinions) {
        const minionSource = `${sourceLabel} [Minion Aura]`;
        const baseMinionMods = parsedBaseMods.map((m) => ({ ...m, source: minionSource }));
        minionMods =
          auraEffectPctForMinions > 0
            ? scaleNumericMods(baseMinionMods, 1 + auraEffectPctForMinions / 100, true)
            : baseMinionMods;
        minionDb.addMods(minionMods);
      }
    }

    // Track active canonical aura names for Watcher's Eye & condition evaluation (incl. Heralds for Coming Calamity!)
    const auraKey = cand.canonicalAuraName ?? (isAura || isHerald ? def.name.en : null);
    if (auraKey) {
      activeAurasAll.add(auraKey);
      // Pride triggers "while using Pride" on Watcher's Eye when active on the player's skills;
      // all other auras & heralds trigger "while affected by <Aura/Herald>" when affecting the player.
      if (appliesToPlayer || isEnemyOnlyAura || isHerald) {
        activeAurasAffectingPlayer.add(auraKey);
        const noSpace = auraKey.replace(/\s+/g, '');
        playerDb.setCondition(`AffectedBy${noSpace}`, true);
        if (isHerald) {
          playerDb.setCondition('AffectedByHerald', true);
          playerDb.setCondition(`AffectedBy${noSpace.replace(/Of/g, 'of')}`, true);
          playerDb.setCondition(`AffectedBy${noSpace.replace(/of/g, 'Of')}`, true);
        }
      }
      if (appliesToMinions) {
        activeAurasAffectingMinions.add(auraKey);
        minionDb.setCondition(`AffectedBy${auraKey.replace(/\s+/g, '')}`, true);
      }
    }

    const spiritUnitCost =
      (gemInst.spiritReservationOverride ?? def.spiritReservation ?? 0) +
      (build.game === 'poe2' ? cand.extraSpiritReservation : 0);
    if (spiritUnitCost > 0) {
      const spiritCount = def.minionBase && (gemInst.count ?? 1) > 1 ? Math.floor(gemInst.count!) : 1;
      const totalUnitSpirit = spiritUnitCost * spiritCount;
      // PoE 2 Atziri's Communion (`LifeReservePercentPerSpirit = 0.66`): converts Spirit reservation into % Life reservation!
      if (build.game === 'poe2' && cand.groupHasAtziriCommunion) {
        const baseLifePct = Math.round(totalUnitSpirit * 0.66 * 100) / 100;
        const { effectivePct, effectiveFlat } = computeReservationAmounts(
          baseLifePct,
          0,
          1,
          globalLifeResEff + cand.localResEffPct,
          maxLife,
        );
        lifeReservations.push({
          gemId: def.id,
          gemName: def.name.en,
          pool: 'Life',
          basePct: baseLifePct,
          baseFlat: 0,
          multiplier: 1,
          localEfficiencyPct: cand.localResEffPct,
          effectivePct,
          effectiveFlat,
          zeroedByBlessing: false,
        });
        totalLifeReservedPct += effectivePct;
        totalLifeReservedFlat += effectiveFlat;
      } else {
        totalSpiritReserved += totalUnitSpirit;
      }
    }

    auras.push({
      gemId: def.id,
      gemName: def.name.en,
      canonicalAuraName: cand.canonicalAuraName,
      level: effLevel,
      isAura,
      isCurseOrMark,
      isHerald,
      appliesToPlayer,
      appliesToMinions,
      blockedFromPlayerBy,
      auraEffectPctForPlayer,
      auraEffectPctForMinions,
      generosityEffectPct: affectedByGenerosity ? cand.generosityEffectPct : 0,
      arroganceEffectPct: cand.arroganceEffectPct,
      blessingEffectPct: cand.blessingEffectPct,
      reservesPool,
      reservationMult: Math.round(reservationMult * 1000) / 1000,
      localReservationEfficiencyPct: cand.localResEffPct + skillSpecificResEffPct,
      zeroedByBlessing,
      playerMods,
      minionMods,
    });
  };

  // PASS 1: Non-curse Auras, Heralds, Golems, Stances, Aspects, and Global Buffs
  for (const cand of nonCurseCandidates) {
    evaluateCandidate(cand);
  }
  for (const extraSpirit of nonGlobalPersistentExtraSpirit.values()) {
    totalSpiritReserved += extraSpirit;
  }

  // Propagate canonical aura names from imported Party / Mercenary auras (`<Party><ImportedBuffs name="Aura">`)
  // so Watcher's Eye `while affected by <Aura>` mods activate for party-granted auras (note: Sublime Vision only
  // restricts "Auras from your Skills", so party-granted auras still affect the player).
  if (build.config.importedPartyMods && build.config.importedPartyMods.length > 0) {
    for (const pm of build.config.importedPartyMods) {
      if (pm.target === 'enemy') continue;
      const mPartyAura = pm.source.match(/^Party\s*\(Aura\):\s*(.+)$/i);
      if (!mPartyAura) continue;
      const canonical = WATCHERS_EYE_AURA_BY_LOWER.get(mPartyAura[1]!.trim().toLowerCase());
      if (!canonical || canonical === 'Pride') continue;
      activeAurasAll.add(canonical);
      activeAurasAffectingPlayer.add(canonical);
      const noSpace = canonical.replace(/\s+/g, '');
      playerDb.setCondition(`AffectedBy${noSpace}`, true);
    }
  }

  if (build.game === 'poe1') {
    if (build.config.rawInputs?.feedingFrenzyFeedingFrenzyActive && playerDb.flag('SpiritualCommand')) {
      playerDb.addMod(mkMod('Speed', 'INC', 10, 'Feeding Frenzy (Spiritual Command)', ModFlag.Attack));
    }
    for (const group of build.skills) {
      if (!group.enabled) continue;
      const golem = group.gems.find((gem) => gem.enabled && gem.gemId === 'poe1_summonlightninggolem' && gem.enableGlobal1 !== false);
      if (golem) {
        const def = lookupGem('poe1', golem.gemId)!;
        const level = Math.min(40, golem.level + resolveGemBonuses(def, playerDb, []).levelBonus);
        const monsterLevel = Number(def.levelScaling?.[level]?.skillData?.minionLevel ?? def.skillData?.minionLevel ?? 70);
        const damage = poe1MonsterSpellDamage(monsterLevel, 0.16249999403954, 0.019999999552965);
        for (const db of [playerDb, minionDb]) {
          db.addMods([mkMod('LightningMin', 'BASE', Math.round(damage * 0.2), 'Minion aura: Lightning Golem', ModFlag.Attack),
            mkMod('LightningMax', 'BASE', Math.round(damage * 1.8), 'Minion aura: Lightning Golem', ModFlag.Attack),
            mkMod('LightningMin', 'BASE', Math.round(damage * 0.12), 'Minion aura: Lightning Golem', ModFlag.Spell),
            mkMod('LightningMax', 'BASE', Math.round(damage * 1.08), 'Minion aura: Lightning Golem', ModFlag.Spell)]);
        }
        break;
      }
    }
  }

  // Elemental Relics cast their auras at their monster level (capped at 85).
  const relicMainGroup = build.skills.find((g) => g.id === build.mainSkillGroupId) ?? build.skills[0];
  const isRelicMainGroup = Boolean(
    relicMainGroup?.gems.some((gem) => gem.enabled && gem.gemId === 'poe1_summonelementalrelic'),
  );
  const activeRelicGem = build.game === 'poe1'
    ? build.skills
        .filter((group) => group.enabled)
        .flatMap((group) => group.gems)
        .find((gem) => gem.enabled && gem.gemId === 'poe1_summonelementalrelic' && gem.enableGlobal1 !== false)
    : undefined;
  if (activeRelicGem) {
    const selectedRelic = isRelicMainGroup ? 'GuardianRelicAll' : (activeRelicGem.skillMinion ?? 'GuardianRelicAll');
    const level = Math.min(85, build.level);
    const damage = poe1MonsterSpellDamage(level, 2.25, 0.023000000044703);
    const addAura = (name: string, mods: Mod[]) => {
      if (activeAurasAffectingPlayer.has(name)) return;
      activeAurasAll.add(name);
      activeAurasAffectingPlayer.add(name);
      playerDb.setCondition(`AffectedBy${name}`, true);
      minionDb.setCondition(`AffectedBy${name}`, true);
      playerDb.addMods(mods);
      minionDb.addMods(mods);
    };
    if (selectedRelic === 'GuardianRelicAll' || selectedRelic === 'GuardianRelicFire') {
      addAura('Anger', [mkMod('FireMin', 'BASE', Math.round(damage * 0.35), 'Minion aura: Anger'),
        mkMod('FireMax', 'BASE', Math.round(damage * 0.5), 'Minion aura: Anger')]);
    }
    if (selectedRelic === 'GuardianRelicAll' || selectedRelic === 'GuardianRelicLightning') {
      addAura('Wrath', [mkMod('LightningMin', 'BASE', Math.round(damage * 0.05), 'Minion aura: Wrath', ModFlag.Attack),
        mkMod('LightningMax', 'BASE', Math.round(damage * 0.8), 'Minion aura: Wrath', ModFlag.Attack),
        mkMod('LightningDamage', 'MORE', 23, 'Minion aura: Wrath', ModFlag.Spell)]);
    }
    if (selectedRelic === 'GuardianRelicAll' || selectedRelic === 'GuardianRelicCold') {
      addAura('Hatred', [mkMod('PhysicalDamageGainAsCold', 'BASE', 43, 'Minion aura: Hatred')]);
    }
  }

  // PoE 1 Support Spectre Auras (`<Build><Spectre id="..."/>` -> `build.config.rawInputs.spectreIds`):
  // Only activate when an enabled `Raise Spectre` active gem is present in an active skill group,
  // and never double-count a canonical aura already affecting the player from their own skills or Party.
  if (build.game === 'poe1' && typeof build.config.rawInputs?.spectreIds === 'string') {
    const spectreIds = build.config.rawInputs.spectreIds
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    let activeRaiseSpectreCount = 0;
    const activeRaiseSpectreGems: Array<{ enableGlobal1?: boolean; enableGlobal2?: boolean; monsterLevel: number }> = [];
    if (spectreIds.length > 0) {
      for (const grp of build.skills) {
        if (!grp.enabled) continue;
        if (grp.slot) {
          const isSwapSlot = grp.slot === 'Weapon 1 Swap' || grp.slot === 'Weapon 2 Swap';
          const isMainWeaponSlot = grp.slot === 'Weapon 1' || grp.slot === 'Weapon 2';
          if (build.activeWeaponSet === 1 && isSwapSlot) continue;
          if (build.activeWeaponSet === 2 && isMainWeaponSlot) continue;
        }
        for (const gm of grp.gems) {
          if (!gm.enabled) continue;
          const gd = lookupGem('poe1', gm.gemId);
          if (gd && /^raise spectre/i.test(gd.name.en)) {
            const item = grp.slot ? build.items[build.equipped[grp.slot] ?? ''] : undefined;
            const rules = item ? parseSocketedGemBonuses([...item.implicits, ...item.explicits]) : [];
            const level = Math.min(40, gm.level + resolveGemBonuses(gd, playerDb, rules).levelBonus);
            activeRaiseSpectreGems.push({
              enableGlobal1: gm.enableGlobal1,
              enableGlobal2: gm.enableGlobal2,
              monsterLevel: Number(gd.levelScaling?.[level]?.skillData?.minionLevel ?? gd.skillData?.minionLevel ?? 70),
            });
          }
        }
      }
    }
    activeRaiseSpectreCount = activeRaiseSpectreGems.length;
    if (activeRaiseSpectreCount > 0) {
      const applySpectreAura = (canonicalAura: string, source: string, mods: Mod[]) => {
        if (activeAurasAffectingPlayer.has(canonicalAura)) return;
        activeAurasAll.add(canonicalAura);
        activeAurasAffectingPlayer.add(canonicalAura);
        const noSpace = canonicalAura.replace(/\s+/g, '');
        playerDb.setCondition(`AffectedBy${noSpace}`, true);
        playerDb.addMods(mods.map((m) => ({ ...m, source })));
        minionDb.addMods(mods.map((m) => ({ ...m, source })));
      };
      const seenSpectreKeys = new Set<string>();
      const allDisableGlobal2 = activeRaiseSpectreGems.every((g) => g.enableGlobal2 === false);
      // In PoB 1, each enabled Raise Spectre gem represents one active spectre type; `<Build><Spectre>`
      // is the build's full spectre bank, so cap active bank entries to `activeRaiseSpectreCount`.
      for (let specIdx = 0; specIdx < Math.min(spectreIds.length, activeRaiseSpectreCount); specIdx++) {
        const sid = spectreIds[specIdx]!;
        const specGem = activeRaiseSpectreGems[specIdx];
        const key = sid.split('/').pop()?.toLowerCase() ?? '';
        if (!key || seenSpectreKeys.has(key)) continue;
        seenSpectreKeys.add(key);
        if (key === 'casterdemonhigh') {
          minionDb.addMod({ name: 'CritMultiplier', type: 'BASE', value: 30,
            flags: 0, keywordFlags: 0, source: 'Spectre: Perfect Pain Artist' });
          // Perfect Pain Artist: Zealotry (12% MORE Spell Damage, 30% INC Spell Crit)
          applySpectreAura('Zealotry', 'Spectre: Zealotry (Perfect Pain Artist)', [
            { name: 'Damage', type: 'MORE', value: 12, flags: ModFlag.Spell, keywordFlags: 0, source: '' },
            { name: 'CritChance', type: 'INC', value: 30, flags: ModFlag.Spell, keywordFlags: 0, source: '' },
          ]);
        } else if (key === 'robotargusmid' || key === 'robotargushigh') {
          minionDb.addMods([
            { ...mkMod('Damage', 'INC', 100, 'Spectre: Hulking Miscreation'), tags: [{ type: 'Condition' as const, var: 'MinionConstruct' }] },
            { ...mkMod('Speed', 'INC', 30, 'Spectre: Hulking Miscreation'), tags: [{ type: 'Condition' as const, var: 'MinionConstruct' }] },
          ]);
        } else if (key === 'geofrihigh' || key === 'geofrilow') {
          const damage = poe1MonsterSpellDamage(specGem?.monsterLevel ?? 70, 1.5, 0.028000000864267);
          applySpectreAura('Smite', 'Spectre: Smite (Blasphemer)', [
            mkMod('LightningMin', 'BASE', Math.round(damage * 0.1), ''),
            mkMod('LightningMax', 'BASE', Math.round(damage * 1.9), ''),
          ]);
          if (key === 'geofrihigh' && specGem?.enableGlobal2 !== false && !activeAurasAll.has('Vulnerability')) {
            enemyDb.addMod(mkMod('PhysicalDamageTaken', 'INC', 29, 'Spectre: Vulnerability (Perfect Blasphemer)'));
            playerDb.addMod(mkMod('BleedChance', 'BASE', 29, 'Spectre: Vulnerability (Perfect Blasphemer)'));
            minionDb.addMod(mkMod('BleedChance', 'BASE', 29, 'Spectre: Vulnerability (Perfect Blasphemer)'));
          }
        } else if (key === 'kudukuhigh') {
          // Perfect Spirit of Fortune: Wrath (18% MORE Spell Lightning Damage, 12-190 Attack Lightning)
          // + AllyModifier LightningLuckHits (Lightning Damage with Hits is Lucky).
          applySpectreAura('Wrath', 'Spectre: Wrath (Perfect Spirit of Fortune)', [
            { name: 'LightningDamage', type: 'MORE', value: 18, flags: ModFlag.Spell, keywordFlags: 0, source: '' },
            { name: 'LightningMin', type: 'BASE', value: 12, flags: ModFlag.Attack, keywordFlags: 0, source: '' },
            { name: 'LightningMax', type: 'BASE', value: 190, flags: ModFlag.Attack, keywordFlags: 0, source: '' },
          ]);
          if (playerDb.sum('BASE', 'LightningLuckyHitsChance') < 100) {
            playerDb.addMod({
              name: 'LightningLuckyHitsChance',
              type: 'BASE',
              value: 100,
              flags: 0,
              keywordFlags: 0,
              source: 'Spectre: Perfect Spirit of Fortune (Lucky Lightning)',
            });
          }
        } else if (key === 'vikinghigh') {
          // Perfect Forest Warrior: AllyModifier Condition:Onslaught (+20% Attack/Cast/Move Speed, unscalable).
          const hasActiveOnslaught = playerDb
            .calcStat('MovementSpeed')
            .sources.some((s) => s.type === 'INC' && /onslaught/i.test(s.source));
          playerDb.setCondition('Onslaught', true);
          if (!hasActiveOnslaught) {
            const src = 'Spectre: Onslaught (Perfect Forest Warrior)';
            playerDb.addMods([
              { name: 'Speed', type: 'INC', value: 20, flags: ModFlag.Attack, keywordFlags: 0, source: src },
              { name: 'Speed', type: 'INC', value: 20, flags: ModFlag.Cast, keywordFlags: 0, source: src },
              { name: 'MovementSpeed', type: 'INC', value: 20, flags: 0, keywordFlags: 0, source: src },
            ]);
          }
        } else if (key === 'turtlehigh') {
          // Perfect Guardian Turtle: Determination (44% MORE Armour, +1440 BASE Armour) + 5% PDR (`enableGlobal1`)
          if (!specGem || specGem.enableGlobal1 !== false) {
            applySpectreAura('Determination', 'Spectre: Determination (Perfect Guardian Turtle)', [
              { name: 'Armour', type: 'MORE', value: 44, flags: 0, keywordFlags: 0, source: '' },
              { name: 'Armour', type: 'BASE', value: 1440, flags: 0, keywordFlags: 0, source: '' },
            ]);
          }
          if (!specGem || specGem.enableGlobal1 !== false) {
            playerDb.addMod({
              name: 'PhysicalDamageReduction',
              type: 'BASE',
              value: 5,
              flags: 0,
              keywordFlags: 0,
              source: 'Spectre: Perfect Guardian Turtle',
            });
          }
        } else if (key === 'tigerhigh') {
          // Perfect Forest Tiger: Haste (19% INC Attack/Cast Speed, 13% INC Movement Speed)
          applySpectreAura('Haste', 'Spectre: Haste (Perfect Forest Tiger)', [
            { name: 'Speed', type: 'INC', value: 19, flags: ModFlag.Attack, keywordFlags: 0, source: '' },
            { name: 'Speed', type: 'INC', value: 19, flags: ModFlag.Cast, keywordFlags: 0, source: '' },
            { name: 'MovementSpeed', type: 'INC', value: 13, flags: 0, keywordFlags: 0, source: '' },
          ]);
        } else if (key === 'hydrahigh_' || key === 'hydrahigh') {
          // Perfect Hydra: Hatred (20% Phys as Extra Cold, 16% MORE Cold Damage)
          applySpectreAura('Hatred', 'Spectre: Hatred (Perfect Hydra)', [
            { name: 'PhysicalDamageGainAsCold', type: 'BASE', value: 20, flags: 0, keywordFlags: 0, source: '' },
            { name: 'ColdDamage', type: 'MORE', value: 16, flags: 0, keywordFlags: 0, source: '' },
          ]);
        } else if (key === 'harvestbirdhigh') {
          // Perfect Primal Thunderbird: Grace (30% MORE Evasion, +1600 BASE Evasion)
          applySpectreAura('Grace', 'Spectre: Grace (Perfect Primal Thunderbird)', [
            { name: 'Evasion', type: 'MORE', value: 30, flags: 0, keywordFlags: 0, source: '' },
            { name: 'Evasion', type: 'BASE', value: 1600, flags: 0, keywordFlags: 0, source: '' },
          ]);
        } else if (key === 'oakhigh') {
          // Perfect Warlord: Vitality (+190 Life Regen)
          applySpectreAura('Vitality', 'Spectre: Vitality (Perfect Warlord)', [
            { name: 'LifeRegen', type: 'BASE', value: 190, flags: 0, keywordFlags: 0, source: '' },
          ]);
        } else if (key === 'goddesshigh') {
          // Perfect Judgemental Spirit: Discipline (+180 ES, +30% ES Recharge)
          applySpectreAura('Discipline', 'Spectre: Discipline (Perfect Judgemental Spirit)', [
            { name: 'EnergyShield', type: 'BASE', value: 180, flags: 0, keywordFlags: 0, source: '' },
            { name: 'EnergyShieldRecharge', type: 'INC', value: 30, flags: 0, keywordFlags: 0, source: '' },
          ]);
        }
      }
    }
  }

  // PoE 1 Phantasmal Might (`The Black Cane` / Reliquarian ascendancy: `Each Summoned Phantasm grants you Phantasmal Might`):
  // Matches upstream PoB 1 `Data/Skills/sup_int.lua` (`SupportSummonPhantasm`) & `other.lua` (`TriggeredSummonGhostOnKill`):
  // Each active Summon Phantasm / Triggered Summon Phantasm source grants Spell PhysicalMin/PhysicalMax per ActivePhantasmLimit,
  // scaled by BuffEffectOnSelf, with Congregation (`ActiveMinionLimit MORE`) & The Dark Monarch (`ActivePhantasmLimit MORE 100`).
  if (build.game === 'poe1' && playerDb.flag('PhantasmalMight')) {
    const PHANTASM_TABLE: ReadonlyArray<readonly [limit: number, min: number, max: number]> = [
      [5, 2, 3],    // L1
      [5, 3, 5],    // L2
      [5, 5, 8],    // L3
      [6, 6, 11],   // L4
      [6, 9, 14],   // L5
      [6, 12, 18],  // L6
      [7, 14, 21],  // L7
      [7, 17, 26],  // L8
      [7, 20, 29],  // L9
      [8, 21, 33],  // L10
      [8, 24, 36],  // L11
      [8, 26, 41],  // L12
      [9, 29, 44],  // L13
      [9, 32, 48],  // L14
      [9, 33, 51],  // L15
      [9, 35, 53],  // L16
      [10, 36, 56], // L17
      [10, 39, 59], // L18
      [10, 41, 62], // L19
      [10, 42, 65], // L20
      [11, 44, 66], // L21
      [11, 45, 68], // L22
      [11, 47, 69], // L23
      [11, 47, 72], // L24
      [11, 48, 74], // L25
      [12, 50, 75], // L26
      [12, 51, 77], // L27
      [12, 53, 80], // L28
      [12, 54, 81], // L29
      [12, 54, 83], // L30
      [12, 56, 84], // L31
      [13, 56, 84], // L32
      [13, 57, 86], // L33
      [13, 57, 87], // L34
    ];
    const CONGREGATION_MORE_BY_LV = [30, 34, 38, 42, 44, 46, 48, 50];
    let basePhantasmLimit = 0;
    let totalMinPerPhantasm = 0;
    let totalMaxPerPhantasm = 0;
    let hasTriggeredPhantasmGem = false;
    const phantasmSlots = new Set<string>();
    const congregationBySlot = new Map<string, number>();

    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.slot) {
        const isSwapSlot = grp.slot === 'Weapon 1 Swap' || grp.slot === 'Weapon 2 Swap';
        const isMainWeaponSlot = grp.slot === 'Weapon 1' || grp.slot === 'Weapon 2';
        if (build.activeWeaponSet === 1 && isSwapSlot) continue;
        if (build.activeWeaponSet === 2 && isMainWeaponSlot) continue;
      }
      const slotKey = grp.slot ?? grp.id;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = lookupGem('poe1', gm.gemId);
        const nameLower = (gd?.name.en ?? gm.gemId).toLowerCase();
        if (nameLower === 'congregation' || /congregation/i.test(gm.gemId)) {
          const cLv = Math.max(1, Math.min(CONGREGATION_MORE_BY_LV.length, gm.level || 1));
          const cMore = CONGREGATION_MORE_BY_LV[cLv - 1] ?? 30;
          congregationBySlot.set(slotKey, Math.max(congregationBySlot.get(slotKey) ?? 0, cMore));
        }
        const isTriggered =
          nameLower === 'triggered summon phantasm' || /triggered.*(?:phantasm|ghost)/i.test(gm.gemId);
        const isSupportPhantasm =
          !isTriggered &&
          (nameLower === 'summon phantasm' ||
            nameLower === 'summon phantasm support' ||
            /summon(?:phantasm|ghostonkill)/i.test(gm.gemId));
        if (isTriggered || isSupportPhantasm) {
          if (isTriggered) hasTriggeredPhantasmGem = true;
          const lv = Math.max(1, Math.min(PHANTASM_TABLE.length, gm.level || 20));
          const [lim, pMin, pMax] = PHANTASM_TABLE[lv - 1]!;
          basePhantasmLimit += lim;
          totalMinPerPhantasm += pMin;
          totalMaxPerPhantasm += pMax;
          phantasmSlots.add(slotKey);
        }
      }
    }

    // Fallback: Soulwrest equipped item line (`Trigger Level 25 Summon Phantasm Skill...`) if no explicit skill group was decoded
    let hasDarkMonarchDouble = false;
    for (const [slot, itemId] of Object.entries(build.equipped)) {
      if (!itemId) continue;
      if (build.activeWeaponSet === 1 && (slot === 'Weapon 1 Swap' || slot === 'Weapon 2 Swap')) continue;
      if (build.activeWeaponSet === 2 && (slot === 'Weapon 1' || slot === 'Weapon 2')) continue;
      const item = build.items[itemId];
      if (!item) continue;
      for (const line of collectCleanItemLines(item)) {
        if (/Maximum number of Summoned Phantasms is Doubled/i.test(line)) {
          hasDarkMonarchDouble = true;
        }
        if (!hasTriggeredPhantasmGem) {
          const mTrig = line.match(/Trigger Level (\d+) Summon Phantasm Skill/i);
          if (mTrig) {
            hasTriggeredPhantasmGem = true;
            const lv = Math.max(1, Math.min(PHANTASM_TABLE.length, Number(mTrig[1]) || 25));
            const [lim, pMin, pMax] = PHANTASM_TABLE[lv - 1]!;
            basePhantasmLimit += lim;
            totalMinPerPhantasm += pMin;
            totalMaxPerPhantasm += pMax;
            phantasmSlots.add(slot);
          }
        }
      }
    }

    if (basePhantasmLimit > 0 && totalMaxPerPhantasm > 0) {
      const dbBaseLim = playerDb.sum('BASE', 'ActivePhantasmLimit');
      let moreMult = playerDb.more('ActivePhantasmLimit');
      if (hasDarkMonarchDouble && moreMult < 1.99) {
        moreMult *= 2;
      }
      let bestCongMore = 0;
      for (const sk of phantasmSlots) {
        bestCongMore = Math.max(bestCongMore, congregationBySlot.get(sk) ?? 0);
      }
      if (bestCongMore > 0) {
        moreMult *= 1 + bestCongMore / 100;
      }
      const activePhantasmLimit = Math.floor((basePhantasmLimit + dbBaseLim) * moreMult + 1e-9);
      if (activePhantasmLimit > 0) {
        const buffEffect =
          Math.max(0, 1 + playerDb.sum('INC', 'BuffEffectOnSelf') / 100) *
          playerDb.more('BuffEffectOnSelf');
        const addedMin = Math.floor(totalMinPerPhantasm * activePhantasmLimit * buffEffect + 1e-9);
        const addedMax = Math.floor(totalMaxPerPhantasm * activePhantasmLimit * buffEffect + 1e-9);
        playerDb.addMods([
          {
            name: 'PhysicalMin',
            type: 'BASE',
            value: addedMin,
            flags: ModFlag.Spell,
            keywordFlags: 0,
            source: 'Phantasmal Might',
          },
          {
            name: 'PhysicalMax',
            type: 'BASE',
            value: addedMax,
            flags: ModFlag.Spell,
            keywordFlags: 0,
            source: 'Phantasmal Might',
          },
        ]);
      }
    }
  }

  // PASS 2: Watcher's Eye & Sublime Vision conditional jewel lines BEFORE CurseLimit resolution
  const watchersEyeLines: WatchersEyeEvaluatedLine[] = [];
  const watchersEyeMods: Mod[] = [];

  for (const jewel of jewelsToScan) {
    const lines = collectCleanItemLines(jewel);
    for (const line of lines) {
      const parsedCond = parseWatchersEyeCondition(line);
      if (!parsedCond) continue;

      const condKey = `AffectedBy${parsedCond.requiredAura.replace(/\s+/g, '')}`;
      const active =
        activeAurasAffectingPlayer.has(parsedCond.requiredAura) ||
        Boolean(playerDb.getEvalContext().conditions[condKey]) ||
        playerDb.flag(condKey);
      const mods = active
        ? parseWatchersEyeEffectLine(
            parsedCond.strippedModLine,
            `${jewel.name} (${parsedCond.requiredAura})`,
          )
        : [];

      if (active && mods.length > 0) {
        const jewelNameLower = jewel.name.trim().toLowerCase();
        const dedupedMods = mods.filter((m) => {
          const existingEntry = playerDb.entriesByPrefix(m.name).find(([k]) => k === m.name);
          const existing = existingEntry ? existingEntry[1] : [];
          return !existing.some(
            (em) =>
              em.type === m.type &&
              em.value === m.value &&
              em.source.toLowerCase().includes(jewelNameLower),
          );
        });
        if (dedupedMods.length > 0) {
          playerDb.addMods(dedupedMods);
          watchersEyeMods.push(...dedupedMods);
        }
      }

      watchersEyeLines.push({
        jewelName: jewel.name,
        rawLine: line,
        requiredAura: parsedCond.requiredAura,
        strippedModLine: parsedCond.strippedModLine,
        active,
        mods,
      });
    }
  }

  // PASS 3: Resolve CurseLimit (including EnemyCurseLimit from Whispers of Doom / Sublime Vision / gear) and evaluate Curses/Marks
  curseLimit = playerDb.flag('CurseLimitIsMaximumPowerCharges')
    ? Math.max(
        1,
        3 + Math.round(playerDb.sum('BASE', ['MaxPowerCharges', 'PowerChargesMax'])),
      )
    : Math.max(
        1,
        1 + Math.round(playerDb.sum('BASE', ['AdditionalCurse', 'CurseLimit', 'EnemyCurseLimit'])),
      );

  for (const cand of curseCandidates) {
    evaluateCandidate(cand);
  }

  // Item Curse-on-Hit modifiers (e.g. Foulborn Uul-Netol's Kiss Vulnerability, Asenath's Gentle Touch Temporal Chains)
  if (build.game === 'poe1' && curseOnHitEntries.length > 0) {
    for (const entry of curseOnHitEntries) {
      const lowerCurse = entry.curseName.trim().toLowerCase();
      if (appliedCurseNamesLower.has(lowerCurse)) continue;
      const cDef = resolveGemFromPobRef('poe1', { nameSpec: entry.curseName });
      if (!cDef) continue;
      const isMark = cDef.tags.some((t) => t.toLowerCase() === 'mark');
      if (isMark) {
        if (appliedMarkCount >= 1) continue;
        appliedMarkCount++;
      } else {
        if (appliedHexCount >= curseLimit) continue;
        appliedHexCount++;
      }
      appliedCurseNamesLower.add(lowerCurse);
      enemyDb.setCondition('Cursed', true);
      playerDb.setCondition('EnemyCursed', true);
      if (isMark) {
        enemyDb.setCondition('Marked', true);
        playerDb.setCondition('EnemyMarked', true);
      }
      const cmods = resolveAuraLevelCompiledMods(cDef, 1);
      if (cmods && cmods.length > 0) {
        const enemyCmods = cmods.filter((m) => m.target === 'enemy');
        const curseSpecificHitEff = (() => {
          const curseKeys: string[] = [];
          const curseLabel = cDef.name.en;
          if (curseLabel) {
            curseKeys.push(`CurseEffect:${curseLabel}`);
            const noSpace = curseLabel.replace(/[^A-Za-z0-9]/g, '');
            if (noSpace && noSpace !== curseLabel) curseKeys.push(`CurseEffect:${noSpace}`);
            if (noSpace) {
              curseKeys.push(`${noSpace}CurseEffect`);
              if (isMark) {
                curseKeys.push(`MarkEffect:${curseLabel}`);
                curseKeys.push(`MarkEffect:${noSpace}`);
                curseKeys.push(`${noSpace}MarkEffect`);
              }
            }
          }
          let dbCurseEff = 0;
          for (const ck of curseKeys) {
            const res = playerDb.calcStat(ck);
            for (const s of res.sources) {
              if (s.type !== 'INC' || typeof s.value !== 'number') continue;
              const normSrc = s.source.replace(/\s*\[Implicit\]$/i, '');
              if (perSkillEffectScannedSources.has(`${lowerCurse}|${normSrc}`)) continue;
              dbCurseEff += s.value;
            }
          }
          return (perSkillEffectPct.get(lowerCurse) ?? 0) + dbCurseEff;
        })();
        const totalEff =
          (isMark ? baseMarkEffectPct : baseCurseEffectPct) +
          entry.effectPct +
          curseSpecificHitEff;
        const mult = Math.max(0, 1 + totalEff / 100);
        if (enemyCmods.length > 0) {
          injectCompiledGemMods(playerDb, enemyDb, minionDb, enemyCmods, `${entry.source} (${cDef.name.en} on Hit)`, {
            game: 'poe1',
            effectMultiplier: mult,
            scaleMore: false,
          });
        }
      }
    }
  }

  if (appliedHexCount + appliedMarkCount > 0) {
    playerDb.setMultiplier('CurseOnEnemy', build.game === 'poe2' ? appliedHexCount : appliedHexCount + appliedMarkCount);
    enemyDb.setMultiplier('CurseOnSelf', appliedHexCount + appliedMarkCount);
  }

  // POST-PASS PoE 1 Global Utility Skills, Exposure, Combustion, Bonechill, Maim, Feeding Frenzy, and Pacts
  if (build.game === 'poe1') {
    // 1. PoE 1 Exposure (strongest base per element across items, skills, and Heraldry; deduplicated with cfg.enemy*Exposure)
    const extraExposure = playerDb.sum('BASE', 'ExtraExposure');
    const exposureEffMult = Math.max(0, 1 + playerDb.sum('INC', 'ExposureEffect') / 100);
    const heraldryMap: Record<'Fire' | 'Cold' | 'Lightning', string> = {
      Fire: 'AffectedByHeraldOfAsh',
      Cold: 'AffectedByHeraldOfIce',
      Lightning: 'AffectedByHeraldOfThunder',
    };
    for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
      const heraldryBase =
        playerDb.flag(`HeraldryExposure:${el}`) &&
        (playerDb.getEvalContext().conditions[heraldryMap[el]] ||
          playerDb.getEvalContext().conditions[heraldryMap[el].replace('Of', 'of')])
          ? 10
          : 0;
      const masterBase = playerDb.flag(`MasterOfElementExposure:${el}`) ? 10 : 0;
      const bestBase = Math.max(
        itemExposureBase[el],
        skillExposureBase[el],
        heraldryBase,
        masterBase,
      );
      if (bestBase <= 0) continue;
      const cfgAlreadySet =
        el === 'Fire'
          ? Boolean(build.config.enemyFireExposure)
          : el === 'Cold'
            ? Boolean(build.config.enemyColdExposure)
            : Boolean(build.config.enemyLightningExposure);
      const fullPen = Math.floor((bestBase + extraExposure) * exposureEffMult + 1e-9);
      const base10Pen = Math.floor((10 + extraExposure) * exposureEffMult + 1e-9);
      const penToAdd = cfgAlreadySet ? Math.max(0, fullPen - base10Pen) : fullPen;
      if (penToAdd > 0) {
        enemyDb.addMod(
          mkMod(`${el}Resist`, 'BASE', -penToAdd, `${el} Exposure (${bestBase}% base)`),
        );
      }
      if (!cfgAlreadySet) {
        playerDb.setCondition(`Enemy${el}Exposure`, true);
        playerDb.setCondition('EnemyExposure', true);
        enemyDb.setCondition(`${el}Exposure`, true);
        enemyDb.setCondition('Exposure', true);
      }
    }

    // 2. Combustion Support (-10% Enemy Fire Resistance strictly when enemy is Ignited, CalcPerform.lua:2863-2873)
    const enemyIgnitedForCombustion = Boolean(
      build.config.rawInputs?.conditionEnemyIgnited ||
        (build.config as { enemyIgnited?: boolean }).enemyIgnited,
    );
    if (hasCombustionGroup && enemyIgnitedForCombustion) {
      enemyDb.addMod(mkMod('FireResist', 'BASE', -10, 'Support: Combustion'));
    }

    // 3. Non-Skitterbots Bonechill Support (PoE 3.25+: Cold Damage Taken increased by Chill Effect,
    // including Bonechill's own (24 + level)% increased Chill Effect from sup_int.lua:566)
    if (nonSkitterBonechillFound && !skitterbotAppliedBonechill) {
      const rawChillInput = build.config.rawInputs?.conditionEnemyChilledEffect;
      const chillEffMult = Math.max(
        0,
        1 +
          (playerDb.sum('INC', 'EnemyChillEffect') +
            nonSkitterBonechillAilmentInc +
            nonSkitterBonechillLevel) /
            100,
      );
      const areaChillVal = Math.min(30, Math.floor(10 * chillEffMult + 1e-9));
      const chillVal =
        typeof rawChillInput === 'number' && rawChillInput > 0
          ? Math.max(nonSkitterBonechillHasChillingArea ? areaChillVal : 0, Math.min(40, Math.floor(rawChillInput)))
          : areaChillVal;
      if (
        chillVal > 0 &&
        (nonSkitterBonechillHasChillingArea ||
          (typeof rawChillInput === 'number' && rawChillInput > 0) ||
          Boolean(build.config.rawInputs?.conditionEnemyChilled))
      ) {
        enemyDb.addMod(mkMod('ColdDamageTaken', 'INC', chillVal, 'Support: Bonechill'));
        playerDb.setCondition('EnemyChilled', true);
        enemyDb.setCondition('Chilled', true);
      }
    }

    // 4. Secondary-skill Maim Support (+10% Enemy Physical Damage Taken when Maimed)
    if (!mainGroupHasMaim && secondaryGroupMaimBonus > 0) {
      enemyDb.addMod(mkMod('PhysicalDamageTaken', 'INC', secondaryGroupMaimBonus, 'Support: Maim'));
      playerDb.setCondition('EnemyMaimed', true);
      enemyDb.setCondition('Maimed', true);
    }

    // 5. Feeding Frenzy Support on minion groups (+10% more Minion Damage, +10% inc Minion Speed)
    if (
      hasFeedingFrenzyMinionGroup &&
      build.config.rawInputs?.buffFeedingFrenzy === true &&
      !hasStatSource(minionDb, 'Damage', 'MORE', 'Feeding Frenzy')
    ) {
      minionDb.addMod(mkMod('Damage', 'MORE', 10, 'Buff: Feeding Frenzy'));
      minionDb.addMod(mkMod('Speed', 'INC', 10, 'Buff: Feeding Frenzy', ModFlag.Attack));
      minionDb.addMod(mkMod('Speed', 'INC', 10, 'Buff: Feeding Frenzy', ModFlag.Spell));
    }

    // 6. Pact of Beidat / Ghorr / K'Tash / Lycia (CalcOffence.lua:2922-2969 uptime-scaled MORE Damage)
    if (activePacts.length > 0) {
      const mainGrp = build.skills[mainGroupIndex];
      const mainActiveInst = mainGrp?.gems.find((g) => {
        if (!g.enabled) return false;
        const d = lookupGem('poe1', g.gemId);
        return Boolean(d && d.category === 'active');
      });
      const mainActiveDef = mainActiveInst ? lookupGem('poe1', mainActiveInst.gemId) : undefined;
      if (mainActiveDef) {
        const mTags = new Set(mainActiveDef.tags.map((t) => t.toLowerCase()));
        const isMainSpell = mTags.has('spell') && !mTags.has('brand');
        if (isMainSpell) {
          const isMainVaal = mTags.has('vaal') || /^vaal\s+/i.test(mainActiveDef.name.en);
          const isMainChannel = mTags.has('channelling') || mTags.has('channeling');
          const isMainProjOrChainOrArea =
            mTags.has('projectile') || mTags.has('chaining') || mTags.has('area');
          const isMainDot =
            mTags.has('damage_over_time') ||
            mTags.has('dot') ||
            mainActiveDef.skillTypes?.some(type => /^DamageOverTime$/i.test(type)) ||
            Boolean(mainActiveDef.skillData?.baseDotDamage);

          // Estimate main spell cast speed & repeats for PoB Pact uptime calculation
          // (CalcOffence.lua:2940 includes ActionSpeed + Onslaught/Frenzy cast speed)
          const baseCastTime = Math.max(0.1, mainActiveDef.castTime ?? 0.7);
          let spellSpdInc = playerDb.sum('INC', 'Speed', ModFlag.Spell, KeywordFlag.Spell);
          const spellSpdMore = playerDb.more('Speed', ModFlag.Spell, KeywordFlag.Spell);
          const actionSpeedMult = Math.max(0.1, 1 + playerDb.sum('INC', 'ActionSpeed') / 100);
          const hasOnslaughtSpeedAlready = hasStatSource(playerDb, 'Speed', 'INC', 'Onslaught');
          if (!hasOnslaughtSpeedAlready) {
            const hasSilverFlask = Object.entries(build.equipped).some(([slot, itemId]) => {
              if (!itemId || !/^Flask\s+\d$/i.test(slot)) return false;
              const it = build.items[itemId];
              return Boolean(it && /\bsilver flask\b/i.test(`${it.name} ${it.baseName}`));
            });
            if (build.config.onslaught || playerDb.getEvalContext().conditions.Onslaught || hasSilverFlask) {
              const onslaughtEff = Math.max(0, 1 + playerDb.sum('INC', 'OnslaughtEffect') / 100);
              spellSpdInc += Math.floor(20 * onslaughtEff + 1e-9);
            }
          }
          if (build.config.useFrenzyCharges && !hasStatSource(playerDb, 'Speed', 'INC', 'Frenzy')) {
            const frenzyCount = Math.max(
              0,
              build.config.frenzyCharges ?? (3 + playerDb.sum('BASE', 'FrenzyChargesMax')),
            );
            spellSpdInc += frenzyCount * 4;
          }
          let echoSpeedMult = 1;
          let repeats = 1;
          for (const gem of mainGrp?.gems ?? []) {
            if (!gem.enabled) continue;
            const def = lookupGem('poe1', gem.gemId);
            const name = def ? stripSupportSuffix(def.name.en) : '';
            if (!def || !['spell echo', 'awakened spell echo', 'greater spell echo'].includes(name)) continue;
            const level = gem.level + resolveGemBonuses(def, playerDb, []).levelBonus;
            const mods = resolveAuraLevelCompiledMods(def, level) ?? [];
            const speed = mods.filter((m) => m.name === 'Speed' && m.type === 'MORE' && typeof m.value === 'number');
            echoSpeedMult *= speed.length ? speed.reduce((mult, m) => mult * (1 + Number(m.value) / 100), 1) : 1.54;
            const count = mods.find((m) => m.name === 'RepeatCount' && m.type === 'BASE');
            repeats += typeof count?.value === 'number' ? count.value : name === 'greater spell echo' ? 2 : 1;
          }
          const estMainSpeed =
            (1 / baseCastTime) *
            Math.max(0.1, 1 + spellSpdInc / 100) *
            spellSpdMore *
            actionSpeedMult *
            echoSpeedMult;
          const empoweredUseRate = estMainSpeed / repeats;
          const pactMaxHit = Boolean(build.config.rawInputs?.conditionPactMaxHit) || build.config.rawInputs?.pactMode === 'MAX';

          const appliedPactKeys = new Set<string>();
          for (const pact of activePacts) {
            if (appliedPactKeys.has(pact.key)) continue;
            const applies =
              (pact.key === 'Beidat' && !isMainVaal && !isMainChannel && isMainProjOrChainOrArea) ||
              (pact.key === 'Ghorr' && !isMainVaal && isMainDot) ||
              (pact.key === 'Ktash' && isMainVaal) ||
              (pact.key === 'Lycia' && !isMainVaal && isMainChannel);
            if (!applies) continue;
            appliedPactKeys.add(pact.key);

            const baseCd = pact.key === 'Ktash' ? 6 : 4;
            const qualCdr = pact.key === 'Ktash' ? Math.floor(pact.effQuality * 0.5) : 0;
            const totalCdr = Math.max(
              -50,
              playerDb.sum('INC', 'CooldownRecovery') + pact.groupCdrInc + qualCdr,
            );
            const cooldown = baseCd / Math.max(0.1, 1 + totalCdr / 100);
            const pactCastRate =
              (1 / 0.8) * Math.max(0.1, 1 + spellSpdInc / 100) * spellSpdMore * actionSpeedMult;
            const pactCastTime = 1 / Math.min(pactCastRate, 30.303);
            const count =
              pact.key === 'Beidat'
                ? 6 + Math.floor(pact.effQuality * 0.1 + 1e-9)
                : pact.key === 'Ktash'
                  ? 1
                  : 3;
            const uptime =
              empoweredUseRate <= 0
                ? 1
                : Math.min(1, count / empoweredUseRate / (cooldown + pactCastTime));
            const effectMult = pactMaxHit ? 1 : uptime;
            if (pact.key === 'Beidat') {
              playerDb.addMod(mkMod('BeidatPactEffect', 'BASE', effectMult, 'Pact of Beidat uptime'));
            }
            const rawMore =
              pact.key === 'Beidat'
                ? 15 + pact.effLevel
                : pact.key === 'Ktash'
                  ? 9 + pact.effLevel
                  : 40;
            const scaledMore = Math.round(rawMore * effectMult * 100) / 100;
            if (scaledMore > 0) {
              const modFlags = pact.key === 'Ghorr' ? ModFlag.Dot : 0;
              const modKw = pact.key === 'Beidat' ? KeywordFlag.Hit | KeywordFlag.Ailment : 0;
              const modTags =
                pact.key === 'Ktash'
                  ? [{ type: 'SkillType' as const, skillType: 'Vaal' }]
                  : undefined;
              playerDb.addMod({
                ...mkMod('Damage', 'MORE', scaledMore, `Uptime Scaled ${pact.name}`, modFlags, modKw),
                ...(modTags ? { tags: modTags } : {}),
              });
            }
          }
        }
      }
    }
  }

  const countedAuraNames = new Set(auras.filter((aura) => {
    if (!aura.isAura || !aura.appliesToPlayer) return false;
    const def = lookupGem(build.game, aura.gemId);
    return build.game !== 'poe1' || !def?.skillTypes?.length ||
      def.skillTypes.some((type) => type.toLowerCase() === 'aura');
  }).map((aura) => (aura.canonicalAuraName ?? aura.gemName).replace(/^Vaal\s+/i, '').toLowerCase()));

  return {
    playerDb,
    minionDb,
    enemyDb,
    hasHandOfPhrecia: auraRestrict.onlyAllies || auraRestrict.onlyYouAndLinked,
    activeAurasAffectingPlayer,
    activeAurasAffectingMinions,
    activeAurasAll,
    auras,
    auraCountAffectingPlayer: countedAuraNames.size,
    manaReservations,
    lifeReservations,
    totalManaReservedPct: Math.round(totalManaReservedPct * 100) / 100,
    totalManaReservedFlat,
    totalLifeReservedPct: Math.round(totalLifeReservedPct * 100) / 100,
    totalLifeReservedFlat,
    totalSpiritReserved,
    watchersEyeLines,
    watchersEyeMods,
  };
}
