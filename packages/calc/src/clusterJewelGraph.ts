/** PoE 1 cluster jewel parsing, subgraph synthesis and passive placement geometry. */
import { KeywordFlag, ModFlag, type Item, type Mod, type PassiveNode } from '@webpob/core';
import { getClusterNotable, type ClusterNotableDef } from '@webpob/data';
import { parseModLines } from './modParser.js';
import { collectCleanItemLines, mkMod } from './reservationHelpers.js';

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
export const POE1_CLUSTER_NOTABLE_ORDER_LIST: readonly string[] = [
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

export const CLUSTER_SIZE_LABELS: readonly ClusterJewelSize[] = ['Small', 'Medium', 'Large'];

export const CLUSTER_TEMPLATES: Record<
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

export function detectClusterJewelSizeIndex(jewel: Item, totalAdded: number, socketCount: number): ClusterJewelSizeIndex {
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

export interface ParsedClusterJewelMeta {
  sizeIndex: ClusterJewelSizeIndex;
  size: ClusterJewelSize;
  totalAdded: number;
  socketCount: number;
  smallEffectPct: number;
  notableNames: string[];
  smallGrants: string[];
}

export function parseClusterJewelMeta(jewel: Item): ParsedClusterJewelMeta {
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

export function orderNotablesForPlacement(notableNames: readonly string[]): string[] {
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

export function subgraphKey(
  largeSocketIndex: number,
  mediumSocketIndex: number,
  sizeIndex: ClusterJewelSizeIndex,
): string {
  return `${largeSocketIndex}:${mediumSocketIndex}:${sizeIndex}`;
}

// Large cluster socket positions -> PoB1 child expansionJewel.index (`getJewels = { 0, 2, 1 }` for `{ 4, 8, 6 }`)
export const LARGE_SOCKET_NODE_INDEX_TO_MED_INDEX: Readonly<Record<number, number>> = {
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
