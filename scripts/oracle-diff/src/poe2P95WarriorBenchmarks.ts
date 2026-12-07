import type { OracleBenchmarkCase } from './benchmarks.js';

function gem(name: string, metadata: string, effect: string, level = 20, extra = ''): string {
  return `<Gem nameSpec="${name}" gemId="Metadata/Items/Gems/${metadata}" skillId="${effect}" level="${level}" quality="0" enabled="true" enableGlobal1="true" enableGlobal2="true" ${extra}/>`;
}

function group(gems: string, index = 1): string {
  return `<Skill enabled="true" mainActiveSkill="${index}" mainActiveSkillCalcs="${index}" set1="true" set2="true">${gems}</Skill>`;
}

function benchmark(
  id: string,
  title: string,
  skills: string,
  equipped: ReadonlyArray<readonly [slot: string, text: string]>,
  inputs = '',
  tree = '<Spec treeVersion="0_5" classId="6" classInternalId="6" ascendClassId="0" nodes="47175"/>',
  ascendancy = 'None',
): OracleBenchmarkCase {
  const items = equipped.map(([, item], index) => `<Item id="${index + 1}">\n${item}\n</Item>`).join('');
  const slots = equipped.map(([slot], index) => slot ? `<Slot name="${slot}" itemId="${index + 1}"/>` : '').join('');
  return {
    id: `poe2_p95_warrior_${id}`,
    title: `PoE 2 — ${title}`,
    game: 'poe2',
    xml: `<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="${ascendancy}" mainSocketGroup="1"/>
  <Tree activeSpec="1">${tree}</Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">${skills}</SkillSet></Skills>
  <Items activeItemSet="1">${items}<ItemSet id="1">${slots}</ItemSet></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="enemyIsBoss" string="None"/>${inputs}</ConfigSet></Config>
</PathOfBuilding2>`,
  };
}

const club = ['Weapon 1', 'Rarity: NORMAL\nWooden Club'] as const;
const buckler = ['Weapon 2', 'Rarity: NORMAL\nIron Buckler'] as const;

export const POE2_P95_WARRIOR_BENCHMARKS = [
  benchmark('weapon_mana_damage', 'A local weapon modifier adds cold damage from maximum Mana',
    group(gem('Perfect Strike', 'SkillGemPerfectStrike', 'PerfectStrikePlayer')),
    [['Weapon 1', `Rarity: RARE
Test Mace
Wooden Club
Implicits: 0
Attacks with this Weapon have Added Cold Damage equal to 10% to 20% of maximum Mana`]]),
  benchmark('curse_aura_priority', 'The active curse aura wins the Hex slot',
    group(gem('Perfect Strike', 'SkillGemPerfectStrike', 'PerfectStrikePlayer')) +
    group(gem('Blasphemy', 'SkillGemBlasphemy', 'BlasphemyPlayer') + gem('Temporal Chains', 'SkillGemTemporalChains', 'TemporalChainsPlayer')) +
    group(gem('Elemental Weakness', 'SkillGemElementalWeakness', 'ElementalWeaknessPlayer')),
    [club], '<Input name="customMods" string="Adds 100 to 100 Cold Damage to Attacks"/>'),
  benchmark('mark_priority', 'Sniper’s Mark takes priority over Predator’s Mark',
    group(gem('Perfect Strike', 'SkillGemPerfectStrike', 'PerfectStrikePlayer')) +
    group(gem("Sniper's Mark", 'SkillGemSnipersMark', 'SnipersMarkPlayer')) +
    group(gem('Pounce', 'SkillGemWolfPounce', 'WolfPouncePlayer')),
    [club], '<Input name="multiplierMinionsInPresence" number="6"/>'),
  benchmark('additional_hex', 'Atziri’s Allure applies its Hex alongside the normal limit',
    group(gem('Perfect Strike', 'SkillGemPerfectStrike', 'PerfectStrikePlayer')) +
    group(gem('Elemental Weakness', 'SkillGemElementalWeakness', 'ElementalWeaknessPlayer')) +
    group(gem('Flammability', 'SkillGemFlammability', 'FlammabilityPlayer') +
      gem("Atziri's Allure", 'SupportGemAtzirisAllure', 'SupportAtzirisAllurePlayer', 1)),
    [club], '<Input name="customMods" string="Adds 100 to 100 Fire Damage to Attacks"/>'),
  benchmark('warcry_cooldown_recovery', 'Warcry cooldown recovery increases Infernal Cry uptime',
    group(gem('Perfect Strike', 'SkillGemPerfectStrike', 'PerfectStrikePlayer')) +
    group(gem('Infernal Cry', 'SkillGemInfernalCry', 'InfernalCryPlayer')),
    [club], '<Input name="enemyIsBoss" string="Pinnacle"/><Input name="customMods" string="80% increased Warcry Cooldown Recovery Rate"/>'),
  benchmark('predators_mark_companion', 'Predator’s Mark scales with the companion limit',
    group(gem('Perfect Strike', 'SkillGemPerfectStrike', 'PerfectStrikePlayer')) +
    group(gem('Pounce', 'SkillGemWolfPounce', 'WolfPouncePlayer', 12)) +
    group(gem('Cackling Companions', 'SkillGemHyenaCackle', 'HyenaCacklePlayer', 16)),
    [club]),
  benchmark('lucky_low_life', 'Lucky hits against enemies on Low Life',
    group(gem('Perfect Strike', 'SkillGemPerfectStrike', 'PerfectStrikePlayer')),
    [club], `<Input name="conditionEnemyLowLife" boolean="true"/>
      <Input name="customMods" string="Damage with Hits is Lucky against Enemies that are on Low Life"/>`),
  benchmark('bloodbarrier_roll', 'Bloodbarrier uses the rolled fraction of maximum Life',
    '<Skill enabled="true" mainActiveSkill="1" set1="true" set2="true" source="Item:1:Bloodbarrier, Iron Buckler" slot="Weapon 2"><Gem skillId="BloodbarrierPlayer" nameSpec="Bloodbarrier" level="1" quality="0" enabled="true"/></Skill>',
    [['Weapon 2', `Rarity: UNIQUE
Bloodbarrier
Iron Buckler
Implicits: 1
Grants Skill: Parry
Inflict Corrupted Blood for 5 seconds on Block, dealing 55% of your maximum Life as Physical damage per second`]],
    '<Input name="customMods" string="Cannot Block Spells"/>'),
  benchmark('shield_block_override', 'Equipped shield base Block Chance override',
    group(gem('Perfect Strike', 'SkillGemPerfectStrike', 'PerfectStrikePlayer')),
    [club, buckler], '<Input name="customMods" string="Gain 35% Base Chance to Block from Equipped Shield instead of the Shield\'s value\nCannot Block Spells"/>'),
  benchmark('cooldown_warcry', 'Infernal Cry uptime on a cooldown-limited Slam',
    group(gem('Forge Hammer', 'SkillGemForgeHammer', 'ForgeHammerPlayer')) +
    group(gem('Infernal Cry', 'SkillGemInfernalCry', 'InfernalCryPlayer')),
    [club], '<Input name="enemyIsBoss" string="Pinnacle"/>'),
  benchmark('ancestral_uptime', 'Combined Ancestral Empowerment and Fist of War uptime',
    group(gem('Hammer of the Gods', 'SkillGemHammerOfTheGods', 'HammerOfTheGodsPlayer') +
      gem('Fist of War III', 'SupportGemFistOfWarThree', 'FistOfWarSupportPlayerThree', 1)),
    [club], '<Input name="customMods" string="Every second Slam Skill you use yourself is Ancestrally Boosted\nEmpowered Attacks deal 100% increased Damage"/>'),
  benchmark('shield_wave_levels', 'The Shield Wave inherits Melee gem levels',
    group(gem('Fortifying Cry', 'SkillGemFortifyingCry', 'FortifyingCryPlayer'), 2),
    [club, buckler], '<Input name="customMods" string="+3 to Level of all Melee Skills\n30% increased Damage with Warcries\nCannot Block Spells"/>'),
  benchmark('small_passive_warcry_grant', 'Small passive effect scales radius jewel Warcry damage',
    group(gem('Fortifying Cry', 'SkillGemFortifyingCry', 'FortifyingCryPlayer'), 2),
    [club, buckler, ['', `Rarity: RARE
Test Ruby
Time-Lost Ruby
Radius: Small
Implicits: 0
24% increased Effect of Small Passive Skills in Radius
Small Passive Skills in Radius also grant 3% increased Damage with Warcries`]],
    '<Input name="customMods" string="Cannot Block Spells"/>',
    '<Spec treeVersion="0_5" classId="6" classInternalId="6" ascendClassId="1" nodes="47175,32534,19424,38646,23570,41031,54232,16168,25374,53589,48670,51299,35265,31903,37258,28304,2491,52556,60634,27418,30115"><Sockets><Socket nodeId="2491" itemId="3"/></Sockets></Spec>', 'Titan'),
  benchmark('legacy_ballista', 'Legacy Artillery Ballista and configured summoned totems',
    group(gem('Artillery Ballista', 'SkillGemArtilleryBallista', 'ArtilleryBallistaPlayer', 20,
      'variantId="ArtilleryBallista" statSetIndex="2"'), 2),
    [['Weapon 1', 'Rarity: NORMAL\nMakeshift Crossbow']], `<Input name="TotemsSummoned" number="3"/>
      <Input name="customMods" string="Attacks used by Totems have 10% increased Attack Speed per Summoned Totem"/>`),
];
