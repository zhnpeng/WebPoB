/**
 * PoE 1 Cluster Jewel Subgraph Geometry, Multi-Level Socket Hierarchy & Interactive Allocation.
 *
 * Bit-exact alignment with upstream PathOfBuilding (`Classes/PassiveSpec.lua:BuildSubgraph`,
 * `Classes/PassiveTree.lua:ProcessNode`, and `Data/ClusterJewels.lua`):
 * - Uses official PoE 1 `orbitRadii` (`Large = 335`, `Medium = 162`, `Small = 82`) instead of a uniform radius.
 * - Positions every Large, Medium, and Small subgraph at its exact proxy group `(proxyX, proxyY)` with
 *   exact `orbitOffsets` and PoE 1 non-uniform 16-slot orbit angles.
 * - Binds synthesized child jewel sockets to their real official expansion socket IDs (`< 65536`) so
 *   nested Medium/Small Cluster Jewels and regular/unique Jewels render, hover, click, and round-trip cleanly.
 */
import type { Build, Item, Locale, PassiveNode, PassiveTreeData } from '@webpob/core';
import { getClusterNotable } from '@webpob/data';
import { localizeText, uiText } from '@webpob/i18n';

export const CLUSTER_NODE_SIGNAL_BIT = 0x10000;

export type ClusterJewelSize = 'Small' | 'Medium' | 'Large';
export type ClusterJewelSizeIndex = 0 | 1 | 2;

export interface ExpansionSocketProxySpec {
  socketSize: ClusterJewelSizeIndex;
  largeSocketIndex: number;
  mediumSocketIndex: number;
  /** Child slot index within parent (`0..2` for Medium under Large; `0` for Small under Medium). */
  childIndex: number;
  parentSocketId?: number;
  outerSocketId: number;
  /** Official PoE 1 3.30 proxy group center X/Y from `TreeData/3_30/tree.lua`. */
  proxyX: number;
  proxyY: number;
  /** Official `Data/ClusterJewels.lua` `orbitOffsets[proxyNodeId][sizeIndex]` (`[smallOff, medOff, largeOff]`). */
  orbitOffsets: readonly [number, number, number];
}

const OUTER_SOCKET_330_REF: Readonly<Record<number, { x: number; y: number }>> = {
  7960: { x: -4324, y: -7616 },
  46882: { x: 4334, y: 7849 },
  55190: { x: -8032, y: -116 },
  2491: { x: -4555, y: 7722 },
  32763: { x: 8038, y: 130 },
  21984: { x: 4503, y: -7493 },
};

/**
 * Complete 42-socket PoE 1 expansion jewel socket table (6 outer Large + 18 nested Medium + 18 nested Small).
 */
export const POE1_EXPANSION_SOCKET_PROXIES: Readonly<Record<number, ExpansionSocketProxySpec>> = {
  // 6 Outer Large Jewel Sockets (socketSize = 2)
  7960: { socketSize: 2, largeSocketIndex: 0, mediumSocketIndex: 0, childIndex: 0, outerSocketId: 7960, proxyX: -4708.05, proxyY: -8281.17, orbitOffsets: [3, 5, 5] },
  46882: { socketSize: 2, largeSocketIndex: 1, mediumSocketIndex: 0, childIndex: 1, outerSocketId: 46882, proxyX: 4715.0, proxyY: 8517.45, orbitOffsets: [0, 11, 11] },
  55190: { socketSize: 2, largeSocketIndex: 2, mediumSocketIndex: 0, childIndex: 2, outerSocketId: 55190, proxyX: -8798.67, proxyY: -116.19, orbitOffsets: [2, 3, 3] },
  2491: { socketSize: 2, largeSocketIndex: 3, mediumSocketIndex: 0, childIndex: 3, outerSocketId: 2491, proxyX: -4938.1, proxyY: 8386.24, orbitOffsets: [1, 1, 1] },
  32763: { socketSize: 2, largeSocketIndex: 4, mediumSocketIndex: 0, childIndex: 4, outerSocketId: 32763, proxyX: 8807.45, proxyY: 129.81, orbitOffsets: [5, 9, 9] },
  21984: { socketSize: 2, largeSocketIndex: 5, mediumSocketIndex: 0, childIndex: 5, outerSocketId: 21984, proxyX: 4887.73, proxyY: -8158.76, orbitOffsets: [4, 7, 7] },

  // 18 Nested Medium Jewel Sockets (socketSize = 1)
  29712: { socketSize: 1, largeSocketIndex: 0, mediumSocketIndex: 0, childIndex: 0, parentSocketId: 7960, outerSocketId: 7960, proxyX: -5519.05, proxyY: -8281.17, orbitOffsets: [2, 3, 3] },
  48679: { socketSize: 1, largeSocketIndex: 0, mediumSocketIndex: 1, childIndex: 1, parentSocketId: 7960, outerSocketId: 7960, proxyX: -5113.54, proxyY: -8983.51, orbitOffsets: [3, 5, 5] },
  9408: { socketSize: 1, largeSocketIndex: 0, mediumSocketIndex: 2, childIndex: 2, parentSocketId: 7960, outerSocketId: 7960, proxyX: -4302.55, proxyY: -8983.51, orbitOffsets: [3, 7, 7] },

  22994: { socketSize: 1, largeSocketIndex: 1, mediumSocketIndex: 0, childIndex: 0, parentSocketId: 46882, outerSocketId: 46882, proxyX: 5528.0, proxyY: 8517.45, orbitOffsets: [5, 9, 9] },
  40400: { socketSize: 1, largeSocketIndex: 1, mediumSocketIndex: 1, childIndex: 1, parentSocketId: 46882, outerSocketId: 46882, proxyX: 5121.5, proxyY: 9221.52, orbitOffsets: [5, 11, 11] },
  46393: { socketSize: 1, largeSocketIndex: 1, mediumSocketIndex: 2, childIndex: 2, parentSocketId: 46882, outerSocketId: 46882, proxyX: 4308.13, proxyY: 9222.16, orbitOffsets: [0, 1, 1] },

  49080: { socketSize: 1, largeSocketIndex: 2, mediumSocketIndex: 0, childIndex: 0, parentSocketId: 55190, outerSocketId: 55190, proxyX: -9204.17, proxyY: 586.16, orbitOffsets: [1, 1, 1] },
  17219: { socketSize: 1, largeSocketIndex: 2, mediumSocketIndex: 1, childIndex: 1, parentSocketId: 55190, outerSocketId: 55190, proxyX: -9609.67, proxyY: -116.19, orbitOffsets: [2, 3, 3] },
  44169: { socketSize: 1, largeSocketIndex: 2, mediumSocketIndex: 2, childIndex: 2, parentSocketId: 55190, outerSocketId: 55190, proxyX: -9204.17, proxyY: -818.53, orbitOffsets: [3, 5, 5] },

  10532: { socketSize: 1, largeSocketIndex: 3, mediumSocketIndex: 0, childIndex: 0, parentSocketId: 2491, outerSocketId: 2491, proxyX: -4532.6, proxyY: 9088.58, orbitOffsets: [5, 11, 11] },
  23756: { socketSize: 1, largeSocketIndex: 3, mediumSocketIndex: 1, childIndex: 1, parentSocketId: 2491, outerSocketId: 2491, proxyX: -5343.6, proxyY: 9088.58, orbitOffsets: [1, 1, 1] },
  46519: { socketSize: 1, largeSocketIndex: 3, mediumSocketIndex: 2, childIndex: 2, parentSocketId: 2491, outerSocketId: 2491, proxyX: -5749.1, proxyY: 8386.24, orbitOffsets: [2, 3, 3] },

  6910: { socketSize: 1, largeSocketIndex: 4, mediumSocketIndex: 0, childIndex: 0, parentSocketId: 32763, outerSocketId: 32763, proxyX: 9213.95, proxyY: -574.26, orbitOffsets: [4, 7, 7] },
  49684: { socketSize: 1, largeSocketIndex: 4, mediumSocketIndex: 1, childIndex: 1, parentSocketId: 32763, outerSocketId: 32763, proxyX: 9620.45, proxyY: 129.81, orbitOffsets: [5, 9, 9] },
  33753: { socketSize: 1, largeSocketIndex: 4, mediumSocketIndex: 2, childIndex: 2, parentSocketId: 32763, outerSocketId: 32763, proxyX: 9213.95, proxyY: 833.89, orbitOffsets: [5, 11, 11] },

  64583: { socketSize: 1, largeSocketIndex: 5, mediumSocketIndex: 0, childIndex: 0, parentSocketId: 21984, outerSocketId: 21984, proxyX: 4481.73, proxyY: -8861.99, orbitOffsets: [3, 5, 5] },
  61288: { socketSize: 1, largeSocketIndex: 5, mediumSocketIndex: 1, childIndex: 1, parentSocketId: 21984, outerSocketId: 21984, proxyX: 5293.73, proxyY: -8861.99, orbitOffsets: [4, 7, 7] },
  13170: { socketSize: 1, largeSocketIndex: 5, mediumSocketIndex: 2, childIndex: 2, parentSocketId: 21984, outerSocketId: 21984, proxyX: 5699.73, proxyY: -8158.76, orbitOffsets: [5, 9, 9] },

  // 18 Nested Small Jewel Sockets (socketSize = 0)
  12613: { socketSize: 0, largeSocketIndex: 0, mediumSocketIndex: 0, childIndex: 0, parentSocketId: 29712, outerSocketId: 7960, proxyX: -6066.06, proxyY: -8240.17, orbitOffsets: [1, 1, 1] },
  16218: { socketSize: 0, largeSocketIndex: 0, mediumSocketIndex: 1, childIndex: 0, parentSocketId: 48679, outerSocketId: 7960, proxyX: -5422.56, proxyY: -9436.75, orbitOffsets: [2, 2, 2] },
  2311: { socketSize: 0, largeSocketIndex: 0, mediumSocketIndex: 2, childIndex: 0, parentSocketId: 9408, outerSocketId: 7960, proxyX: -4064.55, proxyY: -9477.75, orbitOffsets: [3, 3, 3] },

  61305: { socketSize: 0, largeSocketIndex: 1, mediumSocketIndex: 0, childIndex: 0, parentSocketId: 22994, outerSocketId: 46882, proxyX: 6077.01, proxyY: 8476.45, orbitOffsets: [4, 4, 4] },
  12161: { socketSize: 0, largeSocketIndex: 1, mediumSocketIndex: 1, childIndex: 0, parentSocketId: 40400, outerSocketId: 46882, proxyX: 5431.51, proxyY: 9676.49, orbitOffsets: [5, 5, 5] },
  3109: { socketSize: 0, largeSocketIndex: 1, mediumSocketIndex: 2, childIndex: 0, parentSocketId: 46393, outerSocketId: 46882, proxyX: 4069.13, proxyY: 9718.12, orbitOffsets: [0, 0, 0] },

  24970: { socketSize: 0, largeSocketIndex: 2, mediumSocketIndex: 0, childIndex: 0, parentSocketId: 49080, outerSocketId: 55190, proxyX: -9442.17, proxyY: 1080.39, orbitOffsets: [0, 0, 0] },
  36931: { socketSize: 0, largeSocketIndex: 2, mediumSocketIndex: 1, childIndex: 0, parentSocketId: 17219, outerSocketId: 55190, proxyX: -10156.7, proxyY: -75.19, orbitOffsets: [1, 1, 1] },
  14993: { socketSize: 0, largeSocketIndex: 2, mediumSocketIndex: 2, childIndex: 0, parentSocketId: 44169, outerSocketId: 55190, proxyX: -9513.17, proxyY: -1271.76, orbitOffsets: [2, 2, 2] },

  23984: { socketSize: 0, largeSocketIndex: 3, mediumSocketIndex: 0, childIndex: 0, parentSocketId: 10532, outerSocketId: 2491, proxyX: -4223.59, proxyY: 9541.8, orbitOffsets: [5, 5, 5] },
  51198: { socketSize: 0, largeSocketIndex: 3, mediumSocketIndex: 1, childIndex: 0, parentSocketId: 23756, outerSocketId: 2491, proxyX: -5581.6, proxyY: 9582.81, orbitOffsets: [0, 0, 0] },
  61666: { socketSize: 0, largeSocketIndex: 3, mediumSocketIndex: 2, childIndex: 0, parentSocketId: 46519, outerSocketId: 2491, proxyX: -6296.12, proxyY: 8427.24, orbitOffsets: [1, 1, 1] },

  18436: { socketSize: 0, largeSocketIndex: 4, mediumSocketIndex: 0, childIndex: 0, parentSocketId: 6910, outerSocketId: 32763, proxyX: 9452.95, proxyY: -1070.22, orbitOffsets: [3, 3, 3] },
  11150: { socketSize: 0, largeSocketIndex: 4, mediumSocketIndex: 1, childIndex: 0, parentSocketId: 49684, outerSocketId: 32763, proxyX: 10169.5, proxyY: 88.81, orbitOffsets: [4, 4, 4] },
  22748: { socketSize: 0, largeSocketIndex: 4, mediumSocketIndex: 2, childIndex: 0, parentSocketId: 33753, outerSocketId: 32763, proxyX: 9523.96, proxyY: 1288.85, orbitOffsets: [5, 5, 5] },

  9797: { socketSize: 0, largeSocketIndex: 5, mediumSocketIndex: 0, childIndex: 0, parentSocketId: 64583, outerSocketId: 21984, proxyX: 4172.23, proxyY: -9316.08, orbitOffsets: [2, 2, 2] },
  41876: { socketSize: 0, largeSocketIndex: 5, mediumSocketIndex: 1, childIndex: 0, parentSocketId: 61288, outerSocketId: 21984, proxyX: 5532.23, proxyY: -9357.08, orbitOffsets: [3, 3, 3] },
  59585: { socketSize: 0, largeSocketIndex: 5, mediumSocketIndex: 2, childIndex: 0, parentSocketId: 13170, outerSocketId: 21984, proxyX: 6247.75, proxyY: -8199.76, orbitOffsets: [4, 4, 4] },
};

/**
 * Set of nested proxy-only expansion sockets (`socketSize < 2`) that MUST be hidden from static
 * base-tree rendering in `PassiveTreeCanvas` and synthesized dynamically only when a parent Cluster Jewel exists.
 */
export const POE1_NESTED_PROXY_SOCKET_IDS: ReadonlySet<number> = new Set<number>(
  Object.entries(POE1_EXPANSION_SOCKET_PROXIES)
    .filter(([, spec]) => spec.socketSize < 2)
    .map(([id]) => Number(id)),
);

const CHILD_SOCKET_BY_PARENT_AND_IDX = new Map<string, number>();
for (const [idStr, spec] of Object.entries(POE1_EXPANSION_SOCKET_PROXIES)) {
  if (spec.parentSocketId !== undefined) {
    CHILD_SOCKET_BY_PARENT_AND_IDX.set(`${spec.parentSocketId}:${spec.childIndex}`, Number(idStr));
  }
}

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

const NOTABLE_SORT_MAP: ReadonlyMap<string, number> = (() => {
  const m = new Map<string, number>();
  POE1_CLUSTER_NOTABLE_ORDER_LIST.forEach((name, idx) => {
    const k = name.toLowerCase();
    if (!m.has(k)) m.set(k, idx);
  });
  return m;
})();

const CLUSTER_KEYSTONE_NAMES = new Set<string>([
  'hollow palm technique',
  'secrets of suffering',
  'disciple of kitava',
  'lone messenger',
  'kineticism',
  "nature's patience",
  "veteran's awareness",
]);

const CLUSTER_SIZE_LABELS: readonly ClusterJewelSize[] = ['Small', 'Medium', 'Large'];

/** Official PoE 1 `orbitRadii` for cluster `nodeOrbit = sizeIndex + 1` (`[82, 162, 335]`). */
export const POE1_CLUSTER_ORBIT_RADII: Readonly<Record<ClusterJewelSizeIndex, number>> = {
  0: 82,
  1: 162,
  2: 335,
};

const COMPACT_CLUSTER_ORBIT_RADII: Readonly<Record<ClusterJewelSizeIndex, number>> = {
  0: 22,
  1: 36,
  2: 62,
};

const CLUSTER_TEMPLATES: Record<
  ClusterJewelSizeIndex,
  {
    size: ClusterJewelSize;
    smallIndices: readonly number[];
    notableIndices: readonly number[];
    socketIndices: readonly number[];
    totalIndices: number;
    skillsPerOrbit: number;
  }
> = {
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

const TRANSLATE_12_TO_16: readonly number[] = [0, 1, 3, 4, 5, 7, 8, 9, 11, 12, 13, 15];
const ORBIT_16_ANGLES_DEG: readonly number[] = [
  0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330,
];

function stripPobItemTags(line: string): string {
  return line.replace(/\{[^}]*\}/g, '').trim();
}

export function isJewelItem(item: Item | undefined | null): boolean {
  if (!item) return false;
  if (isClusterJewelItem(item)) return true;
  const base = item.baseName.trim();
  if (/\bjewel\b/i.test(base)) return true;
  // PoE 2 passive tree jewels (Ruby, Emerald, Sapphire, Diamond, Time-Lost *) — never rings/flasks
  if (
    !/\b(?:ring|flask|amulet|belt|buckler|shield|sceptre|wand)\b/i.test(base) &&
    /^(?:(?:Time-Lost|失落的)\s*)?(?:Diamond|Emerald|Ruby|Sapphire|宝钻|翡翠|红玉|蓝玉|寶鑽|紅玉|藍玉)$/i.test(base)
  ) {
    return true;
  }
  return false;
}

export function isClusterJewelItem(item: Item | undefined | null): boolean {
  if (!item) return false;
  const lowerBase = item.baseName.toLowerCase();
  const lowerName = item.name.toLowerCase();
  if (lowerBase.includes('cluster jewel') || lowerBase.includes('星团珠宝') || lowerBase.includes('星團珠寶') || lowerName === 'voices') {
    return true;
  }
  for (const raw of [...item.implicits, ...item.explicits]) {
    const l = stripPobItemTags(raw);
    if (
      /^Adds \d+ Passive Skills$/i.test(l) ||
      /^Adds \d+ Jewel Socket(?: Passive Skills)?s?$/i.test(l) ||
      /^Added Small Passive Skills (?:also )?grant:/i.test(l)
    ) {
      return true;
    }
  }
  return false;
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
  return CLUSTER_NODE_SIGNAL_BIT | (outer << 11) | (med << 9) | (large << 6) | (size << 4) | idx;
}

function scaleClusterGrantLine(line: string, smallEffectPct: number): string {
  if (smallEffectPct <= 0) return line;
  const mult = 1 + smallEffectPct / 100;
  return line.replace(/([+-]?)(\d+(?:\.\d+)?)/g, (_all, sign: string, numStr: string) => {
    const val = Number(numStr);
    const dotIdx = numStr.indexOf('.');
    if (dotIdx === -1) {
      return `${sign}${Math.floor(val * mult + 1e-9)}`;
    }
    const decimals = numStr.length - dotIdx - 1;
    const factor = Math.pow(10, decimals);
    return `${sign}${Math.floor(val * mult * factor + 1e-9) / factor}`;
  });
}

export interface ParsedClusterVisualMeta {
  sizeIndex: ClusterJewelSizeIndex;
  size: ClusterJewelSize;
  totalAdded: number;
  socketCount: number;
  smallEffectPct: number;
  notableNames: string[];
  smallGrants: string[];
  isKeystoneCluster: boolean;
}

export function parseClusterJewelVisualMeta(jewel: Item): ParsedClusterVisualMeta {
  let totalAdded = 0;
  let socketCount = 0;
  let nothingCount = 0;
  let smallEffectPct = 0;
  let hasAddsPassiveCountLine = false;
  const notableNames: string[] = [];
  const smallGrants: string[] = [];

  for (const rawLine of [...jewel.implicits, ...jewel.explicits]) {
    const line = stripPobItemTags(rawLine);
    if (!line) continue;

    let m = line.match(/^Adds (\d+) Passive Skills$/i);
    if (m) {
      totalAdded = Number(m[1]);
      hasAddsPassiveCountLine = true;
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

  if (totalAdded === 0 && jewel.rawText) {
    const mCount = jewel.rawText.match(/^\s*Cluster Jewel Node Count\s*:\s*(\d+)/im);
    if (mCount) {
      totalAdded = Number(mCount[1]);
      hasAddsPassiveCountLine = true;
    }
  }
  if (totalAdded === 0 && socketCount > 0) {
    totalAdded = socketCount + nothingCount;
  }
  if (totalAdded === 0 && notableNames.length > 0 && socketCount === 0) {
    totalAdded = notableNames.length;
  }

  const lowerBase = jewel.baseName.toLowerCase();
  const lowerName = jewel.name.toLowerCase();
  let sizeIndex: ClusterJewelSizeIndex;
  if (lowerBase.includes('large cluster') || lowerBase.includes('大型星团') || lowerBase.includes('大型星團') || lowerName === 'voices') {
    sizeIndex = 2;
  } else if (lowerBase.includes('medium cluster') || lowerBase.includes('中型星团') || lowerBase.includes('中型星團') || lowerName === 'megalomaniac') {
    sizeIndex = 1;
  } else if (lowerBase.includes('small cluster') || lowerBase.includes('小型星团') || lowerBase.includes('小型星團')) {
    sizeIndex = 0;
  } else if (socketCount >= 2 || totalAdded >= 8) {
    sizeIndex = 2;
  } else if (totalAdded >= 4) {
    sizeIndex = 1;
  } else {
    sizeIndex = 0;
  }

  if (totalAdded === 0) {
    totalAdded = sizeIndex === 2 ? 8 : sizeIndex === 1 ? 4 : 2;
  }

  const isKeystoneCluster =
    sizeIndex === 0 &&
    socketCount === 0 &&
    notableNames.length === 1 &&
    (!hasAddsPassiveCountLine || CLUSTER_KEYSTONE_NAMES.has(notableNames[0]!.toLowerCase()));

  const scaledSmallGrants =
    smallEffectPct > 0
      ? smallGrants.map((g) => scaleClusterGrantLine(g, smallEffectPct))
      : smallGrants;

  return {
    sizeIndex,
    size: CLUSTER_SIZE_LABELS[sizeIndex]!,
    totalAdded,
    socketCount,
    smallEffectPct,
    notableNames,
    smallGrants: scaledSmallGrants,
    isKeystoneCluster,
  };
}

function orderClusterNotables(notableNames: readonly string[]): string[] {
  if (notableNames.length <= 1) return [...notableNames];
  const allKnown = notableNames.every((n) => NOTABLE_SORT_MAP.has(n.trim().toLowerCase()));
  if (!allKnown) return [...notableNames];
  return [...notableNames].sort(
    (a, b) =>
      (NOTABLE_SORT_MAP.get(a.trim().toLowerCase()) ?? 0) -
      (NOTABLE_SORT_MAP.get(b.trim().toLowerCase()) ?? 0),
  );
}

function computeTemplateLayout(
  sizeIndex: ClusterJewelSizeIndex,
  totalAdded: number,
  socketCount: number,
  notableCount: number,
): {
  socketPlacements: Array<{ templateIndex: number; childIndex: number }>;
  notableIndices: number[];
  smallIndices: number[];
} {
  const tmpl = CLUSTER_TEMPLATES[sizeIndex];
  const occupied = new Set<number>();

  // 1. Sub-sockets (`PassiveSpec.lua:2269-2278`)
  const socketPlacements: Array<{ templateIndex: number; childIndex: number }> = [];
  if (sizeIndex === 2 && socketCount === 1) {
    socketPlacements.push({ templateIndex: 6, childIndex: 1 });
    occupied.add(6);
  } else {
    const getJewels = [0, 2, 1] as const;
    for (let i = 0; i < Math.min(socketCount, tmpl.socketIndices.length); i++) {
      const idx = tmpl.socketIndices[i]!;
      socketPlacements.push({ templateIndex: idx, childIndex: getJewels[i] ?? i });
      occupied.add(idx);
    }
  }

  // 2. Notables (`itemLib.getClusterJewelNotableIndices`)
  const notableIndices: number[] = [];
  if (sizeIndex === 0 && totalAdded === 1 && notableCount === 1 && socketCount === 0) {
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

  // 3. Small passives (`PassiveSpec.lua:2313-2333`)
  const smallCount = Math.max(0, totalAdded - socketPlacements.length - notableIndices.length);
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

  return { socketPlacements, notableIndices, smallIndices };
}

function templateIndexToAngleRad(
  templateIndex: number,
  startOidx: number,
  sizeIndex: ClusterJewelSizeIndex,
): number {
  const tmpl = CLUSTER_TEMPLATES[sizeIndex];
  const corrected = ((templateIndex + startOidx) % tmpl.totalIndices + tmpl.totalIndices) % tmpl.totalIndices;
  if (tmpl.totalIndices === 12 && tmpl.skillsPerOrbit === 16) {
    const oidx16 = TRANSLATE_12_TO_16[corrected] ?? 0;
    const deg = ORBIT_16_ANGLES_DEG[oidx16] ?? 0;
    return (deg * Math.PI) / 180;
  }
  const deg = (360 * corrected) / tmpl.skillsPerOrbit;
  return (deg * Math.PI) / 180;
}

export interface VisualClusterNode {
  id: number;
  templateIndex: number;
  x: number;
  y: number;
  angle: number;
  kind: 'small' | 'notable' | 'keystone' | 'jewel';
  name: string;
  nameZh?: string;
  stats: string[];
  statsZh?: string[];
  allocated: boolean;
  /** When `kind === 'jewel'`, the maximum Cluster Jewel size allowed in this child socket (`1` = Medium, `0` = Small). */
  socketSizeIndex?: ClusterJewelSizeIndex;
  /** When `kind === 'jewel'` and occupied in `build.tree.socketedJewels[id]`, the socketed Item. */
  socketedItem?: Item;
}

export interface VisualClusterConnector {
  fromId: number;
  toId: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isArc: boolean;
  angle1?: number;
  angle2?: number;
  active: boolean;
}

export interface VisualClusterSubgraph {
  parentSocketId: number;
  parentX: number;
  parentY: number;
  size: ClusterJewelSize;
  sizeIndex: ClusterJewelSizeIndex;
  depth: number;
  cx: number;
  cy: number;
  ringRadius: number;
  closeLoop: boolean;
  nodes: VisualClusterNode[];
  connectors: VisualClusterConnector[];
}

function resolveChildSocketId(
  parentSocketId: number,
  childIndex: number,
  parentSizeIndex: ClusterJewelSizeIndex,
): { childSocketId: number; childSocketSize: ClusterJewelSizeIndex } {
  const official = CHILD_SOCKET_BY_PARENT_AND_IDX.get(`${parentSocketId}:${childIndex}`);
  if (official !== undefined) {
    const spec = POE1_EXPANSION_SOCKET_PROXIES[official];
    return {
      childSocketId: official,
      childSocketSize: spec?.socketSize ?? (parentSizeIndex === 2 ? 1 : 0),
    };
  }
  // Fallback for synthetic unit-test socket IDs not in POE1_EXPANSION_SOCKET_PROXIES
  const childSocketSize: ClusterJewelSizeIndex = parentSizeIndex === 2 ? 1 : 0;
  return {
    childSocketId: 90000 + parentSocketId * 4 + childIndex,
    childSocketSize,
  };
}

/**
 * Synthesizes all active PoE 1 Cluster Jewel subgraphs recursively (Outer Large -> Nested Medium -> Nested Small)
 * with exact PoB 1 proxy group coordinates, orbit radii (`335 / 162 / 82`), and real child socket bindings.
 */
export function synthesizePoE1ClusterSubgraphs(
  build: Build,
  tree: PassiveTreeData,
  isOfficialFull = Object.keys(tree.nodes).length >= 500,
): VisualClusterSubgraph[] {
  if (build.game !== 'poe1') return [];
  const socketed = build.tree.socketedJewels;
  if (!socketed || Object.keys(socketed).length === 0) return [];

  const allocatedTreeSet = new Set<number>(build.tree.allocatedNodeIds);
  const allocatedClusterSet = new Set<number>(build.tree.clusterNodeIds ?? []);
  const hasExplicitClusterIds = [...allocatedClusterSet].some((id) => id >= CLUSTER_NODE_SIGNAL_BIT);

  const isNodeAllocated = (nodeId: number, isJewelSocket: boolean): boolean => {
    if (allocatedTreeSet.has(nodeId) || allocatedClusterSet.has(nodeId)) return true;
    if (!hasExplicitClusterIds) {
      // Legacy / freshly-socketed fallback when no >= 65536 IDs exist in build yet:
      // non-socket cluster nodes are treated as active (matching `@webpob/calc`),
      // and child sockets with a jewel already socketed are treated as active.
      return !isJewelSocket || Boolean(socketed[nodeId]);
    }
    return false;
  };

  const graphs: VisualClusterSubgraph[] = [];
  const visitedSockets = new Set<number>();

  const buildSubgraphRecursive = (
    parentSocketId: number,
    parentX: number,
    parentY: number,
    depth: number,
    fallbackLargeIdx: number,
    fallbackMedIdx: number,
  ) => {
    if (depth > 3 || visitedSockets.has(parentSocketId)) return;
    const itemId = socketed[parentSocketId];
    if (!itemId) return;
    const jewel = build.items[itemId];
    if (!jewel || !isClusterJewelItem(jewel)) return;
    visitedSockets.add(parentSocketId);

    const meta = parseClusterJewelVisualMeta(jewel);
    const proxySpec = POE1_EXPANSION_SOCKET_PROXIES[parentSocketId];
    const largeSocketIndex = proxySpec?.largeSocketIndex ?? fallbackLargeIdx;
    const mediumSocketIndex = proxySpec?.mediumSocketIndex ?? fallbackMedIdx;

    const ringRadius = meta.isKeystoneCluster
      ? 0
      : isOfficialFull
        ? POE1_CLUSTER_ORBIT_RADII[meta.sizeIndex]
        : COMPACT_CLUSTER_ORBIT_RADII[meta.sizeIndex];

    let cx: number;
    let cy: number;
    if (isOfficialFull && proxySpec) {
      const outerRef = OUTER_SOCKET_330_REF[proxySpec.outerSocketId];
      const liveOuter = tree.nodes[proxySpec.outerSocketId];
      const dx = outerRef && liveOuter ? liveOuter.x - outerRef.x : 0;
      const dy = outerRef && liveOuter ? liveOuter.y - outerRef.y : 0;
      cx = proxySpec.proxyX + dx;
      cy = proxySpec.proxyY + dy;
    } else {
      const outAngle = Math.atan2(parentY, parentX);
      const stepDist = isOfficialFull
        ? meta.sizeIndex === 2
          ? 770
          : meta.sizeIndex === 1
            ? 470
            : 260
        : meta.sizeIndex === 2
          ? 115
          : meta.sizeIndex === 1
            ? 74
            : 46;
      cx = parentX + Math.cos(outAngle) * stepDist;
      cy = parentY + Math.sin(outAngle) * stepDist;
    }

    if (meta.isKeystoneCluster) {
      const ksName = meta.notableNames[0]!;
      const def = getClusterNotable(ksName);
      const ksId = encodeClusterNodeId({
        nodeIndex: 0,
        sizeIndex: 0,
        largeSocketIndex,
        mediumSocketIndex,
      });
      const allocated = isNodeAllocated(ksId, false);
      const ksNode: VisualClusterNode = {
        id: ksId,
        templateIndex: 0,
        x: cx,
        y: cy,
        angle: 0,
        kind: 'keystone',
        name: def?.en ?? ksName,
        nameZh: def?.zh,
        stats: def?.st ?? [ksName],
        statsZh: def?.sz,
        allocated,
      };
      graphs.push({
        parentSocketId,
        parentX,
        parentY,
        size: meta.size,
        sizeIndex: meta.sizeIndex,
        depth,
        cx,
        cy,
        ringRadius: isOfficialFull ? 110 : 24,
        closeLoop: false,
        nodes: [ksNode],
        connectors: [
          {
            fromId: parentSocketId,
            toId: ksId,
            x1: parentX,
            y1: parentY,
            x2: cx,
            y2: cy,
            isArc: false,
            active: allocated,
          },
        ],
      });
      return;
    }

    const orderedNotables = orderClusterNotables(meta.notableNames);
    const layout = computeTemplateLayout(
      meta.sizeIndex,
      meta.totalAdded,
      meta.socketCount,
      orderedNotables.length,
    );
    const startOidx = proxySpec ? proxySpec.orbitOffsets[meta.sizeIndex] : 0;

    const byTemplateIdx = new Map<number, VisualClusterNode>();

    // 1. Child Jewel Sockets
    for (const sp of layout.socketPlacements) {
      const { childSocketId, childSocketSize } = resolveChildSocketId(
        parentSocketId,
        sp.childIndex,
        meta.sizeIndex,
      );
      const angle = proxySpec
        ? templateIndexToAngleRad(sp.templateIndex, startOidx, meta.sizeIndex)
        : Math.atan2(parentY - cy, parentX - cx) + (sp.templateIndex / CLUSTER_TEMPLATES[meta.sizeIndex].totalIndices) * Math.PI * 2;
      const x = proxySpec ? cx + Math.sin(angle) * ringRadius : cx + Math.cos(angle) * ringRadius;
      const y = proxySpec ? cy - Math.cos(angle) * ringRadius : cy + Math.sin(angle) * ringRadius;
      const childItemId = socketed[childSocketId];
      const childItem = childItemId ? build.items[childSocketId ? childItemId : ''] : undefined;
      const allocated = isNodeAllocated(childSocketId, true);
      const sockLabelEn =
        childSocketSize === 1 ? 'Medium Jewel Socket' : 'Small Jewel Socket';
      const sockLabelZh =
        childSocketSize === 1 ? '中型星团珠宝槽' : '小型珠宝插槽';
      byTemplateIdx.set(sp.templateIndex, {
        id: childSocketId,
        templateIndex: sp.templateIndex,
        x,
        y,
        angle,
        kind: 'jewel',
        name: sockLabelEn,
        nameZh: sockLabelZh,
        stats:
          childSocketSize === 1
            ? ['Can socket a Medium/Small Cluster Jewel or standard Jewel']
            : ['Can socket a Small Cluster Jewel or standard Jewel'],
        statsZh:
          childSocketSize === 1
            ? ['可镶嵌中型/小型星团珠宝或普通/传奇珠宝']
            : ['可镶嵌小型星团珠宝或普通/传奇珠宝'],
        allocated,
        socketSizeIndex: childSocketSize,
        socketedItem: childItem,
      });
    }

    // 2. Notables
    for (let i = 0; i < layout.notableIndices.length; i++) {
      const tIdx = layout.notableIndices[i]!;
      const nName = orderedNotables[i]!;
      const def = getClusterNotable(nName);
      const nid = encodeClusterNodeId({
        nodeIndex: tIdx,
        sizeIndex: meta.sizeIndex,
        largeSocketIndex,
        mediumSocketIndex,
      });
      const angle = proxySpec
        ? templateIndexToAngleRad(tIdx, startOidx, meta.sizeIndex)
        : Math.atan2(parentY - cy, parentX - cx) + (tIdx / CLUSTER_TEMPLATES[meta.sizeIndex].totalIndices) * Math.PI * 2;
      const x = proxySpec ? cx + Math.sin(angle) * ringRadius : cx + Math.cos(angle) * ringRadius;
      const y = proxySpec ? cy - Math.cos(angle) * ringRadius : cy + Math.sin(angle) * ringRadius;
      byTemplateIdx.set(tIdx, {
        id: nid,
        templateIndex: tIdx,
        x,
        y,
        angle,
        kind: 'notable',
        name: def?.en ?? nName,
        nameZh: def?.zh,
        stats: def?.st ?? [nName],
        statsZh: def?.sz,
        allocated: isNodeAllocated(nid, false),
      });
    }

    // 3. Small Passives
    for (const tIdx of layout.smallIndices) {
      const nid = encodeClusterNodeId({
        nodeIndex: tIdx,
        sizeIndex: meta.sizeIndex,
        largeSocketIndex,
        mediumSocketIndex,
      });
      const angle = proxySpec
        ? templateIndexToAngleRad(tIdx, startOidx, meta.sizeIndex)
        : Math.atan2(parentY - cy, parentX - cx) + (tIdx / CLUSTER_TEMPLATES[meta.sizeIndex].totalIndices) * Math.PI * 2;
      const x = proxySpec ? cx + Math.sin(angle) * ringRadius : cx + Math.cos(angle) * ringRadius;
      const y = proxySpec ? cy - Math.cos(angle) * ringRadius : cy + Math.sin(angle) * ringRadius;
      const isVoicesBlank = jewel.name.toLowerCase() === 'voices' && meta.smallGrants.length === 0;
      byTemplateIdx.set(tIdx, {
        id: nid,
        templateIndex: tIdx,
        x,
        y,
        angle,
        kind: 'small',
        name: isVoicesBlank ? 'Nothingness' : 'Cluster Small Passive',
        nameZh: isVoicesBlank ? '虚无（无属性过路点）' : '星团小天赋',
        stats: isVoicesBlank
          ? ['Grants nothing']
          : meta.smallGrants.length > 0
            ? meta.smallGrants
            : ['Cluster Small Passive'],
        statsZh: isVoicesBlank ? ['不提供任何属性'] : undefined,
        allocated: isNodeAllocated(nid, false),
      });
    }

    const sortedTemplateKeys = [...byTemplateIdx.keys()].sort((a, b) => a - b);
    const orderedNodes = sortedTemplateKeys.map((k) => byTemplateIdx.get(k)!);
    const entranceNode = byTemplateIdx.get(0) ?? orderedNodes[0];
    const closeLoop = meta.sizeIndex > 0 && orderedNodes.length >= 3;

    const connectors: VisualClusterConnector[] = [];
    if (entranceNode) {
      connectors.push({
        fromId: parentSocketId,
        toId: entranceNode.id,
        x1: parentX,
        y1: parentY,
        x2: entranceNode.x,
        y2: entranceNode.y,
        isArc: false,
        active: entranceNode.allocated,
      });
    }
    for (let i = 0; i < orderedNodes.length - 1; i++) {
      const a = orderedNodes[i]!;
      const b = orderedNodes[i + 1]!;
      connectors.push({
        fromId: a.id,
        toId: b.id,
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        isArc: Boolean(proxySpec),
        angle1: a.angle,
        angle2: b.angle,
        active: a.allocated && b.allocated,
      });
    }
    if (closeLoop) {
      const first = orderedNodes[0]!;
      const last = orderedNodes[orderedNodes.length - 1]!;
      connectors.push({
        fromId: last.id,
        toId: first.id,
        x1: last.x,
        y1: last.y,
        x2: first.x,
        y2: first.y,
        isArc: Boolean(proxySpec),
        angle1: last.angle,
        angle2: first.angle,
        active: last.allocated && first.allocated,
      });
    }

    graphs.push({
      parentSocketId,
      parentX,
      parentY,
      size: meta.size,
      sizeIndex: meta.sizeIndex,
      depth,
      cx,
      cy,
      ringRadius,
      closeLoop,
      nodes: orderedNodes,
      connectors,
    });

    // 4. Recurse into allocated (or occupied) child jewel sockets for Medium / Small Cluster Jewels!
    for (const cn of orderedNodes) {
      if (cn.kind === 'jewel' && cn.allocated && cn.socketedItem && isClusterJewelItem(cn.socketedItem)) {
        const childSpec = POE1_EXPANSION_SOCKET_PROXIES[cn.id];
        buildSubgraphRecursive(
          cn.id,
          cn.x,
          cn.y,
          depth + 1,
          childSpec?.largeSocketIndex ?? largeSocketIndex,
          childSpec?.mediumSocketIndex ?? 0,
        );
      }
    }
  };

  // Start from all allocated main-tree jewel sockets (excluding nested proxy sockets)
  const outerSocketIds = Object.keys(socketed)
    .map(Number)
    .filter((id) => Number.isFinite(id) && !POE1_NESTED_PROXY_SOCKET_IDS.has(id) && id < CLUSTER_NODE_SIGNAL_BIT)
    .sort((a, b) => a - b);

  let fallbackIdx = 0;
  for (const sockId of outerSocketIds) {
    if (!allocatedTreeSet.has(sockId)) continue;
    const parentNode = tree.nodes[sockId];
    if (!parentNode) continue;
    const spec = POE1_EXPANSION_SOCKET_PROXIES[sockId];
    buildSubgraphRecursive(
      sockId,
      parentNode.x,
      parentNode.y,
      0,
      spec?.largeSocketIndex ?? fallbackIdx++,
      0,
    );
  }

  return graphs;
}

function writePartitionedClusterAllocations(
  build: Build,
  tree: PassiveTreeData,
  allocatedAll: ReadonlySet<number>,
): Build['tree'] {
  const nextAllocatedNodeIds: number[] = [];
  const nextClusterNodeIds: number[] = [];

  // Preserve original main-tree ordering first
  for (const id of build.tree.allocatedNodeIds) {
    if (allocatedAll.has(id) && tree.nodes[id]) {
      nextAllocatedNodeIds.push(id);
    }
  }
  for (const id of allocatedAll) {
    if (tree.nodes[id]) {
      if (!nextAllocatedNodeIds.includes(id)) {
        nextAllocatedNodeIds.push(id);
      }
    } else if (id >= CLUSTER_NODE_SIGNAL_BIT || POE1_NESTED_PROXY_SOCKET_IDS.has(id)) {
      if (!nextClusterNodeIds.includes(id)) {
        nextClusterNodeIds.push(id);
      }
    }
  }

  return {
    ...build.tree,
    allocatedNodeIds: nextAllocatedNodeIds,
    clusterNodeIds: nextClusterNodeIds,
  };
}

/**
 * Materializes explicit `clusterNodeIds` when transitioning a legacy/implicit cluster build
 * into explicit per-node cluster allocation so existing cluster nodes don't suddenly vanish.
 */
function materializeAllCurrentClusterAllocations(
  build: Build,
  tree: PassiveTreeData,
): Set<number> {
  const all = new Set<number>([
    ...build.tree.allocatedNodeIds,
    ...(build.tree.clusterNodeIds ?? []),
  ]);
  const hasExplicit = [...all].some((id) => id >= CLUSTER_NODE_SIGNAL_BIT);
  if (!hasExplicit) {
    const currentGraphs = synthesizePoE1ClusterSubgraphs(build, tree);
    for (const sg of currentGraphs) {
      for (const cn of sg.nodes) {
        if (cn.allocated) all.add(cn.id);
      }
    }
  }
  return all;
}

/**
 * Prunes any cluster subgraph nodes (`>= 65536` or nested expansion sockets) that are no longer
 * connected to an allocated outer jewel socket with a valid Cluster Jewel equipped.
 */
export function pruneDisconnectedClusterSubgraphNodes(
  build: Build,
  tree: PassiveTreeData,
): Build['tree'] {
  if (build.game !== 'poe1') return build.tree;
  const allocatedAll = new Set<number>([
    ...build.tree.allocatedNodeIds,
    ...(build.tree.clusterNodeIds ?? []),
  ]);
  // Temporarily synthesize with current state to discover valid subgraph edges
  const subgraphs = synthesizePoE1ClusterSubgraphs(build, tree);
  const adj = new Map<number, number[]>();
  const validSubgraphNodes = new Set<number>();
  const link = (a: number, b: number) => {
    let la = adj.get(a);
    if (!la) {
      la = [];
      adj.set(a, la);
    }
    if (!la.includes(b)) la.push(b);
    let lb = adj.get(b);
    if (!lb) {
      lb = [];
      adj.set(b, lb);
    }
    if (!lb.includes(a)) lb.push(a);
  };

  const outerRoots: number[] = [];
  for (const sg of subgraphs) {
    if (sg.depth === 0 && allocatedAll.has(sg.parentSocketId)) {
      outerRoots.push(sg.parentSocketId);
    }
    for (const cn of sg.nodes) {
      validSubgraphNodes.add(cn.id);
    }
    for (const conn of sg.connectors) {
      link(conn.fromId, conn.toId);
    }
  }

  const reachable = new Set<number>();
  const queue = [...outerRoots];
  for (const r of outerRoots) reachable.add(r);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const nxt of adj.get(cur) ?? []) {
      if (reachable.has(nxt)) continue;
      if (!allocatedAll.has(nxt)) continue;
      reachable.add(nxt);
      queue.push(nxt);
    }
  }

  const cleaned = new Set<number>();
  for (const id of allocatedAll) {
    const isClusterOrNested = id >= CLUSTER_NODE_SIGNAL_BIT || POE1_NESTED_PROXY_SOCKET_IDS.has(id);
    if (!isClusterOrNested) {
      cleaned.add(id);
    } else if (validSubgraphNodes.has(id) && reachable.has(id)) {
      cleaned.add(id);
    }
  }

  return writePartitionedClusterAllocations(build, tree, cleaned);
}

/**
 * Toggles allocation of a synthesized PoE 1 cluster passive node or child jewel socket:
 * - Unallocated -> allocates shortest path along the cluster subgraph from its parent socket.
 * - Allocated -> removes the node and prunes any downstream cluster nodes / child subgraphs.
 */
export function toggleClusterSubgraphNode(
  build: Build,
  tree: PassiveTreeData,
  targetNodeId: number,
): Build {
  if (build.game !== 'poe1') return build;
  const allocatedAll = materializeAllCurrentClusterAllocations(build, tree);
  const subgraphs = synthesizePoE1ClusterSubgraphs(
    { ...build, tree: writePartitionedClusterAllocations(build, tree, allocatedAll) },
    tree,
  );
  if (subgraphs.length === 0) return build;

  const adj = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    let la = adj.get(a);
    if (!la) {
      la = [];
      adj.set(a, la);
    }
    if (!la.includes(b)) la.push(b);
    let lb = adj.get(b);
    if (!lb) {
      lb = [];
      adj.set(b, lb);
    }
    if (!lb.includes(a)) lb.push(a);
  };

  let targetExists = false;
  for (const sg of subgraphs) {
    for (const cn of sg.nodes) {
      if (cn.id === targetNodeId) targetExists = true;
    }
    for (const conn of sg.connectors) {
      link(conn.fromId, conn.toId);
    }
  }
  if (!targetExists) return build;

  if (allocatedAll.has(targetNodeId)) {
    allocatedAll.delete(targetNodeId);
    const nextTree = writePartitionedClusterAllocations(build, tree, allocatedAll);
    return {
      ...build,
      tree: pruneDisconnectedClusterSubgraphNodes({ ...build, tree: nextTree }, tree),
    };
  }

  // BFS shortest path from any currently allocated node in `adj` to `targetNodeId`
  const prev = new Map<number, number | null>();
  const queue: number[] = [];
  for (const id of allocatedAll) {
    if (adj.has(id)) {
      prev.set(id, null);
      queue.push(id);
    }
  }
  let found = false;
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === targetNodeId) {
      found = true;
      break;
    }
    for (const nxt of adj.get(cur) ?? []) {
      if (!prev.has(nxt)) {
        prev.set(nxt, cur);
        queue.push(nxt);
      }
    }
  }
  if (!found) return build;

  let step: number | null = targetNodeId;
  while (step !== null) {
    allocatedAll.add(step);
    step = prev.get(step) ?? null;
  }

  return {
    ...build,
    tree: writePartitionedClusterAllocations(build, tree, allocatedAll),
  };
}

/**
 * Auto-allocates the newly socketed Cluster Jewel's ring nodes (including its child jewel sockets)
 * when a Cluster Jewel is freshly socketed via the UI into a socket that currently has 0 allocated
 * cluster nodes, ensuring immediate stat evaluation and 1-click nested socket access.
 */
export function autoAllocateSocketedClusterSubgraph(
  build: Build,
  tree: PassiveTreeData,
  socketNodeId: number,
): Build {
  if (build.game !== 'poe1') return build;
  const itemId = build.tree.socketedJewels?.[socketNodeId];
  const item = itemId ? build.items[itemId] : undefined;
  if (!item || !isClusterJewelItem(item)) return build;

  const explicitClusterBefore = new Set<number>(build.tree.clusterNodeIds ?? []);
  const allocatedAll = materializeAllCurrentClusterAllocations(build, tree);
  allocatedAll.add(socketNodeId);
  const seededBuild: Build = {
    ...build,
    tree: writePartitionedClusterAllocations(build, tree, allocatedAll),
  };
  const subgraphs = synthesizePoE1ClusterSubgraphs(seededBuild, tree);
  const sg = subgraphs.find((g) => g.parentSocketId === socketNodeId);
  if (!sg) return seededBuild;

  // Auto-allocate all ring nodes (including child jewel sockets!) unless this subgraph already had explicit >=65536 allocations
  const alreadyHadExplicitForSg = sg.nodes.some(
    (n) => n.id >= CLUSTER_NODE_SIGNAL_BIT && explicitClusterBefore.has(n.id),
  );
  if (!alreadyHadExplicitForSg) {
    for (const cn of sg.nodes) {
      allocatedAll.add(cn.id);
    }
  }

  return {
    ...build,
    tree: writePartitionedClusterAllocations(build, tree, allocatedAll),
  };
}

export interface BuildJewelSocketEntry {
  nodeId: number;
  depth: 0 | 1 | 2;
  parentSocketId?: number;
  label: string;
  allocated: boolean;
  /** Maximum Cluster Jewel size allowed in this socket (`null` = basic jewel socket, no cluster jewels). */
  maxClusterSize: ClusterJewelSize | null;
  item?: Item;
}

/**
 * Returns the complete, hierarchically ordered list of passive tree & nested Cluster Jewel sockets
 * for `ItemsTab` and `GearSummaryDrawer` (works across PoE 1 & PoE 2, EN / `zh-CN` / `zh-TW`).
 */
export function listBuildJewelSocketEntries(
  build: Build,
  tree: PassiveTreeData,
  locale: Locale,
): BuildJewelSocketEntry[] {
  const socketed = build.tree.socketedJewels ?? {};
  const activeNodeSet = new Set<number>([
    ...build.tree.allocatedNodeIds,
    ...(build.tree.clusterNodeIds ?? []),
    ...(build.game === 'poe2'
      ? build.activeWeaponSet === 2
        ? build.tree.weaponSet2NodeIds
        : build.tree.weaponSet1NodeIds
      : []),
  ]);

  const entries: BuildJewelSocketEntry[] = [];
  const emitted = new Set<number>();

  if (build.game === 'poe1') {
    const subgraphs = synthesizePoE1ClusterSubgraphs(build, tree);
    const subgraphByParent = new Map<number, VisualClusterSubgraph>();
    for (const sg of subgraphs) {
      subgraphByParent.set(sg.parentSocketId, sg);
    }

    // Collect all allocated OR occupied top-level jewel sockets on the main tree
    const topSocketIds = new Set<number>();
    for (const id of build.tree.allocatedNodeIds) {
      if (POE1_NESTED_PROXY_SOCKET_IDS.has(id)) continue;
      if (tree.nodes[id]?.kind === 'jewel') topSocketIds.add(id);
    }
    for (const idStr of Object.keys(socketed)) {
      const id = Number(idStr);
      if (!Number.isFinite(id) || POE1_NESTED_PROXY_SOCKET_IDS.has(id) || id >= CLUSTER_NODE_SIGNAL_BIT) {
        continue;
      }
      topSocketIds.add(id);
    }

    const sortedTopIds = [...topSocketIds].sort((a, b) => {
      // Put outer Large cluster sockets with equipped clusters first, then occupied sockets, then by nodeId
      const aHasCluster = isClusterJewelItem(socketed[a] ? build.items[socketed[a]!] : undefined) ? 0 : 1;
      const bHasCluster = isClusterJewelItem(socketed[b] ? build.items[socketed[b]!] : undefined) ? 0 : 1;
      if (aHasCluster !== bHasCluster) return aHasCluster - bHasCluster;
      const aOcc = socketed[a] ? 0 : 1;
      const bOcc = socketed[b] ? 0 : 1;
      if (aOcc !== bOcc) return aOcc - bOcc;
      return a - b;
    });

    const emitPoE1SocketRecursive = (
      nodeId: number,
      depth: 0 | 1 | 2,
      parentSocketId?: number,
      allocatedHint?: boolean,
    ) => {
      if (emitted.has(nodeId)) return;
      emitted.add(nodeId);

      const proxySpec = POE1_EXPANSION_SOCKET_PROXIES[nodeId];
      const itemId = socketed[nodeId];
      const item = itemId ? build.items[itemId] : undefined;
      const allocated = allocatedHint ?? activeNodeSet.has(nodeId);

      let label: string;
      let maxClusterSize: ClusterJewelSize | null = null;
      if (proxySpec?.socketSize === 2) {
        maxClusterSize = 'Large';
        label = uiText(
          locale,
          `大型星团插槽 #${nodeId}`,
          `Large Cluster Socket #${nodeId}`,
          `大型星團插槽 #${nodeId}`,
        );
      } else if (proxySpec?.socketSize === 1) {
        maxClusterSize = 'Medium';
        label = uiText(
          locale,
          `中型星团子槽 #${nodeId}`,
          `Medium Sub-Socket #${nodeId}`,
          `中型星團子槽 #${nodeId}`,
        );
      } else if (proxySpec?.socketSize === 0) {
        maxClusterSize = 'Small';
        label = uiText(
          locale,
          `小型珠宝子槽 #${nodeId}`,
          `Small Sub-Socket #${nodeId}`,
          `小型珠寶子槽 #${nodeId}`,
        );
      } else {
        label = uiText(
          locale,
          `天赋珠宝槽 #${nodeId}`,
          `Jewel Socket #${nodeId}`,
          `天賦珠寶槽 #${nodeId}`,
        );
      }

      entries.push({
        nodeId,
        depth,
        parentSocketId,
        label,
        allocated,
        maxClusterSize,
        item,
      });

      const sg = subgraphByParent.get(nodeId);
      if (sg) {
        for (const cn of sg.nodes) {
          if (cn.kind === 'jewel') {
            emitPoE1SocketRecursive(
              cn.id,
              Math.min(2, depth + 1) as 0 | 1 | 2,
              nodeId,
              cn.allocated,
            );
          }
        }
      }
    };

    for (const topId of sortedTopIds) {
      emitPoE1SocketRecursive(topId, 0);
    }

    // Catch any remaining orphaned/synthetic `<Sockets>` entries (e.g. legacy `>= 65536` or unallocated nested sockets with items)
    for (const [idStr, itemId] of Object.entries(socketed)) {
      const id = Number(idStr);
      if (!Number.isFinite(id) || emitted.has(id)) continue;
      const item = build.items[itemId];
      if (!item) continue;
      const proxySpec = POE1_EXPANSION_SOCKET_PROXIES[id];
      const depth: 0 | 1 | 2 =
        proxySpec?.socketSize === 1 ? 1 : proxySpec?.socketSize === 0 ? 2 : 0;
      emitted.add(id);
      entries.push({
        nodeId: id,
        depth,
        parentSocketId: proxySpec?.parentSocketId,
        label: uiText(
          locale,
          `珠宝插槽 #${id}`,
          `Jewel Socket #${id}`,
          `珠寶插槽 #${id}`,
        ),
        allocated: activeNodeSet.has(id),
        maxClusterSize:
          proxySpec?.socketSize === 2
            ? 'Large'
            : proxySpec?.socketSize === 1
              ? 'Medium'
              : proxySpec?.socketSize === 0
                ? 'Small'
                : null,
        item,
      });
    }

    return entries;
  }

  // PoE 2: Collect all allocated OR occupied passive tree jewel sockets
  const poe2SocketIds = new Set<number>();
  for (const id of activeNodeSet) {
    if (tree.nodes[id]?.kind === 'jewel') poe2SocketIds.add(id);
  }
  for (const idStr of Object.keys(socketed)) {
    const id = Number(idStr);
    if (Number.isFinite(id) && socketed[id]) poe2SocketIds.add(id);
  }

  const sortedPoe2 = [...poe2SocketIds].sort((a, b) => {
    const aOcc = socketed[a] ? 0 : 1;
    const bOcc = socketed[b] ? 0 : 1;
    if (aOcc !== bOcc) return aOcc - bOcc;
    return a - b;
  });

  for (const id of sortedPoe2) {
    const itemId = socketed[id];
    const item = itemId ? build.items[itemId] : undefined;
    const node = tree.nodes[id];
    const baseLabel = node
      ? localizeText(node.name, locale)
      : uiText(locale, '珠宝插槽', 'Jewel Socket', '珠寶插槽');
    entries.push({
      nodeId: id,
      depth: 0,
      label: `${baseLabel} #${id}`,
      allocated: activeNodeSet.has(id),
      maxClusterSize: null,
      item,
    });
  }

  return entries;
}
