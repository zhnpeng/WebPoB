/**
 * Authoritative PoE 2 1.0 renamed base item mapping (`src/Data/RenamedBases_1_0.lua` from PoB2 #2725).
 * Maps pre-1.0 base names to their canonical 1.0 base names while intentionally omitting the 7
 * reused/swapped names (Arcane Raiment / Enlightened Robe / Double Limb Bow / Greatbow / Attuned Focus).
 */
export const POE2_RENAMED_BASES_1_0: Readonly<Record<string, string>> = {
  // Body Armour
  'Armoured Vest': 'Adorned Coat',
  'Devout Garb': 'Umbral Garb',
  'Mail Coat': 'Belted Coat',
  'Plated Raiment': "Scholar's Raiment",
  'Runeforged Armoured Vest': 'Runeforged Adorned Coat',
  'Runeforged Devout Garb': 'Runeforged Umbral Garb',
  'Runeforged Mail Coat': 'Runeforged Belted Coat',
  'Runeforged Plated Raiment': "Runeforged Scholar's Raiment",
  'Runeforged Slayer Armour': 'Runeforged Overclad Armour',
  'Runeforged Torment Jacket': 'Runeforged Reckoner Jacket',
  'Runemastered Armoured Vest': 'Runemastered Adorned Coat',
  'Runemastered Enlightened Robe': 'Runemastered Arcane Raiment',
  'Runemastered Plated Raiment': "Runemastered Scholar's Raiment",
  'Runemastered Torment Jacket': 'Runemastered Reckoner Jacket',
  'Slayer Armour': 'Overclad Armour',
  'Torment Jacket': 'Reckoner Jacket',
  // Boots
  'Runeforged Steeltoe Boots': 'Runeforged Studded Boots',
  'Runemastered Steeltoe Boots': 'Runemastered Studded Boots',
  'Steeltoe Boots': 'Studded Boots',
  // Focus
  'Elegant Focus': 'Attuned Focus',
  'Magus Focus': 'Oracular Focus',
  // Gloves
  'Grand Mitts': 'Destroyer Mitts',
  'Runeforged Grand Mitts': 'Runeforged Destroyer Mitts',
  // Helmet
  'Armoured Cap': 'Plumed Cap',
  'Runeforged Armoured Cap': 'Runeforged Plumed Cap',
  'Runemastered Armoured Cap': 'Runemastered Plumed Cap',
  // Sceptre
  'Pious Sceptre': 'Chronal Sceptre',
  // Spear
  'Sword Spear': 'Bladed Spear',
  // Staff
  'Spriggan Staff': 'Druidic Staff',
  'Wyrm Quarterstaff': 'Aeonic Quarterstaff',
};

const RENAMED_BASE_LOWER_MAP: ReadonlyMap<string, string> = new Map(
  Object.entries(POE2_RENAMED_BASES_1_0).map(([oldName, newName]) => [oldName.toLowerCase(), newName]),
);

/**
 * Resolves a pre-1.0 PoE 2 base name to its canonical 1.0 name, returning the original name
 * unchanged when no mapping exists.
 */
export function resolvePoe2RenamedBaseName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return name;
  return POE2_RENAMED_BASES_1_0[trimmed] ?? RENAMED_BASE_LOWER_MAP.get(trimmed.toLowerCase()) ?? trimmed;
}

/** Returns true when `name` is a pre-1.0 PoE 2 base name renamed in 1.0. */
export function isPoe2RenamedOldBase(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  return Boolean(POE2_RENAMED_BASES_1_0[trimmed] ?? RENAMED_BASE_LOWER_MAP.get(trimmed.toLowerCase()));
}
