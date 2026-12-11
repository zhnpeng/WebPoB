/**
 * GGG poe2-skilltree-export tag 1.0.0 (73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18).
 * Class integer IDs are zero-based indices in data.json.classes; PoB's
 * PassiveTree rekeys classes by integerId. Ascendancies are the named entries
 * in official order (passivetree_ggg.lua skips unnamed placeholders).
 */
export const POE2_V1_CLASSES: Record<string, { treeClassId: number; internalId: number }> =
  Object.fromEntries(Object.entries({ Witch: 1, Ranger: 2, Duelist: 3, Shadow: 4,
    Warrior: 6, Sorceress: 7, Huntress: 8, Mercenary: 9, Monk: 10, Druid: 11 })
    .map(([name, id]) => [name, { treeClassId: id, internalId: id }]));

export const POE2_V1_NEW_ASCENDANCIES: Record<string, { ascendClassId: number; internalId: string }> = {
  'Master at Arms': { ascendClassId: 1, internalId: 'Duelist1' },
  Knight: { ascendClassId: 2, internalId: 'Duelist2' },
  Assassin: { ascendClassId: 1, internalId: 'Shadow1' },
  Infiltrator: { ascendClassId: 2, internalId: 'Shadow2' },
};

export function isPoe2V1Tree(version: string): boolean {
  return /^1[_.]0(?:[_.]|$)/.test(version);
}
