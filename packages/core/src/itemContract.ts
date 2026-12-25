/**
 * Shared authoritative contracts for PoB item modifier metadata tags, active variant filtering,
 * and PoE 1 Cluster Jewel 42-socket expansion hierarchy & bitfield node IDs.
 *
 * Consumed across `@webpob/codec`, `@webpob/calc`, and `@webpob/web` so calculation,
 * serialization, passive-tree canvas synthesis, and equipment UIs never diverge.
 */
import type { Item } from './types.js';

const POB_TAG_BLOCK_RE = /\{[^}]*\}/g;
const CRAFTED_TAG_RE = /\{crafted\}/i;
const FRACTURED_TAG_RE = /\{fractured\}/i;
const DESECRATED_TAG_RE = /\{desecrated\}/i;
const ENCHANT_TAG_RE = /\{enchant\}/i;
const MUTATED_TAG_RE = /\{mutated\}/i;
const BLOODFORGED_TAG_RE = /\{bloodforged\}/i;
const VEILED_TAG_RE = /\{veiled\}/i;
const VARIANT_TAG_RE = /\{variant:([\d,\s]+)\}/i;

export interface DisplayItemModEntry {
  /** Clean modifier text with all `{crafted}`, `{fractured}`, `{tags:...}`, `{range:...}`, `{variant:...}` tags stripped. */
  text: string;
  /** True when `{crafted}` appears anywhere among the modifier's PoB metadata tags (including `{tags:life}{crafted}`). */
  isCrafted: boolean;
  /** True when `{fractured}` appears anywhere among the modifier's PoB metadata tags. */
  isFractured: boolean;
  /** True when the modifier carries desecration metadata. */
  isDesecrated?: boolean;
  /** True when the modifier carries `{enchant}` (e.g. PoE 2 corrupted enchantment or anointment). */
  isEnchant?: boolean;
  /** True when the modifier carries `{mutated}` (e.g. PoE 2 Vaal Cultivation Orb mutated modifier). */
  isMutated?: boolean;
  /** True when the modifier carries `{bloodforged}` (PoE 2 Bloodforged / Bloodmarked modifier). */
  isBloodforged?: boolean;
  /** True when the modifier carries `{veiled}` (PoE 1 Syndicate Veiled modifier). */
  isVeiled?: boolean;
}

/**
 * Strips all PoB curly-brace metadata tags (`{crafted}`, `{fractured}`, `{enchant}`, `{rune}`,
 * `{mutated}`, `{crucible}`, `{custom}`, `{tags:...}`, `{range:...}`, `{variant:...}`, etc.)
 * and trims surrounding whitespace.
 */
export function stripItemModTags(line: string): string {
  if (typeof line !== 'string' || !line) return '';
  return line.replace(POB_TAG_BLOCK_RE, '').trim();
}

/** Returns true if `line` carries a `{crafted}` tag (even after `{tags:...}` or `{variant:...}`). */
export function isCraftedModLine(line: string): boolean {
  return typeof line === 'string' && CRAFTED_TAG_RE.test(line);
}

/** Returns true if `line` carries a `{fractured}` tag. */
export function isFracturedModLine(line: string): boolean {
  return typeof line === 'string' && FRACTURED_TAG_RE.test(line);
}

/** Returns true if `line` carries a `{desecrated}` tag. */
export function isDesecratedModLine(line: string): boolean {
  return typeof line === 'string' && DESECRATED_TAG_RE.test(line);
}

/** Returns true if `line` carries an `{enchant}` tag. */
export function isEnchantModLine(line: string): boolean {
  return typeof line === 'string' && ENCHANT_TAG_RE.test(line);
}

/** Returns true if `line` carries a `{mutated}` tag. */
export function isMutatedModLine(line: string): boolean {
  return typeof line === 'string' && MUTATED_TAG_RE.test(line);
}

/** Returns true if `line` carries a `{bloodforged}` tag. */
export function isBloodforgedModLine(line: string): boolean {
  return typeof line === 'string' && BLOODFORGED_TAG_RE.test(line);
}

/** Returns true if `line` carries a `{veiled}` tag. */
export function isVeiledModLine(line: string): boolean {
  return typeof line === 'string' && VEILED_TAG_RE.test(line);
}

/**
 * Checks whether a modifier line's `{variant:1,2}` tag (if still present) matches `activeVariant`
 * (either a single variant index or a list of active grouped variant indices).
 * Lines without `{variant:...}` or items without an `activeVariant` always return `true`.
 */
export function isVariantActiveForItem(
  rawLine: string,
  activeVariant?: number | readonly number[],
): boolean {
  if (typeof rawLine !== 'string') return false;
  const activeList = Array.isArray(activeVariant)
    ? activeVariant.filter((num): num is number => typeof num === 'number' && Number.isFinite(num))
    : typeof activeVariant === 'number' && Number.isFinite(activeVariant)
      ? [activeVariant]
      : [];
  if (activeList.length === 0) return true;
  const match = rawLine.match(VARIANT_TAG_RE);
  if (!match?.[1]) return true;
  const variants = match[1]
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((num) => Number.isFinite(num));
  return variants.length === 0 || variants.some((v) => activeList.includes(v));
}

/**
 * Extracts clean, active modifier lines from an item's implicits, explicits, or both:
 * 1. Splits multi-line strings safely.
 * 2. Filters out inactive `{variant:...}` lines when `item.variant` / `item.selectedVariant` / `item.variantAlts` is defined.
 * 3. Strips all `{...}` PoB metadata tags via `stripItemModTags`.
 */
export function getCleanItemModLines(
  item:
    | (Pick<Item, 'implicits' | 'explicits'> & {
        variant?: number;
        selectedVariant?: number;
        variantAlts?: readonly number[];
      })
    | null
    | undefined,
  section: 'implicits' | 'explicits' | 'all' = 'all',
): string[] {
  if (!item) return [];
  const safeImplicits = Array.isArray(item.implicits) ? item.implicits : [];
  const safeExplicits = Array.isArray(item.explicits) ? item.explicits : [];
  const rawList =
    section === 'implicits'
      ? safeImplicits
      : section === 'explicits'
        ? safeExplicits
        : [...safeImplicits, ...safeExplicits];
  const primaryVariant = item.selectedVariant ?? item.variant;
  const activeVariants: number[] = [];
  if (typeof primaryVariant === 'number' && Number.isFinite(primaryVariant)) {
    activeVariants.push(primaryVariant);
  }
  if (Array.isArray(item.variantAlts)) {
    for (const v of item.variantAlts) {
      if (typeof v === 'number' && Number.isFinite(v) && !activeVariants.includes(v)) {
        activeVariants.push(v);
      }
    }
  }
  const out: string[] = [];
  for (const rawEntry of rawList) {
    if (typeof rawEntry !== 'string') continue;
    for (const rawLine of rawEntry.split(/\r?\n/)) {
      if (!isVariantActiveForItem(rawLine, activeVariants.length > 0 ? activeVariants : undefined)) continue;
      const clean = stripItemModTags(rawLine);
      if (clean) out.push(clean);
    }
  }
  return out;
}

/**
 * Converts raw item modifier lines into structured display entries with `isCrafted` / `isFractured`
 * metadata preserved and all `{...}` tags stripped from `text`.
 */
export function getDisplayItemModEntries(
  lines: readonly string[],
  activeVariant?: number | readonly number[],
): DisplayItemModEntry[] {
  if (!Array.isArray(lines)) return [];
  const out: DisplayItemModEntry[] = [];
  for (const rawEntry of lines) {
    if (typeof rawEntry !== 'string') continue;
    for (const rawLine of rawEntry.split(/\r?\n/)) {
      if (!isVariantActiveForItem(rawLine, activeVariant)) continue;
      const text = stripItemModTags(rawLine);
      if (!text) continue;
      out.push({
        text,
        isCrafted: isCraftedModLine(rawLine),
        isFractured: isFracturedModLine(rawLine),
        ...(isDesecratedModLine(rawLine) ? { isDesecrated: true } : {}),
        ...(isEnchantModLine(rawLine) ? { isEnchant: true } : {}),
        ...(isMutatedModLine(rawLine) ? { isMutated: true } : {}),
        ...(isBloodforgedModLine(rawLine) ? { isBloodforged: true } : {}),
        ...(isVeiledModLine(rawLine) ? { isVeiled: true } : {}),
      });
    }
  }
  return out;
}

// ============================================================================
// PoE 1 Cluster Jewel Expansion Socket Hierarchy & Bitfield Node ID Contract
// ============================================================================

export const CLUSTER_NODE_SIGNAL_BIT = 0x10000;

export type ClusterJewelSize = 'Small' | 'Medium' | 'Large';
export type ClusterJewelSizeIndex = 0 | 1 | 2;

export const CLUSTER_SIZE_LABELS: readonly ClusterJewelSize[] = ['Small', 'Medium', 'Large'];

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
 * The 36 nested Medium (`socketSize = 1`) and Small (`socketSize = 0`) expansion socket IDs (`< 65536`).
 * Used by both `pobCode.ts` (lossless XML round-trip) and `PassiveTreeCanvas` (static proxy hiding).
 */
export const POE1_NESTED_EXPANSION_SOCKET_IDS: ReadonlySet<number> = new Set<number>(
  Object.entries(POE1_EXPANSION_SOCKETS)
    .filter(([, spec]) => spec.socketSize < 2)
    .map(([id]) => Number(id)),
);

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

export interface ClusterTemplateSpec {
  size: ClusterJewelSize;
  smallIndices: readonly number[];
  notableIndices: readonly number[];
  socketIndices: readonly number[];
  totalIndices: number;
  skillsPerOrbit: number;
}

export const CLUSTER_TEMPLATES: Readonly<Record<ClusterJewelSizeIndex, ClusterTemplateSpec>> = {
  0: {
    size: 'Small',
    smallIndices: [0, 4, 2],
    notableIndices: [4],
    socketIndices: [4],
    totalIndices: 6,
    skillsPerOrbit: 6,
  },
  1: {
    size: 'Medium',
    smallIndices: [0, 6, 8, 4, 10, 2],
    notableIndices: [6, 10, 2, 0],
    socketIndices: [6],
    totalIndices: 12,
    skillsPerOrbit: 16,
  },
  2: {
    size: 'Large',
    smallIndices: [0, 4, 6, 8, 10, 2, 7, 5, 9, 3, 11, 1],
    notableIndices: [6, 4, 8, 10, 2],
    socketIndices: [4, 8, 6],
    totalIndices: 12,
    skillsPerOrbit: 16,
  },
};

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
