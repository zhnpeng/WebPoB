/** Wildwood Empowerments from PoB 2 Data/CharmEmpowerments.lua (game data © Grinding Gear Games). */
export const POE2_CHARM_EMPOWERMENTS: Readonly<Record<string, readonly string[]>> = {
  'amethyst charm': ['+20% to Chaos Resistance', '5% less Chaos Damage taken'],
  'antidote charm': ['75% reduced Poison Duration on you'],
  "arakaali's gift": ['35% less Damage over Time taken while Poisoned'],
  "beira's anguish": ['Drop Ignited Ground while moving, which lasts 8 seconds and Ignites as though dealing Fire Damage equal to 20% of your maximum Life'],
  'breath of the mountains': ['Gain a Power Charge every 10 seconds'],
  'cleansing charm': ['75% reduced effect of Curses on you'],
  'dousing charm': ['75% reduced Ignite Duration on you'],
  'for utopia': ['30% chance to Defend with 200% of Armour'],
  'forsaken bangle': ['10% of Chaos damage you prevent when Hit Recouped as Life and Mana'],
  'golden charm': ['Damage of Rare and Unique enemies Hitting you is Unlucky'],
  'grounding charm': ['75% reduced Shock duration on you'],
  'nascent hope': ['10% chance for Energy Shield Recharge to start when you Kill an Enemy'],
  "ngamahu's chosen": ['20% chance that if you would gain Rage on Hit, you instead gain up to your maximum Rage'],
  'rite of passage': ['You are Possessed by random Azmeri Spirits, changing every 20 seconds'],
  'ruby charm': ['+20% to Fire Resistance', '5% less Fire Damage taken'],
  'sanguis heroum': ['You have Consecrated Ground around you while stationary'],
  'sapphire charm': ['+20% to Cold Resistance', '5% less Cold Damage taken'],
  'silver charm': ['75% reduced Slowing Potency of Debuffs on You'],
  'staunching charm': ['75% reduced Duration of Bleeding on You'],
  'stone charm': ['+1000 to Stun Threshold'],
  'thawing charm': ['75% reduced Freeze Duration on you'],
  'the black cat': ['Lightning Damage of Enemies Hitting you is Unlucky'],
  'the fall of the axe': ['20% chance to gain Onslaught for 4 seconds on Kill'],
  'topaz charm': ['+20% to Lightning Resistance', '5% less Lightning Damage taken'],
  "valako's roar": ['Gain a Frenzy Charge every 10 seconds'],
};

interface CharmItem {
  rarity?: string;
  name?: string;
  baseName?: string;
}

export function getPoe2CharmEmpowermentName(item: CharmItem): string {
  const base = item.baseName?.trim() ?? '';
  const rarity = item.rarity?.toUpperCase();
  return rarity === 'UNIQUE' || rarity === 'RELIC' ? item.name?.trim() || base : base;
}

export function getPoe2CharmEmpowerment(item: CharmItem): readonly string[] | undefined {
  const key = getPoe2CharmEmpowermentName(item).toLowerCase();
  return Object.hasOwn(POE2_CHARM_EMPOWERMENTS, key) ? POE2_CHARM_EMPOWERMENTS[key] : undefined;
}
