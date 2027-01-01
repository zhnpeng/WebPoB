import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isShieldItemType, type CalcOutput, type GameId, type PassiveTreeData } from '../../../packages/core/src/index.js';
import { xmlToBuild } from '../../../packages/codec/src/index.js';
import { registerOracleTimelessData, registerOracleWorkerData } from '../../../packages/calc/src/oracleTestFixtures.js';
import { calculateBuild } from '../../../packages/calc/src/index.js';
import { getMainSkillMinionBreakdownMeta } from '../../../packages/calc/src/calcOffence.js';
import { doesTypeExpressionMatch } from '../../../packages/calc/src/supportCompatibility.js';
import {
  hydrateCompactTree, instantiateUniqueItem, registerBaseItems, registerGemsData, registerPoe2RunesData,
  registerPoe2SpectresData, registerUniques, type CompactUniqueEntry, type CompactUniquesPayload,
  registerClusterNotables, registerTreeData, type CompactBaseItemsPayload, type CompactGemEntry,
  type CompactGemsPayload, type CompactTreePayload,
} from '../../../packages/data/src/index.js';
import { resolveLuaCacheDir } from '../../sync-data/src/exportGuard.js';
import { ORACLE_BENCHMARKS } from './benchmarks.js';

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DATA = path.join(ROOT, 'apps/web/public/data');
const RUNNER = fileURLToPath(new URL('../lua/run_oracle_batch.lua', import.meta.url));
const VERSIONS = { poe1: '3_30', poe2: '1_0' } as const;
const MODES = ['skills', 'supports', 'uniques', 'mechanics'] as const;
type Mode = typeof MODES[number];

interface Options {
  game: GameId | 'both';
  mode: Mode | 'all';
  concurrency: number;
  limit?: number;
  filter?: string;
  out?: string;
  mdOut?: string;
  baseline?: string;
  writeBaseline?: string;
  allowRevisionDrift?: boolean;
}

export interface Effect {
  skillId: string;
  name: string;
  support: boolean;
  gemId?: string;
  variantId?: string;
  level?: number;
  weaponTypes: string[];
  dualWield?: boolean;
  differentWeapons?: boolean;
  shield?: boolean;
  unarmed?: boolean;
}

interface Weapon {
  name: string;
  type: string;
  oneHand: boolean;
  damage: number;
  level: number;
}

export interface Catalog {
  effects: Effect[];
  weapons: Weapon[];
}

interface Equipment {
  main?: Weapon;
  off?: Weapon;
}

interface MatrixGem {
  entry: CompactGemEntry;
  effect: Effect;
  skillIds: string[];
}

export interface Probe {
  id: string;
  game: GameId;
  mode: Mode;
  name: string;
  pattern: string;
  xml?: string;
  skip?: string;
  expectedSkills?: string[];
  expectedWebSkill?: string;
  supportIds?: string[];
  baseline?: { id: string; xml: string };
  reservation?: boolean;
  /** Paired white base or empty socket, evaluated independently of the equipped item. */
  carrier?: { id: string; xml: string };
  carrierIds?: string[];
  observeMana?: boolean;
  placement?: boolean;
  /** A primary buff with an attack follow-up or a separate damaging stat set. */
  buffCast?: boolean;
  /** Non-hit utility spell, crystal/bell placement, meta channel or standalone inbuilt trigger verified on zero-hit + cadence/cost parity. */
  nonHitOffence?: boolean;
  triggerSource?: boolean;
  minionAction?: string;
}

type Metrics = Partial<Record<Metric, number>>;
interface OracleRecord extends Metrics {
  id: string;
  ok: boolean;
  error?: string;
  disabled?: string;
  skillId?: string;
  skillName?: string;
  part?: string;
  statSet?: number;
  weaponSet?: number;
  showAverage?: boolean;
  minion?: boolean;
  action?: string;
  triggerChance?: number;
  remote?: number;
  supports?: string[];
  links?: Array<{ skill: string; support: string }>;
}

function xmlEscape(text: string) {
  return text.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
  })[character]!);
}

function xmlAttributes(attributes: Record<string, string | number | undefined>) {
  return Object.entries(attributes)
    .filter((entry): entry is [string, string | number] => entry[1] !== undefined)
    .map(([key, value]) => `${key}="${xmlEscape(String(value))}"`)
    .join(' ');
}

function normalize(value: string) {
  return value.toLowerCase().replace(/\bsupport$/i, '').replace(/[^a-z0-9]/g, '');
}

const gemKey = (value: string) => normalize(value.split('/').at(-1)!);

function indexEffects(effects: Effect[]) {
  const aliases = new Map<string, Effect[]>();
  const names = new Map<string, Effect[]>();
  const index = (map: Map<string, Effect[]>, key: string, effect: Effect) => {
    const matches = map.get(key);
    if (matches) matches.push(effect);
    else map.set(key, [effect]);
  };
  for (const effect of effects) {
    for (const key of new Set([effect.skillId, effect.variantId, effect.gemId].flatMap(id => id ? [gemKey(id)] : []))) {
      index(aliases, key, effect);
    }
    if (effect.gemId) index(names, normalize(effect.name), effect);
  }
  return { aliases, names };
}

function resolveGem(game: GameId, entry: CompactGemEntry, index: ReturnType<typeof indexEffects>): MatrixGem | undefined {
  const aliases = [entry.id.replace(/^poe[12]_/, ''), ...(entry.altIds ?? []), ...(entry.gid ? [entry.gid] : [])];
  const name = normalize(entry.en);
  const sameCategory = (effect: Effect) => effect.support === (entry.cat === 'support');
  const matches = [...new Set(aliases.flatMap(alias => index.aliases.get(gemKey(alias)) ?? []))].filter(sameCategory);
  const byScore = (effect: Effect) =>
    Number(normalize(effect.name) === name) * 2 + Number(Boolean(effect.gemId)) * 4 +
    Number(Boolean(entry.gid) && effect.gemId === entry.gid) * 8;
  matches.sort((left, right) => byScore(right) - byScore(left) || left.skillId.localeCompare(right.skillId));
  // An exact-name fallback is safe only when upstream has a unique matching gem.
  const named = index.names.get(name)?.filter(sameCategory);
  const match = matches[0] ?? (named?.length === 1 ? named[0] : undefined);
  if (!match) return undefined;
  const weaponTypes = game === 'poe2' && entry.wreq === 'Trap' ? ['Trap'] :
    game === 'poe2' && entry.wreq === 'Unarmed' ? ['None'] : match.weaponTypes;
  // PoB lists the explosion before the throw (grantedEffectDisplayOrder = {1,0}).
  // Preserve the gem ID for linking but request the exact first effect in the XML.
  const explosion = game === 'poe2' && entry.wreq === 'Trap' && match.skillId.endsWith('ThrowPlayer')
    ? matches.find(candidate => candidate.skillId === match.skillId.replace('ThrowPlayer', 'Player')) : undefined;
  const effect = explosion ? { ...match, weaponTypes, skillId: explosion.skillId }
    : weaponTypes === match.weaponTypes ? match : { ...match, weaponTypes };
  const skillIds = [effect.skillId, ...matches.filter(candidate =>
    !candidate.gemId && normalize(candidate.name) === name).map(candidate => candidate.skillId)];
  // PoE 2 crossbow gems grant a load action and a separate firing skill.
  if (game === 'poe2' && effect.name.startsWith('Load ')) {
    skillIds.push(effect.skillId.replace('AmmoPlayer', 'Player'));
  }
  return { entry, effect, skillIds };
}

const weaponType = (type: string) => type.replace('Handed', 'Hand').replace(/^Unarmed$/, 'None');
const isOffhand = (type: string) => isShieldItemType(type) || type === 'Focus' || type === 'Quiver';

function matchesWeapon(requirement: string, type: string) {
  return weaponType(requirement) === weaponType(type) ||
    ((requirement === 'Any Shield' || requirement === 'Shield') && isShieldItemType(type)) ||
    (requirement === 'Armoured Shield' && isShieldItemType(type) && type !== 'Buckler');
}

function catalogWeapons(bases: CompactBaseItemsPayload, upstream: Weapon[]) {
  if (bases.game === 'poe1' && upstream.length) return upstream;
  const upstreamByName = new Map(upstream.map(base => [base.name, base]));
  return Object.entries(bases.bases).flatMap<Weapon>(([name, base]) => {
    if (!base.t || (!base.w && !isOffhand(base.t) && base.t !== 'Sceptre')) return [];
    const type = bases.game === 'poe2' && base.t === 'Shield'
      ? (base.g?.includes('buckler') ? 'Buckler' : 'Targe') : base.t;
    const upstreamBase = upstreamByName.get(name);
    return {
      name, type, oneHand: !isOffhand(type) && (upstreamBase?.oneHand ?? base.w?.[5] !== 1),
      damage: upstreamBase?.damage ?? (base.w ? base.w[0] + base.w[1] : 0),
      level: upstreamBase?.level ?? base.rq?.[0] ?? base.r?.[0] ?? 1,
    };
  });
}

export function selectWeapon(
  effect: Effect, tags: readonly string[], weapons: readonly Weapon[], support?: Effect,
): Equipment | undefined {
  const attack = tags.includes('attack');
  const restrictions = [effect.weaponTypes, support?.weaponTypes ?? []];
  const offhandTypes = restrictions.map(types => types.filter(type => isOffhand(type) || type.endsWith('Shield')));
  const mainTypes = restrictions.map((types, index) => types.filter(type => !offhandTypes[index]!.includes(type)));
  const allowed = (type: string) => mainTypes.every(types => !types.length || types.some(req => matchesWeapon(req, type)));
  const unarmed = effect.unarmed || support?.unarmed ||
    mainTypes.some(types => types.length === 1 && matchesWeapon(types[0]!, 'None'));
  const candidates = weapons.filter(weapon => weapon.level <= 90);
  const byLevel = (left: Weapon, right: Weapon) => Math.abs(60 - left.level) - Math.abs(60 - right.level);
  const needsOffhand = effect.shield || support?.shield || offhandTypes.some(types => types.length);
  const offhand = needsOffhand ? candidates.filter(weapon => isOffhand(weapon.type) &&
    (!(effect.shield || support?.shield) || isShieldItemType(weapon.type)) &&
    offhandTypes.every(types => !types.length || types.some(type => matchesWeapon(type, weapon.type))))
    .sort((left, right) => byLevel(left, right) || left.name.localeCompare(right.name))[0] : undefined;
  if (needsOffhand && !offhand || offhand && effect.dualWield) return undefined;
  if (unarmed) return allowed('None') && !effect.dualWield ? (offhand ? { off: offhand } : {}) : undefined;
  const preferred = !attack || tags.includes('wand') ? 'Wand' : tags.includes('bow') ? 'Bow' :
    tags.includes('crossbow') || tags.includes('ammunition') ? 'Crossbow' :
    tags.includes('spear') ? 'Spear' : tags.includes('quarterstaff') ? 'Quarterstaff' : 'One Hand Sword';
  const rank = (weapon: Weapon) => Number(matchesWeapon(preferred, weapon.type));
  const compatible = candidates.filter(weapon =>
    !isOffhand(weapon.type) && allowed(weapon.type) &&
    (!attack || weapon.damage > 0) &&
    (offhand?.type === 'Quiver' ? weapon.type === 'Bow' : !(effect.dualWield || offhand) || weapon.oneHand));
  compatible.sort((left, right) => rank(right) - rank(left) ||
    byLevel(left, right) ||
    right.damage - left.damage || left.name.localeCompare(right.name));
  for (const main of compatible) {
    if (!effect.dualWield) return { main, off: offhand };
    const off = compatible.find(weapon => !effect.differentWeapons || weapon.type !== main.type);
    if (off) return { main, off };
  }
  return allowed('None') && !effect.dualWield && offhand?.type !== 'Quiver' &&
    (offhand || mainTypes.some(types => types.length)) ? (offhand ? { off: offhand } : {}) : undefined;
}

export interface ProbeGroup {
  gems: Array<{ effect: Effect; name: string; statSet?: number; skillMinion?: string }>;
  active?: number;
  includeInFullDPS?: boolean;
  firingCrossbow?: boolean;
  slot?: string;
  source?: string;
}

// PoB 2 1.0 grants campaign bonuses through disconnected passives. Allocate
// the same default rewards as the WebPoB character and the 1.0 Oracle fixtures.
const campaignNodes = [9654, 14354, 17386, 34570, 46213, 48343, 49123, 49308, 55625];
function matrixNodes(game: GameId, nodes: string) {
  if (game === 'poe1') return nodes;
  return [...new Set([...nodes.split(','), ...campaignNodes.map(String)])].join(',');
}

export function buildProbeXml(
  game: GameId, groups: ProbeGroup[], equipment: Equipment, options: {
    mainGroup?: number;
    items?: Array<{ slot: string; text: string }>;
    config?: Record<string, number | boolean | string>;
    jewelPath?: number[];
    remote?: number[];
  } = {},
) {
  const poe2 = game === 'poe2';
  const root = poe2 ? 'PathOfBuilding2' : 'PathOfBuilding';
  const loadout = [
    ...([['Weapon 1', equipment.main], ['Weapon 2', equipment.off]] as const)
      .flatMap(([slot, base]) => base ? [{ slot, text: `Rarity: NORMAL\n${base.name}\nImplicits: 0` }] : []),
    { slot: 'Amulet', text: `Rarity: RARE\nMatrix Attributes\n${poe2 ? 'Azure' : 'Paua'} Amulet\nImplicits: 0\n+400 to all Attributes` },
    ...(options.items ?? []),
  ];
  const items = [...new Map(loadout.map(item => [item.slot, item])).values()];
  const jewelId = items.findIndex(item => item.slot === 'Jewel') + 1;
  const sockets = jewelId && options.jewelPath?.length
    ? `<Sockets><Socket nodeId="${options.jewelPath.at(-1)}" itemId="${jewelId}"/></Sockets>` : '';
  const spectres = groups.flatMap(group => group.gems.flatMap(gem =>
    gem.skillMinion ? [`<Spectre id="${xmlEscape(gem.skillMinion)}"/>`] : []));
  const skillXml = groups.map(group => {
    const gems = group.gems.map(({ effect, name, statSet, skillMinion }) => `<Gem ${xmlAttributes({
      gemId: effect.gemId, variantId: effect.variantId, skillId: effect.skillId,
      nameSpec: name, skillMinion, skillMinionSkill: skillMinion && !poe2 ? (skillMinion === 'SummonedReaper' ? 2 : 1) : undefined,
      level: effect.level ?? 20, quality: 0, enabled: 'true',
      enableGlobal2: group.firingCrossbow ? 'true' : undefined,
    })}${statSet ? `><StatSetIndex grantedEffect="${xmlEscape(effect.skillId)}" index="${statSet}"/></Gem>` : '/>'}`).join('\n');
    return `<Skill ${xmlAttributes({
      enabled: 'true', source: group.source, slot: group.slot ?? 'Body Armour', mainActiveSkill: group.active ?? 1,
      mainActiveSkillCalcs: group.active ?? 1, set1: 'true', set2: 'true',
      includeInFullDPS: group.includeInFullDPS ? 'true' : undefined,
    })}>
      ${gems}
    </Skill>`;
  }).join('\n');
  const inputs = Object.entries(options.config ?? {}).map(([name, value]) =>
    `<Input ${xmlAttributes({ name, [typeof value === 'boolean' ? 'boolean' : typeof value]: String(value) })}/>`,
  ).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<${root}>
  <Build level="90" targetVersion="${poe2 ? '0_1' : '3_0'}" className="${poe2 ? 'Sorceress' : 'Witch'}" ascendClassName="None" bandit="None" mainSocketGroup="${options.mainGroup ?? 1}"${spectres.length ? '>' + spectres.join('') + '</Build>' : '/>'}
  <Tree activeSpec="1"><Spec treeVersion="${VERSIONS[game]}" classId="${poe2 ? 7 : 3}" ${poe2 ? 'classInternalId="7"' : ''} ascendClassId="0" nodes="${matrixNodes(game, options.jewelPath?.concat(options.remote ?? []).join(',') ?? '54447')}">${sockets}</Spec></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0"><SkillSet id="1">
    ${skillXml}
  </SkillSet></Skills>
  <Items activeItemSet="1">
    ${items.map(({ text }, index) => `<Item id="${index + 1}">\n${xmlEscape(text)}\n</Item>`).join('\n')}
    <ItemSet id="1">${items.map(({ slot }, index) => slot === 'Jewel' ? '' :
      `<Slot name="${xmlEscape(slot)}" itemId="${index + 1}"${/^(Flask|Charm) /.test(slot) ? ' active="true"' : ''}/>`).join('')}</ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1">${inputs}</ConfigSet></Config>
</${root}>`;
}

function linked(gems: MatrixGem[], active = 1): ProbeGroup {
  return {
    gems: gems.map(({ effect, entry }) => ({
      effect, name: entry.en,
      // The first stat set places the object. Explicitly request the impact
      // or explosion when the second set carries the actual damage.
      statSet: entry.stypes?.some(t => t === 'Hazard' || t === 'IsTempestBell') &&
        entry.parts?.[0]?.am === undefined && entry.parts?.[1]?.am ? 2 : undefined,
    })),
    active,
    firingCrossbow: gems[0]?.effect.name.startsWith('Load '),
  };
}

function skillPattern(gem: CompactGemEntry) {
  const tags = gem.tags;
  if (tags.includes('ammunition')) return 'Crossbow ammunition';
  if (tags.includes('meta') || tags.includes('trigger')) return 'Triggered or item-granted skills';
  if (gem.mb || tags.includes('minion')) return 'Minion skills';
  if (tags.includes('damage_over_time')) return 'Damage over time';
  if (tags.includes('attack') && gem.asm !== undefined && gem.asm !== 1) return 'Attack speed multipliers';
  if (tags.includes('attack')) return 'Weapon attacks';
  return tags.includes('spell') ? 'Spells' : 'Other skills';
}

type ProbeFilter = (probe: Pick<Probe, 'id' | 'name' | 'pattern'>) => boolean;

const spiritGear = [{ slot: 'Body Armour', text: 'Rarity: RARE\nMatrix Spirit\nSilk Robe\nImplicits: 0\n+250 to Spirit' }];

// Only standalone skill probes use these verified damage phases.
const secondStatSetSkills = new Set([
  'BitterDeadPlayer', 'ElementalSunderingPlayer', 'FrostflameNovaPlayer', 'RollingSlamPlayer',
  'VolatileDeadPlayer', 'FungalTerrainPlayer', 'SandblastPlayer',
]);

function skillProbes(
  game: GameId, entries: CompactGemEntry[], catalog: Catalog, gems: Map<string, MatrixGem>, include: ProbeFilter,
): Probe[] {
  return entries.filter(entry => entry.cat === 'active').flatMap(entry => {
    const probe: Probe = { id: `skill-${entry.id}`, game, mode: 'skills', name: entry.en, pattern: skillPattern(entry) };
    if (!include(probe)) return [];
    const gem = gems.get(entry.id);
    if (!gem) return { ...probe, skip: 'No matching upstream skill or gem ID' };
    const equipment = selectWeapon(gem.effect, entry.tags, catalog.weapons);
    if (!equipment) return { ...probe, skip: 'No compatible weapon loadout' };
    const reservation = game === 'poe2' && Boolean(entry.sr);
    const group = linked([gem]);
    if (game === 'poe2' && secondStatSetSkills.has(gem.effect.skillId)) group.gems[0]!.statSet = 2;
    if (gem.effect.skillId === 'BloodShrineUniqueTriggeredExplodingToad') {
      const fireball = gems.get('poe1_fireball')!;
      group.gems[0]!.effect = { ...gem.effect, level: 1 };
      const source = 'Item:2:Matrix Attributes,Paua Amulet';
      return { ...probe, expectedSkills: gem.skillIds, expectedWebSkill: entry.en, triggerSource: true,
        xml: buildProbeXml(game, [linked([fireball]), { ...group, slot: 'Amulet', source }],
          selectWeapon(fireball.effect, fireball.entry.tags, catalog.weapons)!, { mainGroup: 2, items: [
            { slot: 'Amulet', text: 'Rarity: RARE\nMatrix Attributes\nPaua Amulet\nImplicits: 0\n+400 to all Attributes\n25% chance to Trigger Explosive Toad when you kill an Enemy' },
          ] }) };
    }
    if (entry.id.startsWith('poe1_raisespectre')) {
      group.gems[0]!.skillMinion = 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/OakHigh';
      probe.minionAction = 'MeleeAtAnimationSpeed';
    }
    if (entry.id.startsWith('poe1_summonreaper')) {
      group.gems[0]!.skillMinion = 'SummonedReaper';
      probe.minionAction = 'SummonedReaperMelee';
    }
    if (entry.id === 'poe1_frozensweep') {
      const parent = gems.get('poe1_frozenlegion');
      if (parent) Object.assign(group, linked([parent], 2));
    }
    if (entry.id === 'poe2_summonspectre') {
      // Lost Men Subjugator has a single default melee action and a 50 Spirit reservation.
      group.gems[0]!.skillMinion = 'Metadata/Monsters/BoneCultists/BoneCultists_Savage/BoneCultists_Savage__';
    }
    return {
      ...probe, reservation, expectedSkills: gem.skillIds,
      placement: game === 'poe2' && (entry.stypes?.includes('SummonsTotem') && !entry.stypes.includes('Meta') ||
        gem.effect.skillId === 'RedbladeForgePlayer'),
      buffCast: game === 'poe2' && entry.stypes?.includes('Buff') && Boolean(entry.ct) && !entry.sdata?.fakeHit &&
        (entry.tags.includes('attack') && !entry.stypes.includes('Attack') && !entry.stypes.includes('Hit') ||
          entry.parts?.[0]?.name === 'Buff' && entry.parts[0].hit === false),
      nonHitOffence: /^(?:poe1_(?:arcanecloak|arcanelink|flamelink|poachersmark|sigilofpower|spellslinger)|poe2_(?:cracklingpalm|gelidpalm|ascendancyelementalstorm|frozenlocus|valakoscharge|hollowfocus|hollowform|soulextraction))$/.test(entry.id),
      // Gems.lua lists the hidden Hailstorm as Apocalypse's first additional effect.
      expectedWebSkill: entry.id === 'poe2_apocalypsecoldplayer' && gem.effect.skillId === 'ApocalypseColdPlayer'
        ? 'Apocalypse' : entry.en,
      xml: buildProbeXml(game, [group], equipment, reservation ? { items: spiritGear } : {}),
    };
  });
}

// Fixed, ordered samples of commonly linked damage, speed, trigger, ailment and minion supports.
const SUPPORTS = {
  poe1: [
    'Faster Attacks', 'Multistrike', 'Elemental Damage with Attacks', 'Inspiration', 'Trinity',
    'Greater Multiple Projectiles', 'Returning Projectiles', 'Mirage Archer', 'Barrage', 'Pierce',
    'Chain', 'Fork', 'Added Cold Damage', 'Added Lightning Damage', 'Added Fire Damage', 'Brutality',
    'Vicious Projectiles', 'Vile Toxins', 'Chance to Poison', 'Deadly Ailments', 'Unbound Ailments',
    'Swift Affliction', 'Void Manipulation', 'Withering Touch', 'Melee Physical Damage', 'Fortify',
    'Ruthless', 'Close Combat', 'Impale', 'Pulverise', 'Trauma', 'Lifetap', 'Increased Critical Strikes',
    'Increased Critical Damage', 'Cast On Critical Strike', 'Cast while Channelling', 'Spellslinger',
    'Faster Casting', 'Spell Echo', 'Unleash', 'Controlled Destruction', 'Elemental Focus',
    'Fire Penetration', 'Cold Penetration', 'Lightning Penetration', 'Combustion', 'Concentrated Effect',
    'Efficacy', 'Empower', 'Minion Damage', 'Minion Speed', 'Feeding Frenzy', 'Predator', 'Meat Shield',
    'Blastchain Mine', 'Trap', 'Spell Totem',
  ],
  poe2: [
    'Rapid Attacks I', 'Rapid Attacks II', 'Rapid Casting I', 'Rapid Casting II', 'Rapid Casting III',
    'Brutality I', 'Brutality II', 'Brutality III', 'Heft', 'Close Combat I', 'Close Combat II',
    'Rage I', 'Rage II', 'Rage III', 'Execute I', 'Execute II', 'Execute III', 'Ambush',
    'Inexorable Critical I', 'Inexorable Critical II', 'Supercritical', 'Pinpoint Critical',
    'Multishot I', 'Multishot II', 'Pierce I', 'Pierce II', 'Chain I', 'Chain II',
    'Projectile Acceleration I', 'Projectile Acceleration II', 'Concentrated Area',
    'Magnified Area I', 'Magnified Area II', 'Spell Echo', 'Controlled Destruction',
    'Fire Penetration I', 'Fire Penetration II', 'Cold Penetration', 'Lightning Penetration',
    'Fire Attunement', 'Cold Attunement', 'Lightning Attunement', 'Immolate', 'Poison I', 'Poison II',
    'Deadly Poison I', 'Deadly Poison II', 'Withering Touch', 'Minion Mastery', 'Minion Instability',
    'Minion Splash I', 'Minion Splash II', 'Minion Pact I', 'Hulking Minions', 'Crazed Minions',
    'Feeding Frenzy I', 'Last Gasp', 'Elemental Armament II',
  ],
} as const;

function supportMatches(support: CompactGemEntry, active: CompactGemEntry) {
  const playerTypes = new Set(active.stypes?.map(type => type.toLowerCase()));
  const minionTypes = new Set(active.mstypes?.map(type => type.toLowerCase()));
  const required = !support.reqTypes?.length || doesTypeExpressionMatch(support.reqTypes, playerTypes, minionTypes);
  return required && (!support.excTypes?.length ||
    !doesTypeExpressionMatch(support.excTypes, playerTypes, minionTypes));
}

function supportProbes(
  game: GameId, entries: CompactGemEntry[], catalog: Catalog, gems: Map<string, MatrixGem>, include: ProbeFilter,
): Probe[] {
  const values = [...gems.values()];
  const names = new Map<string, MatrixGem>();
  for (const gem of values) names.set(`${gem.entry.cat}/${normalize(gem.entry.en)}`, gem);
  const get = (name: string) => names.get(`active/${normalize(name)}`);
  const canonical = (game === 'poe1'
    ? ['Heavy Strike', 'Lightning Arrow', 'Fireball', 'Spark', 'Ice Nova', 'Raise Zombie', 'Summon Skeletons', 'Puncture', 'Toxic Rain', 'Cyclone',
       'Bear Trap', 'Icicle Mine', 'Artillery Ballista', 'Vaal Arc', 'Smite']
    : ['Mace Strike', 'Lightning Arrow', 'Fireball', 'Spark', 'Ice Nova', 'Skeletal Warrior', 'Raise Zombie', 'Earthquake', 'Rapid Shot',
       'Frost Bomb', 'Explosive Grenade', 'Artillery Ballista', 'Conductive Runes', 'Hammer of the Gods',
       'Seismic Cry', 'Ancestral Cry', 'Shrapnel Trap'])
    .flatMap(name => get(name) ?? []);
  // Keep archetypes in a fixed order before falling back to catalog order.
  // Some buffs have base damage for a secondary trigger, not a castable hit.
  const actives = values.filter(({ entry, effect }) => entry.cat === 'active' && effect.gemId);
  const damaging = ({ entry }: MatrixGem) => (entry.bd || entry.am || entry.mb) &&
    !entry.sr && !entry.tags.some(tag => ['persistent', 'aura', 'mark', 'curse', 'warcry'].includes(tag));
  const candidates = [...new Set([...canonical, ...actives.filter(damaging),
    ...actives.filter(({ entry }) => entry.bd || entry.am || entry.mb), ...actives])];
  const minionsFirst = [...candidates].sort((left, right) =>
    Number(Boolean(right.entry.mb)) - Number(Boolean(left.entry.mb)));
  const fixed = SUPPORTS[game].map(name => ({
    name, id: normalize(name), support: name === 'Spellslinger' ? get(name) : names.get(`support/${normalize(name)}`),
  }));
  const covered = new Set(fixed.flatMap(({ name, support }) => {
    const entry = support?.entry ?? entries.find(entry => entry.cat === 'support' && normalize(entry.en) === normalize(name));
    return entry ? [entry.id] : [];
  }));
  const discovered = entries.filter(entry => entry.cat === 'support' && !covered.has(entry.id))
    .map(entry => ({ name: entry.en, id: `catalog-${entry.id}`, support: gems.get(entry.id) }));
  return [...fixed, ...discovered].flatMap(({ name, id, support }) => {
    const probe: Probe = { id: `support-${game}-${id}`, name, game, mode: 'supports', pattern: 'Linked support effects' };
    if (game === 'poe2' && name === "Brutus' Brain") probe.minionAction = 'MinionMeleeStep';
    if (game === 'poe2' && name === 'Commandment') probe.minionAction = 'MeleeAtAnimationSpeedWolfPackleader';
    const slinger = name === 'Spellslinger' && game === 'poe1';
    const trigger = slinger || (game === 'poe1' && name.startsWith('Cast '));
    if (!include({ ...probe, pattern: trigger ? 'Trigger supports' : probe.pattern })) return [];
    if (!support || (support.entry.cat !== 'support' && !slinger)) {
      return { ...probe, skip: 'Support absent in the current catalog' };
    }
    // Arrogance converts the reservation of a persistent skill to life.
    // Use a damaging herald instead of a mine with temporary reservation.
    const minion = probe.minionAction && get(name === 'Commandment' ? 'Azmerian Wolf' : 'Skeletal Warrior');
    const payload = minion || (trigger ? get('Fireball') :
      game === 'poe1' && support.effect.skillId === 'SupportArrogance' ? get('Herald of Agony') : undefined);
    const source = trigger ? get(slinger ? 'Frenzy' : 'Cyclone') : undefined;
    const pact = name === 'Minion Pact I';
    const preferred = support.entry.tags.includes('minion') && !pact ? minionsFirst : candidates;
    const active = payload ?? preferred.find(gem => supportMatches(support.entry, gem.entry) &&
      selectWeapon(gem.effect, gem.entry.tags, catalog.weapons, support.effect));
    if (!active || (trigger && !source)) return { ...probe, skip: 'No compatible active skill' };
    const types = active.entry.stypes ?? [];
    const reservation = game === 'poe2' && !active.entry.mb && (Boolean(active.entry.sr) || types.includes('IsBlasphemy'));
    // Observe the actual linked aura, warcry, curse or mark from a separate
    // damaging group. Check the effect list of the carrier, not the observer.
    const observe = !trigger && !reservation && (types.includes('Warcry') || types.includes('Mark') ||
      game === 'poe1' && (types.some(t => ['AppliesCurse', 'Link', 'Offering'].includes(t)) ||
        types.includes('Aura') && !types.includes('Attack') && !types.includes('Damage')));
    const observer = observe ? get(types.includes('Warcry') ? (game === 'poe1' ? 'Heavy Strike' : 'Earthquake') :
      types.includes('AppliesCurse') && !types.includes('Mark') ? 'Spark' : 'Fireball') : undefined;
    const weaponSkill = source ?? observer ?? active;
    const equipment = selectWeapon(weaponSkill.effect, slinger ? ['attack', 'wand'] : weaponSkill.entry.tags,
      catalog.weapons, support.effect);
    if (!equipment) return { ...probe, skip: 'No compatible weapon loadout' };
    const base = slinger ? [linked([source!]), linked([active])] : [linked(source ? [source, active] : [active], source ? 2 : 1)];
    const linkedGroups = slinger ? [base[0]!, linked([support, active], 2)] :
      [linked(source ? [source, active, support] : [active, support], source ? 2 : 1)];
    if (game === 'poe1' && support.effect.skillId === 'SupportDarkRitual') {
      // The hidden support is granted by Bane, never socketed on its own.
      linkedGroups[0] = linked([active, get('Bane')!]);
    }
    if (game === 'poe1' && support.effect.skillId === 'GeneralsCrySupport') {
      linkedGroups[0] = linked([active, get("General's Cry")!]);
    }
    // These supports come from the parent gem and quiver respectively. Assert
    // their actual link in effectList, never socket a second hidden support.
    let primary: string | undefined;
    if (game === 'poe1' && support.effect.skillId === 'SupportBrandSupport') {
      linkedGroups[0] = linked([active, get('Arcanist Brand')!]);
    }
    if (game === 'poe1' && support.effect.skillId === 'SupportTriggerBowSkillOnBowAttack') {
      const quiver = "Rarity: UNIQUE\nMaloney's Mechanism\nOrnate Quiver\nImplicits: 1\nHas 1 Socket\nHas 2 Sockets\n" +
        "Trigger a Socketed Bow Skill when you Attack with a Bow, with a 1 second Cooldown";
      primary = buildProbeXml(game, [{ ...linked([active]), slot: 'Weapon 2' }, linked([get('Ice Shot')!])],
        { main: equipment.main }, { items: [{ slot: 'Weapon 2', text: quiver }] });
    }
    if (observer) {
      base.unshift(linked([observer]));
      linkedGroups.unshift(linked([observer]));
    }
    // Keep the curse as the main skill so its cast speed and mana cost stay
    // covered, and measure its effect on a chaos spell through FullDPS.
    if (game === 'poe2' && types.includes('AppliesCurse') && !observer && !reservation) {
      const chaosSpell = { ...linked([get('Essence Drain')!]), includeInFullDPS: true };
      base.push(chaosSpell);
      linkedGroups.push(chaosSpell);
    }
    if (types.includes('IsBlasphemy')) {
      const curse = get('Despair')!;
      base[0] = linked([active, curse]);
      linkedGroups[0] = linked([active, curse, support]);
    }
    const ballista = game === 'poe2' && types.includes('TotemsAreBallistae');
    if (ballista) base[0]!.active = linkedGroups[0]!.active = 2;
    const companion = pact ? get('Skeletal Warrior') : undefined;
    if (companion) {
      base.push(linked([companion]));
      linkedGroups.push(linked([companion]));
    }
    const options = { mainGroup: slinger ? 2 : 1, items: reservation ? spiritGear : undefined, config: /^(?:Execute|Ambush)\b/.test(name)
      ? { [name === 'Ambush' ? 'conditionEnemyFullLife' : 'conditionEnemyLowLife']: true } : undefined };
    return {
      ...probe, pattern: trigger ? 'Trigger supports' : probe.pattern,
      xml: primary ?? buildProbeXml(game, linkedGroups, equipment, options),
      baseline: { id: `${probe.id}-baseline`, xml: buildProbeXml(game, base, equipment, options) },
      expectedSkills: observer?.skillIds ?? (ballista ? ['ArtilleryBallistaProjectilePlayer'] : active.skillIds),
      expectedWebSkill: observer?.entry.en ?? (ballista ? 'Ballista Bolt' : active.entry.en),
      supportIds: trigger ? undefined : support.skillIds, reservation,
      carrierIds: observer || ballista ? active.skillIds : undefined,
      observeMana: Boolean(observer && types.includes('Aura')),
    };
  });
}

function jewelPath(tree: PassiveTreeData, cluster: boolean) {
  const start = tree.classStartNodeIds[tree.game === 'poe1' ? 'Witch' : 'Sorceress']!;
  const socketName = tree.game === 'poe2' ? 'Jewel Socket' : cluster ? 'Large Jewel Socket' : 'Basic Jewel Socket';
  const paths = [[start]];
  const visited = new Set([start]);
  for (const path of paths) {
    const node = tree.nodes[path.at(-1)!]!;
    if (node.kind === 'jewel' && node.name.en === socketName) return path;
    for (const id of node.adjacent) {
      const next = tree.nodes[id];
      if (visited.has(id) || !next || next.ascendancyId || next.kind === 'start' || next.isClassOptionShadow) continue;
      visited.add(id);
      paths.push([...path, id]);
    }
  }
  throw new Error(`No ${cluster ? 'outer ' : ''}jewel socket reachable from ${tree.game} class start`);
}

function uniqueProbes(
  game: GameId, data: ReturnType<typeof registerData>, catalog: Catalog, gems: Map<string, MatrixGem>, include: ProbeFilter,
): Probe[] {
  const findSkill = (id: string) => gems.get(`${game}_${id}`);
  const arrow = findSkill('lightningarrow');
  const spark = findSkill('spark');
  const paths = new Map<boolean, number[]>();
  return data.uniques.flatMap<Probe>(entry => {
    const probe: Probe = {
      id: `unique-${game}-${encodeURIComponent(entry.en)}-${encodeURIComponent(entry.b)}`,
      game, mode: 'uniques', name: entry.en, pattern: `Unique ${entry.s}`,
    };
    if (!include(probe)) return [];
    const baseType = data.bases.bases[entry.b]?.t;
    const quiver = entry.s === 'Weapon 2' && (baseType === 'Quiver' || entry.b.endsWith('Quiver'));
    // Bow attacks need a bow. Spells can still exercise non-bow weapons and offhands.
    const active = quiver || (game === 'poe1' && (
      entry.s === 'Weapon 1' ? baseType === 'Bow' : entry.s !== 'Weapon 2'
    )) ? arrow : spark;
    if (!active) return { ...probe, skip: 'Missing upstream reference skill' };
    const equipment = entry.s === 'Weapon 1' ? {} : selectWeapon(
      active.effect, active.entry.tags, catalog.weapons.filter(weapon =>
        entry.s !== 'Weapon 2' || quiver || weapon.oneHand),
    );
    if (!equipment) return { ...probe, skip: 'No compatible reference loadout' };
    const fromNothing = game === 'poe2' && entry.en === 'From Nothing';
    if (game === 'poe2' && entry.en === 'Stone of Lazhwar') {
      equipment.main = catalog.weapons.find(w => w.name === 'Flanged Mace' && w.oneHand);
      equipment.off = catalog.weapons.find(w => w.name === 'Aged Tower Shield');
      if (!equipment.main || !equipment.off) throw new Error('Missing Lazhwar shield control');
    }
    const cluster = game === 'poe1' && entry.b.endsWith('Cluster Jewel');
    if (entry.s === 'Jewel' && !paths.has(cluster)) paths.set(cluster, jewelPath(data.tree, cluster));
    const historic = game === 'poe2' && entry.b === 'Timeless Jewel';
    // Use the same connected route as the targeted 1.0 jewel controls.
    const fixture = fromNothing ? 'poe2_jewel_from_nothing_ci_radius' : historic
      ? 'poe2_timeless_tecrod_partial_life_cost_conv' : undefined;
    const route = fixture && ORACLE_BENCHMARKS.find(b => b.id === fixture)!.xml.match(/ nodes="([^"]+)"/)![1]!.split(',').map(Number);
    const socket = historic ? 47055 : 26196;
    const text = historic
      ? uniqueText(game, entry).replace('Timeless Jewel\n', 'Timeless Jewel\nRadius: Very Large\n')
      : uniqueText(game, entry);
    const xml = buildProbeXml(game, [linked([active])], equipment, {
      items: [{ slot: entry.s, text: fromNothing ? text.replace('Diamond\n', 'Diamond\nRadius: Small\n') : text }],
      jewelPath: route ? route.slice(0, route.indexOf(socket) + 1) : entry.s === 'Jewel' ? paths.get(cluster) : undefined,
      remote: fromNothing ? [19003, 12166] : historic ? [56349] : undefined,
    });
    if (fromNothing) probe.carrier = { id: probe.id + '-empty', xml: xml.replace(/<Sockets>.*?<\/Sockets>/, '') };
    if ((game === 'poe1' && ['Maelström Staff', 'Ancient Spirit Shield'].includes(entry.b)) ||
        (game === 'poe2' && entry.en === 'Stone of Lazhwar')) {
      probe.carrier = { id: probe.id + '-white', xml: buildProbeXml(game, [linked([active])], equipment, {
        items: [{ slot: entry.s, text: 'Rarity: NORMAL\n' + carrierBase(game, entry.b) + '\nImplicits: 0' }],
      }) };
    }
    return { ...probe, expectedSkills: active.skillIds, expectedWebSkill: active.entry.en, xml };
  });
}

// PoB1 Data/Uniques/jewel.lua. Radius is an item header, not a default
// for arbitrary imported jewels. Keep public catalog names in probe IDs.
const jewelRadii = new Map([
  ...['The Light of Meaning', 'Might of the Meek', 'The Perandus Pact', 'Brute Force Solution',
    'Careful Planning', 'Efficient Training', 'Fluid Motion', 'Brutal Restraint', 'Elegant Hubris',
    'Glorious Vanity', 'Lethal Pride'].map(name => [name, 'Large'] as const),
  ...['Tempered Flesh', 'Transcendent Flesh', 'Tempered Mind', 'Transcendent Mind',
    'Weight of the Empire'].map(name => [name, 'Medium'] as const),
  ['Unnatural Instinct', 'Small'] as const,
]);

function carrierBase(game: GameId, base: string) {
  return game === 'poe1' && base === 'Maelström Staff' ? 'Maelstrom Staff' : base;
}

export function uniqueText(game: GameId, entry: CompactUniqueEntry) {
  const item = instantiateUniqueItem(game, entry, 0);
  const text = item.rawText ?? [
    'Rarity: UNIQUE', item.name, item.baseName,
    `Implicits: ${item.implicits.length}`, ...item.implicits, ...item.explicits,
  ].join('\n');
  const radius = game === 'poe1' && entry.s === 'Jewel' && jewelRadii.get(entry.en);
  return text.replace('\n' + entry.b + '\n', '\n' + carrierBase(game, entry.b) + '\n')
    .replace(/^Implicits:/m, radius ? `Radius: ${radius}\nImplicits:` : 'Implicits:');
}

const MECHANIC_BENCHMARKS = {
  poe1: [
    ['poe1_tornado_shot_gloves_secondary_proj', 'Pseudo-links and projectile parts'],
    ['poe1_spectre_naval_officer_warlord', 'Configured support spectres'],
    ['poe1_animate_guardian_kingmaker_tyrant', 'Animate Guardian equipment'],
    ['poe1_unique_crystallised_omniscience_ele_pen_res', 'Attribute conversion'],
    ['poe1_glacial_hammer_trauma_100pct_asm', 'Trauma stacks'],
    ['poe1_coc_trigger_cdr_ice_nova', 'Trigger rate'],
    ['poe1_v054_ir_shrine_spellslinger_deathmarked', 'Trigger rate'],
    ['poe1_tornadoshot_80pct_asm_boots_tailwind', 'Attack speed multipliers'],
    ['poe1_kernel_ambidexterity_alternating_dual_wield', 'Attack speed multipliers'],
  ],
  poe2: [
    ['poe2_weapon_set2_passives_swap', 'Weapon set passives'],
    ['poe2_keystone_giants_blood_2h_shield', "Giant's Blood"],
    ['poe2_crossbow_additional_bolt_instant_reload', 'Crossbow reload'],
    ['poe2_sorc_archmage_spark_spirit', 'Spirit reservation'],
    ['poe2_keystone_chaos_inoculation_es', 'Energy shield and Chaos Inoculation'],
    ['poe2_kernel_f4_incoming_evade_deflection', 'Deflection'],
    ['poe2_cross_weapon_set_sigil_of_power', 'Weapon set passives'],
    ['poe2_keystone_hollow_palm_weapon_set2_unarmed', 'Unarmed weapon set'],
  ],
} as const;

function mechanicProbes(game: GameId, catalog: Catalog, gems: Map<string, MatrixGem>): Probe[] {
  const probes: Probe[] = MECHANIC_BENCHMARKS[game].map(([id, pattern]) => {
    const fixtureId = id === 'poe2_keystone_giants_blood_2h_shield' ? 'poe2_v1_keystone_giants_blood_2h_shield' : id;
    const benchmark = ORACLE_BENCHMARKS.find(entry => entry.id === fixtureId && entry.game === game);
    if (!benchmark) throw new Error(`Missing mechanic benchmark ${id}`);
    // Some snapshot fixtures intentionally target older trees. Only the matrix uses the current tree.
    const xml = benchmark.xml.replace(/treeVersion="[^"]+"/g, `treeVersion="${VERSIONS[game]}"`)
      .replace(/ nodes="([^"]+)"/, (_, nodes: string) => ` nodes="${matrixNodes(game, nodes)}"`);
    return { id: `mechanic-${id}`, game, mode: 'mechanics', name: benchmark.title, pattern, xml };
  });
  const add = (id: string, name: string, pattern: string, xml: string) =>
    probes.push({ id: `mechanic-${game}-${id}`, game, mode: 'mechanics', name, pattern, xml });
  const get = (name: string) => {
    const gem = [...gems.values()].find(candidate => candidate.entry.en.toLowerCase() === name.toLowerCase());
    if (!gem) throw new Error(`Missing mechanic gem ${name} for ${game}`);
    return gem;
  };
  if (game === 'poe1') {
    for (const name of ['Cyclone', 'Blade Flurry', 'Heavy Strike']) {
      const gem = get(name);
      const equipment = selectWeapon(gem.effect, gem.entry.tags, catalog.weapons)!;
      add(normalize(name), name, 'Attack speed multipliers', buildProbeXml(game, [linked([gem])], equipment, {
        config: { customMods: '25% increased Attack Speed\n10% increased Action Speed' },
      }));
    }
    const spell = get('Fireball');
    const channel = get('Cyclone');
    const trigger = get('Cast while Channelling');
    const gear = selectWeapon(channel.effect, channel.entry.tags, catalog.weapons)!;
    add('cwc', 'Cyclone Cast while Channelling Fireball', 'Trigger rate',
      buildProbeXml(game, [linked([channel, spell, trigger], 2)], gear));
    const wand = selectWeapon(spell.effect, spell.entry.tags, catalog.weapons)!;
    add('kalandra', "Kalandra's Touch mirrored ring", 'Mirrored ring', buildProbeXml(game, [linked([spell])], wand, {
      items: [
        { slot: 'Ring 1', text: 'Rarity: RARE\nMatrix Ring\nCoral Ring\nImplicits: 0\n+55 to maximum Life\n+25 to Intelligence' },
        { slot: 'Ring 2', text: "Rarity: UNIQUE\nKalandra's Touch\nRing\nImplicits: 0\nReflects opposite Ring" },
      ],
    }));
  } else {
    const weaponSet = probes.find(probe => probe.id.endsWith('weapon_set2_passives_swap'))!;
    add('weapon-set-1', 'Weapon Set I passive allocation', 'Weapon set passives',
      weaponSet.xml!.replace('useSecondWeaponSet="true"', 'useSecondWeaponSet="false"'));
    const spell = get('Fireball');
    const meta = get('Cast on Critical');
    const spark = get('Spark');
    // PoB automatically includes the equipped two-handed mace's default
    // attack as an energy source. Spell out that third group on both sides.
    const mace = catalog.effects.find(effect => effect.skillId === 'Melee2HMacePlayer')!;
    const maul = selectWeapon(mace, ['attack'], catalog.weapons)!;
    add('cast-on-crit-spirit', 'Cast on Critical Fireball with Spark and Mace Strike', 'Spirit reservation and meta gems',
      buildProbeXml(game, [linked([spark]), linked([meta, spell], 2), { gems: [{ effect: mace, name: mace.name }] }],
        maul, { mainGroup: 2, items: spiritGear }));
    const crossbow = probes.find(probe => probe.id.endsWith('crossbow_additional_bolt_instant_reload'))!;
    add('reload-speed', 'Crossbow additional bolt and 40% increased reload speed', 'Crossbow reload',
      crossbow.xml!.replace('Loads an additional bolt\n', 'Loads an additional bolt\n40% increased Reload Speed\n'));
  }
  return probes;
}

type Gap = 'SPEED_GAP' | 'DPS_GAP' | 'CRIT_HIT_GAP' | 'COST_RESOURCE_GAP' | 'DEFENCE_GAP' | 'MINOR_GAP' | 'ZERO_VS_NONZERO';
type Status = Gap | 'PASS' | 'ORACLE_SKIPPED' | 'ERROR';

const METRICS = {
  Speed: ['SPEED_GAP', 0.02, 0.02],
  SkillTriggerRate: ['SPEED_GAP', 0.02, 0.02],
  AverageDamage: ['DPS_GAP', 0.05, 1],
  AverageHit: ['DPS_GAP', 0.05, 1],
  TotalDPS: ['DPS_GAP', 0.05, 1],
  CombinedDPS: ['DPS_GAP', 0.05, 1],
  FullDPS: ['DPS_GAP', 0.05, 1],
  IgniteDPS: ['DPS_GAP', 0.05, 1],
  BleedDPS: ['DPS_GAP', 0.05, 1],
  TotalPoisonDPS: ['DPS_GAP', 0.05, 1],
  ImpaleDPS: ['DPS_GAP', 0.05, 1],
  CritChance: ['CRIT_HIT_GAP', 0.02, 0.05],
  CritMultiplier: ['CRIT_HIT_GAP', 0.02, 1],
  HitChance: ['CRIT_HIT_GAP', 0.02, 1],
  ManaCost: ['COST_RESOURCE_GAP', 0.02, 1],
  LifeCost: ['COST_RESOURCE_GAP', 0.02, 1],
  Mana: ['COST_RESOURCE_GAP', 0.02, 1],
  ManaUnreserved: ['COST_RESOURCE_GAP', 0.02, 1],
  Spirit: ['COST_RESOURCE_GAP', 0.02, 1],
  SpiritReserved: ['COST_RESOURCE_GAP', 0.02, 1],
  SpiritUnreserved: ['COST_RESOURCE_GAP', 0.02, 1],
  Life: ['DEFENCE_GAP', 0.02, 1],
  LifeRegen: ['DEFENCE_GAP', 0.02, 0.2],
  EnergyShield: ['DEFENCE_GAP', 0.02, 1],
  Armour: ['DEFENCE_GAP', 0.02, 1],
  Evasion: ['DEFENCE_GAP', 0.02, 1],
  BlockChance: ['DEFENCE_GAP', 0.02, 1],
  ChaosResist: ['DEFENCE_GAP', 0.02, 1],
  FireResist: ['DEFENCE_GAP', 0.02, 1],
  DeflectionRating: ['DEFENCE_GAP', 0.02, 1],
  DeflectChance: ['DEFENCE_GAP', 0.02, 1],
  Str: ['DEFENCE_GAP', 0.02, 1],
  Dex: ['DEFENCE_GAP', 0.02, 1],
  Int: ['DEFENCE_GAP', 0.02, 1],
  EffectiveMovementSpeedMod: ['DEFENCE_GAP', 0.02, 0.01],
} as const;
type Metric = keyof typeof METRICS;
const OFFENCE = (Object.keys(METRICS) as Metric[]).filter(metric =>
  ['SPEED_GAP', 'DPS_GAP', 'CRIT_HIT_GAP'].includes(METRICS[metric][0]) ||
  metric === 'ManaCost' || metric === 'LifeCost');
const DAMAGE = OFFENCE.filter(metric => METRICS[metric][0] === 'DPS_GAP');
const MARGINAL = OFFENCE.filter(metric => METRICS[metric][0] !== 'CRIT_HIT_GAP' ||
  metric === 'CritChance' || metric === 'CritMultiplier');

interface Difference {
  metric: Metric;
  oracle: number;
  web: number;
  relative: number | null;
  signedAbsolute: number;
  gap: Gap | null;
  zeroMismatch: boolean;
  comparison: 'direct' | 'support-factor';
}

export function classify(oracle: Metrics, web: Metrics, metrics: readonly Metric[],
  baseline?: { oracle: Metrics; web: Metrics }): {
    differences: Difference[]; gaps: Gap[]; status: Status; reason?: string;
  } {
  const differences: Difference[] = [];
  for (const metric of metrics) {
    let expected = oracle[metric];
    let actual = web[metric];
    if (expected === undefined || actual === undefined) continue;
    if (!Number.isFinite(expected) || !Number.isFinite(actual)) {
      return { differences, gaps: [], status: 'ERROR', reason: `Non-finite metric value for ${metric}` };
    }
    const [family, threshold, absolute] = METRICS[metric];
    const beforeOracle = baseline?.oracle[metric];
    const beforeWeb = baseline?.web[metric];
    if ((beforeOracle !== undefined && !Number.isFinite(beforeOracle)) ||
        (beforeWeb !== undefined && !Number.isFinite(beforeWeb))) {
      return { differences, gaps: [], status: 'ERROR', reason: `Non-finite baseline metric value for ${metric}` };
    }
    const marginal = beforeOracle !== undefined && beforeWeb !== undefined && beforeOracle > 0 && beforeWeb > 0;
    if (marginal) {
      expected /= beforeOracle;
      actual /= beforeWeb;
    }
    const signedAbsolute = actual - expected;
    const relative = expected !== 0 ? signedAbsolute / Math.abs(expected) : null;
    if (!Number.isFinite(expected) || !Number.isFinite(actual) || !Number.isFinite(signedAbsolute) ||
        (relative !== null && !Number.isFinite(relative))) {
      return { differences, gaps: [], status: 'ERROR', reason: `Non-finite computed metric value for ${metric}` };
    }
    const zeroMismatch = expected === 0 && actual > 0 || actual === 0 && expected > 0;
    const differs = Math.abs(signedAbsolute) > (marginal ? 0.002 : absolute) && (relative === null || Math.abs(relative) > 0.02 + 1e-12);
    const gap = zeroMismatch ? 'ZERO_VS_NONZERO' : differs ?
      (relative === null || Math.abs(relative) > threshold + 1e-12 ? family : 'MINOR_GAP') : null;
    differences.push({ metric, oracle: expected, web: actual, relative, signedAbsolute, gap, zeroMismatch,
      comparison: marginal ? 'support-factor' : 'direct' });
  }
  if (differences.length === 0) {
    return { differences, gaps: [], status: 'ERROR', reason: 'No shared metrics to compare' };
  }
  const gaps = [...new Set(differences.flatMap(({ gap, metric }) => gap === 'ZERO_VS_NONZERO'
    ? [gap, METRICS[metric][0]] : gap ? [gap] : []))];
  const priority = ['ZERO_VS_NONZERO', 'SPEED_GAP', 'DPS_GAP', 'CRIT_HIT_GAP',
    'COST_RESOURCE_GAP', 'DEFENCE_GAP', 'MINOR_GAP'] as const;
  return { differences, gaps, status: priority.find(gap => gaps.includes(gap)) ?? 'PASS' };
}

function oracleMetrics(record: OracleRecord): Metrics {
  return {
    ...record,
    CritMultiplier: record.CritMultiplier === undefined ? undefined :
      record.CritMultiplier > 10 ? record.CritMultiplier : record.CritMultiplier * 100,
    TotalDPS: record.TotalDPS ?? 0,
    CombinedDPS: record.CombinedDPS ?? 0,
    IgniteDPS: record.IgniteDPS ?? 0,
    BleedDPS: record.BleedDPS ?? 0,
    TotalPoisonDPS: record.TotalPoisonDPS ?? 0,
    ImpaleDPS: record.ImpaleDPS ?? 0,
    SkillTriggerRate: record.SkillTriggerRate ?? 0,
    ManaCost: record.ManaCost ?? 0,
    LifeCost: record.LifeCost ?? 0,
    SpiritReserved: record.SpiritReserved ?? (record.Spirit !== undefined && record.SpiritUnreserved !== undefined
      ? record.Spirit - record.SpiritUnreserved : undefined),
  };
}

function webMetrics({ offence, defence }: CalcOutput): Metrics {
  return {
    Speed: 'cooldownUseRate' in offence && typeof offence.cooldownUseRate === 'number'
      ? offence.cooldownUseRate : offence.speed,
    SkillTriggerRate: offence.triggerRate ?? 0,
    AverageDamage: offence.averageHit * offence.hitChance / 100, AverageHit: offence.averageHit,
    TotalDPS: offence.hitDps, CombinedDPS: offence.totalDps, FullDPS: offence.fullDps ?? 0,
    IgniteDPS: offence.igniteDps, BleedDPS: offence.bleedDps, TotalPoisonDPS: offence.poisonDps,
    ImpaleDPS: offence.impaleDps ?? 0, CritChance: offence.critChance,
    CritMultiplier: offence.critMultiplier, HitChance: offence.hitChance,
    ManaCost: offence.manaCost, LifeCost: offence.lifeCost ?? 0,
    Life: defence.life, LifeRegen: defence.lifeRegen, EnergyShield: defence.energyShield,
    Mana: defence.mana, ManaUnreserved: defence.manaUnreserved,
    Spirit: defence.spirit, SpiritReserved: defence.spiritReserved, SpiritUnreserved: defence.spiritUnreserved,
    Armour: defence.armour, Evasion: defence.evasion, Str: defence.str, Dex: defence.dex, Int: defence.int,
    EffectiveMovementSpeedMod: defence.movementSpeedPct / 100,
    DeflectionRating: defence.deflectionRating ?? 0, DeflectChance: defence.deflectChance ?? 0,
    ChaosResist: defence.chaosResist, FireResist: defence.fireResist, BlockChance: defence.blockChance,
  };
}

interface Result {
  id: string;
  game: GameId;
  mode: Mode;
  name: string;
  pattern: string;
  status: Status;
  reason?: string;
  oracle?: OracleRecord;
  web?: Metrics;
  webSkill?: string;
  baseline?: { oracle: OracleRecord; web: Metrics };
  gaps?: Gap[];
  differences?: Difference[];
  /** A reservation pass does not establish the activation rate of its payload. */
  activation?: ReturnType<typeof classify>;
  carrier?: Result;
}

export interface MatrixReport {
  version: 2;
  revisions: Partial<Record<GameId, string>>;
  treeVersions: typeof VERSIONS;
  capabilities: string[];
  probes: BaselineProbe[];
}

const luaReasons = {
  LUA_TRIGGER_CHANCE: /triggerChance/,
  LUA_PARENT_SKILL: /parentSkill/,
  LUA_MAIN_SKILL: /mainSkill/,
  LUA_MIRAGE_SOURCE: /CalcMirages\.lua/,
  LUA_TRIGGER_SOURCE: /CalcTriggers\.lua/,
  LUA_ABYSS_HEADER: /Invalid Abyss timeless jewel header/,
  LUA_PASSIVE_SPEC: /PassiveSpec\.lua/,
  LUA_EXECUTION: /[\s\S]*/,
} as const;

function luaReason(error = '') {
  if (Object.hasOwn(luaReasons, error)) return error as keyof typeof luaReasons;
  return (Object.keys(luaReasons) as Array<keyof typeof luaReasons>).find(code => luaReasons[code].test(error))!;
}

type BaselineProbe = Pick<Result, 'id' | 'game' | 'mode'> & {
  reasonCode?: keyof typeof luaReasons | 'WEB_CALC' | 'WEB_SKILL_IDENTITY';
  status: 'PASS' | 'GAP' | 'MINOR_GAP' | 'ZERO_MISMATCH' | 'SKIP' | 'ERROR';
  maxRelErrPct: number;
  metrics: Partial<Record<Metric, Pick<Difference, 'relative' | 'gap' | 'comparison'> & { absolute: number }>>;
};

export function baselineProbe(row: Result): BaselineProbe {
  return {
    id: row.id, game: row.game, mode: row.mode,
    ...(row.status === 'ERROR' ? { reasonCode: !row.oracle?.ok ? luaReason(row.oracle?.error) :
      row.reason?.startsWith('WebPoB') ? 'WEB_SKILL_IDENTITY' as const : 'WEB_CALC' as const } : {}),
    status: row.status === 'ORACLE_SKIPPED' ? 'SKIP' : row.status === 'ZERO_VS_NONZERO' ? 'ZERO_MISMATCH' :
      row.status === 'PASS' || row.status === 'ERROR' || row.status === 'MINOR_GAP' ? row.status : 'GAP',
    maxRelErrPct: 100 * Math.max(0, ...(row.differences ?? []).map(diff => Math.abs(diff.relative ?? 0))),
    metrics: Object.fromEntries((row.differences ?? []).map(diff => [diff.metric, {
      absolute: Math.abs(diff.signedAbsolute),
      relative: diff.relative === null ? null : Math.abs(diff.relative),
      gap: diff.gap,
      comparison: diff.comparison,
    }])),
  };
}

function unavailable(probe: BaselineProbe): boolean {
  return probe.status === 'SKIP' || probe.status === 'ERROR';
}

type ComparisonOptions = Pick<Options, 'allowRevisionDrift'>;

export function compareShardAgainstBaseline(shard: MatrixReport, baseline: MatrixReport, opts?: ComparisonOptions): string[] {
  if (!shard.probes.length) return ['Empty matrix shard'];
  const ids = new Set(shard.probes.map(probe => probe.id));
  const probes = baseline.probes.filter(probe => ids.has(probe.id));
  for (const probe of probes) ids.delete(probe.id);
  return [
    ...Array.from(ids, id => `${id}: missing from full baseline`),
    ...compareBaseline(shard, { ...baseline, probes }, opts),
  ];
}

export function compareBaseline(current: MatrixReport, baseline: MatrixReport, opts?: ComparisonOptions): string[] {
  const failures: string[] = [];
  for (const game of new Set(current.probes.map(probe => probe.game))) {
    const required = new Set(baseline.capabilities.filter(name => !/^poe[12]-/.test(name) || name.startsWith(game + '-')));
    if (game === 'poe2') required.add(`poe2-passive-mods-${VERSIONS.poe2}.json`);
    for (const file of required) {
      if (!current.capabilities.includes(file)) failures.push(`${game}: missing data capability ${file}`);
    }
    if (baseline.revisions && opts?.allowRevisionDrift !== true &&
        (!baseline.revisions[game] || current.revisions?.[game] !== baseline.revisions[game])) {
      failures.push(`${game}: revision mismatch (expected ${baseline.revisions[game]}, got ${current.revisions?.[game]})`);
    }
    if (baseline.treeVersions && current.treeVersions?.[game] !== baseline.treeVersions[game]) {
      failures.push(`${game}: tree version mismatch`);
    }
  }
  const previous = baseline.probes;
  const pinned = new Map(previous.map(probe => [probe.id, probe]));
  const seen = new Set<string>();
  if (pinned.size !== previous.length) failures.push('Duplicate probe IDs in baseline');
  for (const probe of current.probes) {
    if (seen.has(probe.id)) failures.push(`${probe.id}: duplicate result`);
    seen.add(probe.id);
    const before = pinned.get(probe.id);
    if (before && (before.game !== probe.game || before.mode !== probe.mode)) {
      failures.push(`${probe.id}: game or mode changed`);
    }
    if (unavailable(probe)) {
      if (before?.status !== probe.status) failures.push(`${probe.id}: new ${probe.status}`);
      else if (before.reasonCode && before.reasonCode !== probe.reasonCode) failures.push(`${probe.id}: error reason changed`);
      continue;
    }
    if ((!before || unavailable(before)) && probe.status !== 'PASS') {
      failures.push(`${probe.id}: new ${probe.status}`);
      continue;
    }
    if (!before || unavailable(before)) continue;
    if ((before.status === 'PASS' && probe.status !== 'PASS') ||
        (before.status !== 'ZERO_MISMATCH' && probe.status === 'ZERO_MISMATCH')) {
      failures.push(`${probe.id}: ${before.status} -> ${probe.status}`);
    }
    if (!Number.isFinite(probe.maxRelErrPct) || !Number.isFinite(before.maxRelErrPct)) {
      failures.push(`${probe.id}: invalid maxRelErrPct`);
    } else if ((before.status === 'GAP' || before.status === 'MINOR_GAP') &&
        probe.maxRelErrPct > before.maxRelErrPct + 0.25) {
      failures.push(`${probe.id}: maxRelErrPct widened from ${before.maxRelErrPct} to ${probe.maxRelErrPct}`);
    }
    for (const [metric, old] of Object.entries(before.metrics)) {
      const next = probe.metrics[metric as Metric];
      if (!next || next.comparison !== old.comparison) {
        failures.push(`${probe.id} ${metric}: comparison changed or disappeared`);
        continue;
      }
      if (!Number.isFinite(old.absolute) || (old.relative !== null && !Number.isFinite(old.relative)) ||
          !Number.isFinite(next.absolute) || (next.relative !== null && !Number.isFinite(next.relative))) {
        failures.push(`${probe.id} ${metric}: non-finite metric value`);
        continue;
      }
      if (!old.gap && next.gap || old.gap !== 'ZERO_VS_NONZERO' && next.gap === 'ZERO_VS_NONZERO') {
        failures.push(`${probe.id} ${metric}: new ${next.gap}`);
        continue;
      }
      if (old.gap && !next.gap) continue;
      if ((old.relative === null) !== (next.relative === null)) {
        failures.push(`${probe.id} ${metric}: relative comparison changed`);
        continue;
      }
      const relativeWorsened = old.relative !== null && next.relative !== null &&
        next.relative > old.relative * 1.01 + 1e-10;
      const pointsWorsened = next.absolute > old.absolute + (next.comparison === 'support-factor' ? 0.005 : 0.5) + 1e-10;
      if (relativeWorsened || pointsWorsened) failures.push(`${probe.id} ${metric}: deviation increased`);
    }
    for (const [metric, next] of Object.entries(probe.metrics)) {
      if (metric in before.metrics) continue;
      if (!Number.isFinite(next.absolute) || (next.relative !== null && !Number.isFinite(next.relative))) {
        failures.push(`${probe.id} ${metric}: non-finite metric value`);
      } else if (next.gap) {
        failures.push(`${probe.id} ${metric}: new ${next.gap}`);
      }
    }
  }
  for (const probe of previous) {
    if (!seen.has(probe.id)) failures.push(`${probe.id}: baseline probe disappeared`);
  }
  return failures;
}

export function validateCarrier(id: string, xml: string) {
  const requirements: Record<string, string[]> = {
    'skill-poe1_bloodshrineuniquetriggeredexplodingtoad': [
      'mainSocketGroup="2"', 'nameSpec="Fireball"', 'source="Item:2:Matrix Attributes,Paua Amulet"',
      '25% chance to Trigger Explosive Toad when you kill an Enemy', 'nameSpec="Explosive Toad" level="1"',
    ],
    'support-poe1-catalog-poe1_supportbrandsupport': ['nameSpec="Fireball"', 'nameSpec="Arcanist Brand"'],
    'support-poe1-catalog-poe1_supporttriggerbowskillonbowattack': [
      'Ornate Quiver', 'slot="Weapon 2"', 'nameSpec="Lightning Arrow"', 'nameSpec="Ice Shot"',
    ],
    'unique-poe2-From%20Nothing-Diamond': ['Diamond\nRadius: Small', '19003,12166'],
  };
  for (const required of requirements[id] ?? []) {
    if (!xml.includes(required)) throw new Error(`Malformed probe ${id}: missing ${required}`);
  }
}

export function evaluate(probe: Probe, records: Map<string, OracleRecord>): Result {
  const { id, game, mode, name, pattern, xml } = probe;
  const row = { id, game, mode, name, pattern };
  if (!xml) return { ...row, status: 'ORACLE_SKIPPED', reason: probe.skip };
  const oracle = records.get(id);
  if (!oracle?.ok) {
    const reason = luaReason(oracle?.error);
    return { ...row, status: 'ERROR', reason, oracle: { id, ok: false, error: reason } };
  }
  const oracleRow = { ...row, oracle };
  if (oracle.disabled) return { ...oracleRow, status: 'ORACLE_SKIPPED', reason: oracle.disabled };
  if (probe.expectedSkills && !probe.expectedSkills.includes(oracle.skillId ?? '')) {
    return { ...oracleRow, status: 'ORACLE_SKIPPED', reason: `Unexpected upstream active effect ${oracle.skillId ?? '(none)'}` };
  }
  const supports = probe.carrierIds
    ? oracle.links?.filter(link => probe.carrierIds!.includes(link.skill)).map(link => link.support) : oracle.supports;
  if (probe.supportIds && !supports?.some(support => probe.supportIds!.includes(support))) {
    return { ...oracleRow, status: 'ORACLE_SKIPPED', reason: 'Upstream did not apply the linked support' };
  }
  try {
    const output = calculateBuild(xmlToBuild(xml));
    const web = webMetrics(output);
    const webSkill = output.offence.mainSkillName.en;
    const pairedRow = { ...oracleRow, web, webSkill };
    const upstream = oracleMetrics(oracle);
    const oracleDamage = DAMAGE.some(metric => (upstream[metric] ?? 0) > 0);
    const webDamage = DAMAGE.some(metric => (web[metric] ?? 0) > 0);
    const differentSkill = probe.expectedWebSkill && normalize(probe.expectedWebSkill) !== normalize(webSkill);
    const spiritMetrics = ['Spirit', 'SpiritReserved', 'SpiritUnreserved'] as const;
    const spiritOnly = probe.reservation && (mode === 'supports' || webSkill === 'No Active Skill' || !oracleDamage && (!webDamage || differentSkill));
    if (spiritOnly) {
      if (spiritMetrics.some(key => upstream[key] === undefined || web[key] === undefined)) {
        return { ...pairedRow, status: 'ERROR', reason: 'Incomplete Spirit reservation metrics' };
      }
      const direct = classify(upstream, web, spiritMetrics);
      if (mode === 'skills' && !differentSkill && webSkill !== 'No Active Skill') {
        const activation = classify(upstream, web, ['Speed', 'SkillTriggerRate']);
        return { ...pairedRow, ...direct, activation };
      }
      if (!probe.baseline || direct.status !== 'PASS') return { ...pairedRow, ...direct };
    }
    // Retain all offence metrics when a cast can be verified by its nonzero cadence.
    // Missing or mismatched effects and an idle pair of zeros are never positive evidence.
    if (probe.triggerSource && (differentSkill || !(oracle.triggerChance! > 0) || !(upstream.SkillTriggerRate! > 0))) {
      return { ...pairedRow, status: 'ERROR', reason: 'Missing item source or active trigger' };
    }
    if (probe.minionAction && (!oracle.minion || oracle.action !== probe.minionAction || differentSkill ||
        !getMainSkillMinionBreakdownMeta(output.offence))) {
      return { ...pairedRow, status: 'ERROR', reason: 'Missing minion action' };
    }
    const measuredCast = !differentSkill && (
      (probe.buffCast && (upstream.Speed ?? 0) > 0) ||
      Boolean(probe.nonHitOffence)
    );
    if (mode === 'skills' && !oracleDamage && (!webDamage || differentSkill) && !probe.placement && !measuredCast && !probe.triggerSource && !probe.minionAction) {
      return { ...pairedRow, status: 'ORACLE_SKIPPED', reason: 'Upstream selected a non-damaging skill' };
    }
    if (differentSkill && !spiritOnly) {
      return { ...pairedRow, status: 'ERROR', reason: `WebPoB selected ${webSkill || '(none)'} instead of ${probe.expectedWebSkill}` };
    }
    if (probe.baseline) {
      const rawBase = records.get(probe.baseline.id);
      if (!rawBase?.ok || rawBase.disabled) {
        return { ...pairedRow, status: 'ERROR', reason: rawBase?.ok ? 'Disabled upstream baseline' : luaReason(rawBase?.error) };
      }
      if (probe.expectedSkills && !probe.expectedSkills.includes(rawBase.skillId ?? '')) {
        return { ...pairedRow, status: 'ORACLE_SKIPPED', reason: `Unexpected upstream baseline effect ${rawBase.skillId ?? '(none)'}` };
      }
      if (probe.minionAction && (rawBase.action !== probe.minionAction || !rawBase.minion || !(rawBase.TotalDPS! > 0))) {
        return { ...pairedRow, status: 'ERROR', reason: 'Missing unlinked minion damage control' };
      }
      const baselineOutput = calculateBuild(xmlToBuild(probe.baseline.xml));
      if (probe.minionAction && (!getMainSkillMinionBreakdownMeta(baselineOutput.offence) || baselineOutput.offence.hitDps <= 0)) {
        return { ...pairedRow, status: 'ERROR', reason: 'Missing Web minion damage control' };
      }
      const baseWebSkill = baselineOutput.offence.mainSkillName.en;
      if (spiritOnly ? baseWebSkill !== webSkill :
          probe.expectedWebSkill && normalize(probe.expectedWebSkill) !== normalize(baseWebSkill)) {
        return {
          ...pairedRow,
          status: 'ERROR',
          reason: `WebPoB baseline selected ${baseWebSkill || '(none)'} instead of ${probe.expectedWebSkill}`,
        };
      }
      const base = { oracle: oracleMetrics(rawBase), web: webMetrics(baselineOutput) };
      if (spiritOnly) {
        if (spiritMetrics.some(key => base.oracle[key] === undefined || base.web[key] === undefined) ||
            !base.oracle.SpiritReserved || !base.web.SpiritReserved) {
          return { ...pairedRow, status: 'ERROR', reason: 'Missing baseline Spirit reservation' };
        }
        const direct = classify(base.oracle, base.web, spiritMetrics);
        if (direct.status !== 'PASS') return { ...pairedRow, baseline: { oracle: rawBase, web: base.web }, ...direct };
      }
      const metrics = spiritOnly ? spiritMetrics : probe.observeMana ? [...MARGINAL, 'ManaUnreserved' as const] : MARGINAL;
      return { ...pairedRow, baseline: { oracle: rawBase, web: base.web }, ...classify(upstream, web, metrics, base) };
    }
    const metrics = mode === 'mechanics' || mode === 'uniques' ? Object.keys(METRICS) as Metric[] :
      probe.reservation ? [...OFFENCE, ...spiritMetrics] : OFFENCE;
    return { ...pairedRow, ...classify(upstream, web, metrics) };
  } catch (error) {
    return { ...oracleRow, status: 'ERROR', reason: error instanceof Error ? error.message : String(error) };
  }
}

function readData<T>(filename: string): T {
  return JSON.parse(readFileSync(path.join(DATA, filename), 'utf8')) as T;
}

function registerData(game: GameId) {
  const payload = readData<CompactGemsPayload>(`${game}-gems.json`);
  const tree = hydrateCompactTree(readData<CompactTreePayload>(`${game}-tree-${VERSIONS[game]}.json`));
  const bases = readData<CompactBaseItemsPayload>(`${game}-bases.json`);
  const uniques = readData<CompactUniquesPayload>(`${game}-uniques.json`);
  registerGemsData(game, payload);
  registerTreeData(tree);
  registerBaseItems(bases);
  registerUniques(uniques);
  const capabilities = registerOracleWorkerData(game);
  capabilities.push(`${game}-gems.json`, `${game}-tree-${VERSIONS[game]}.json`, `${game}-bases.json`, `${game}-uniques.json`);
  if (game === 'poe1') {
    registerClusterNotables(readData('poe1-clusters.json'));
    capabilities.push('poe1-clusters.json');
  } else {
    capabilities.push('poe2-runes.json', 'poe2-spectres.json');
    registerPoe2RunesData(readData('poe2-runes.json'));
    registerPoe2SpectresData(readData('poe2-spectres.json'));
  }
  return { entries: payload.gems, tree, bases, uniques: uniques.uniques, capabilities };
}

function probeFilter(filter: string | undefined): ProbeFilter {
  if (!filter) return () => true;
  const explicit = /^\/(.*)\/$/.exec(filter);
  const substring = filter.toLowerCase();
  let regex: RegExp | undefined;
  try {
    regex = new RegExp(explicit?.[1] ?? filter, 'i');
  } catch {
    if (explicit) throw new Error(`Invalid --filter regular expression: ${filter}`);
  }
  return probe => [probe.id, probe.name, probe.pattern].some(value =>
    (!explicit && value.toLowerCase().includes(substring)) || regex?.test(value));
}

export function planProbes(
  game: GameId, upstream: Catalog, modes: readonly Mode[], options: Pick<Options, 'filter' | 'limit'> = {},
): Probe[] {
  return planRegisteredProbes(game, upstream, modes, options, registerData(game));
}

function planRegisteredProbes(
  game: GameId, upstream: Catalog, modes: readonly Mode[], options: Pick<Options, 'filter' | 'limit'>,
  data: ReturnType<typeof registerData>,
): Probe[] {
  const catalog = { effects: upstream.effects, weapons: catalogWeapons(data.bases, upstream.weapons) };
  const effects = indexEffects(catalog.effects);
  const gems = new Map(data.entries.flatMap(entry => {
    const match = resolveGem(game, entry, effects);
    return match ? [[entry.id, match] as const] : [];
  }));
  const include = probeFilter(options.filter);
  const planned: Record<Mode, () => Probe[]> = {
    skills: () => skillProbes(game, data.entries, catalog, gems, include),
    supports: () => supportProbes(game, data.entries, catalog, gems, include),
    uniques: () => uniqueProbes(game, data, catalog, gems, include),
    mechanics: () => mechanicProbes(game, catalog, gems).filter(include),
  };
  return modes.flatMap(mode => planned[mode]().slice(0, options.limit));
}

export function upstreamPaths(game: GameId) {
  const cache = resolveLuaCacheDir(path.resolve(process.env.WEBPOB_ORACLE_ROOT || ROOT));
  const repo = path.join(cache, game === 'poe1' ? 'upstream-pob' : 'upstream-pob2');
  const cwd = path.join(repo, 'src');
  const localLua = path.join(cache, 'luajit-src/src/luajit');
  const executable = process.env.LUAJIT_BIN ?? (existsSync(localLua) ? localLua : 'luajit');
  const runtime = path.join(repo, 'runtime/lua');
  const env = {
    ...process.env,
    LUA_PATH: `${runtime}/?.lua;${runtime}/?/init.lua;${cwd}/?.lua;;`,
    LUA_CPATH: `${path.join(cache, 'clibs/?.so')};;`,
  };
  return { cwd, executable, env };
}

async function runLua(upstream: ReturnType<typeof upstreamPaths>, arg: string, scratch: string) {
  await mkdir(scratch, { recursive: true });
  const { stdout } = await run(upstream.executable, [RUNNER, arg, scratch], {
    cwd: upstream.cwd, env: upstream.env, maxBuffer: 32 * 1024 * 1024,
  });
  // Sprite/data warnings can precede the markers.
  const start = '__ORACLE_BATCH_START__\n';
  const begin = stdout.indexOf(start);
  const end = stdout.lastIndexOf('__ORACLE_BATCH_END__');
  if (begin === -1 || end < begin) throw new Error(`Incomplete Lua batch output for ${arg}`);
  return stdout.slice(begin + start.length, end).trim().split('\n').filter(Boolean);
}

export async function readUpstreamCatalog(upstream: ReturnType<typeof upstreamPaths>, scratch: string): Promise<Catalog> {
  const [line] = await runLua(upstream, '--catalog', scratch);
  if (!line) throw new Error(`Empty upstream catalog for ${upstream.cwd}`);
  return JSON.parse(line) as Catalog;
}

export async function runChunk(
  upstream: ReturnType<typeof upstreamPaths>,
  files: Array<{ id: string; xml: string }>,
  dir: string,
) {
  await mkdir(dir, { recursive: true });
  const manifest = path.join(dir, 'manifest.tsv');
  const paths = await Promise.all(files.map(async ({ id, xml }, index) => {
    const file = path.join(dir, `${index}.xml`);
    await writeFile(file, xml);
    return `${id}\t${file}`;
  }));
  await writeFile(manifest, paths.join('\n'));
  try {
    const lines = await runLua(upstream, manifest, path.join(dir, 'pob-user'));
    return lines.map(line => JSON.parse(line) as OracleRecord);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return files.map(({ id }) => ({ id, ok: false, error: message }));
  }
}

function positiveInt(value: string | undefined, flag: string) {
  if (!value || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`${flag} requires a positive integer`);
  }
  return Number(value);
}

export function parseOptions(args: string[]): Options {
  const options: Options = { game: 'both', mode: 'all', concurrency: 4 };
  const flags = args[0] === '--' ? args.slice(1) : args;
  for (let index = 0; index < flags.length;) {
    const flag = flags[index++];
    const value = flags[index];
    switch (flag) {
      case '--allow-revision-drift':
        options.allowRevisionDrift = true;
        continue;
      case '--game':
        if (value !== 'poe1' && value !== 'poe2' && value !== 'both') throw new Error('Expected --game poe1|poe2|both');
        options.game = value;
        break;
      case '--mode':
        if (value !== 'skills' && value !== 'supports' && value !== 'uniques' && value !== 'mechanics' && value !== 'all') {
          throw new Error(`Expected --mode ${MODES.join('|')}|all`);
        }
        options.mode = value;
        break;
      case '--limit': options.limit = positiveInt(value, flag); break;
      case '--concurrency': options.concurrency = positiveInt(value, flag); break;
      case '--filter':
        if (!value || value.startsWith('--')) throw new Error('--filter requires a substring or regex');
        probeFilter(value);
        options.filter = value;
        break;
      case '--out':
      case '--md-out':
      case '--baseline':
      case '--write-baseline':
        if (!value || value.startsWith('--')) throw new Error(`${flag} requires a path`);
        const key = { '--out': 'out', '--md-out': 'mdOut', '--baseline': 'baseline', '--write-baseline': 'writeBaseline' } as const;
        options[key[flag]] = value;
        break;
      default: throw new Error(`Unknown option ${flag}`);
    }
    index++;
  }
  if ((options.baseline || options.writeBaseline) && (options.limit || options.filter)) {
    throw new Error('Baseline runs require complete cohorts');
  }
  if (options.baseline && options.writeBaseline) throw new Error('Choose --baseline or --write-baseline');
  return options;
}

function summarize(results: Result[]) {
  const passed = results.filter(row => row.status === 'PASS').length;
  const skipped = results.filter(row => row.status === 'ORACLE_SKIPPED').length;
  const errors = results.filter(row => row.status === 'ERROR').length;
  const compared = results.length - skipped - errors;
  const gaps = Object.fromEntries([...new Set(results.flatMap(row => row.gaps ?? []))].sort()
    .map(gap => [gap, results.filter(row => row.gaps?.includes(gap)).length]));
  return {
    total: results.length, compared, passed, skipped, errors, gaps, withGaps: compared - passed,
    passRate: compared ? passed / compared : null, skipRate: results.length ? skipped / results.length : null,
  };
}

function rankGaps(results: Result[]) {
  const groups = new Map<string, { game: GameId; pattern: string; family: Gap; gap: Gap; examples: Map<string, {
    id: string; name: string; difference: Difference;
  }> }>();
  const magnitude = (diff: Difference) => Math.abs(diff.relative ?? 1);
  for (const row of results) {
    for (const diff of row.differences ?? []) {
      if (!diff.gap || diff.gap === 'MINOR_GAP') continue;
      const family = METRICS[diff.metric][0];
      const key = `${row.game}/${row.pattern}/${family}/${diff.gap}`;
      const group = groups.get(key) ?? {
        game: row.game, pattern: row.pattern, family, gap: diff.gap, examples: new Map(),
      };
      const previous = group.examples.get(row.id)?.difference;
      if (!previous || magnitude(diff) > magnitude(previous)) {
        group.examples.set(row.id, { id: row.id, name: row.name, difference: diff });
      }
      groups.set(key, group);
    }
  }
  return [...groups.values()].map(group => ({
    ...group,
    count: group.examples.size,
    examples: [...group.examples.values()].sort((a, b) => magnitude(b.difference) - magnitude(a.difference)),
  })).sort((a, b) => b.count - a.count || a.pattern.localeCompare(b.pattern) || a.family.localeCompare(b.family));
}

const pct = (value: number | null) => value === null ? '—' : `${(value * 100).toFixed(1)}%`;

function markdown(report: { runtimeSeconds: number; coverage: Array<ReturnType<typeof summarize> & { game: string; mode: string }>;
  revisions: Record<string, string>; rankedGaps: ReturnType<typeof rankGaps>; results: Result[] }) {
  const cell = (value: string) => value.replaceAll('|', '\\|').replaceAll('\n', ' ');
  const reasons = new Map<string, number>();
  for (const row of report.results) {
    if (row.status !== 'ERROR' && row.status !== 'ORACLE_SKIPPED') continue;
    const reason = row.reason?.split('\n')[0] ?? row.status;
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  return [
    '# Oracle matrix scan', '',
    `Runtime ${report.runtimeSeconds.toFixed(1)} s. ${Object.entries(report.revisions).map(([game, revision]) =>
      `${game} ${revision.slice(0, 12)}`).join(' · ')}.`, '',
    '| Game | Mode | Total | Compared | Pass | Pass rate | Gaps | Skip | Skip rate | Error |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...report.coverage.map(row => `| ${row.game} | ${row.mode} | ${row.total} | ${row.compared} | ${row.passed} | ${pct(row.passRate)} | ${row.withGaps} | ${row.skipped} | ${pct(row.skipRate)} | ${row.errors} |`),
    '', 'Pass rate uses compared probes. Skip rate uses all planned probes.', '',
    '## Most frequent gap patterns', '',
    'Support factors use supported ÷ unsupported when both baselines are positive. Patterns group observed differences by probe family.',
    '', '| Game | Probe family | Metric family | Gap | Probes | Examples (PoB → WebPoB) |',
    '| --- | --- | --- | --- | ---: | --- |',
    ...report.rankedGaps.slice(0, 15).map(group =>
      `| ${group.game} | ${cell(group.pattern)} | ${group.family} | ${group.gap} | ${group.count} | ${group.examples.slice(0, 3).map(({ name, difference }) =>
        `${cell(name)} (${difference.metric} ${difference.oracle.toPrecision(4)} → ${difference.web.toPrecision(4)})`).join(', ')} |`),
    '', '## Context comparisons', '',
    ...report.results.flatMap(row => row.carrier || row.activation && row.activation.status !== 'PASS'
      ? [`- ${row.carrier?.id ?? row.id + ' activation'} — ${row.carrier?.status ?? row.activation?.status}`] : []),
    '', '## Skip and error reasons', '',
    ...[...reasons].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([reason, count]) => `- ${count} × ${reason}`),
    '',
  ].join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`pnpm oracle:matrix [--game poe1|poe2|both] [--mode ${MODES.join('|')}|all] [--filter SUBSTRING|/REGEX/] [--limit N] [--concurrency N] [--out PATH] [--md-out PATH] [--baseline PATH | --write-baseline PATH] [--allow-revision-drift]`);
    return;
  }
  const options = parseOptions(args);
  const { baseline, report } = await runMatrix(options);
  if (options.baseline) {
    const pinned = JSON.parse(readFileSync(options.baseline, 'utf-8')) as MatrixReport;
    if (pinned.version !== 2 || !pinned.revisions || !pinned.treeVersions ||
        !Array.isArray(pinned.capabilities) || !Array.isArray(pinned.probes) || !pinned.probes.length) {
      throw new Error('Invalid matrix baseline');
    }
    const probes = pinned.probes.filter(probe =>
      (options.game === 'both' || options.game === probe.game) && (options.mode === 'all' || options.mode === probe.mode));
    const failures = compareBaseline(baseline, { ...pinned, probes }, options);
    if (failures.length) {
      console.error(`Matrix baseline failed with ${failures.length} regressions:\n${failures.join('\n')}`);
      process.exitCode = 1;
    } else console.log('Matrix baseline passed');
  }
  const { probes, ...metadata } = baseline;
  for (const [filename, output] of [
    [options.writeBaseline, () => `${JSON.stringify(metadata, null, 2).slice(0, -2)},\n  "probes": [\n    ${probes.map(probe => JSON.stringify(probe)).join(',\n    ')}\n  ]\n}\n`],
    [options.out, () => `${JSON.stringify(report, null, 2)}\n`],
    [options.mdOut, () => markdown(report)],
  ] as const) {
    if (!filename) continue;
    await mkdir(path.dirname(path.resolve(filename)), { recursive: true });
    await writeFile(filename, output());
  }
  for (const row of report.results) {
    if (row.carrier) console.log(`${row.carrier.id} carrier comparison ${row.carrier.status}`);
    if (row.activation && row.activation.status !== 'PASS') console.log(`${row.id} activation ${row.activation.status}`);
  }
  for (const row of report.coverage) {
    console.log(`${row.game} ${row.mode}: ${row.total} probes, ${row.passed} pass (${pct(row.passRate)}), ${row.withGaps} gaps, ${row.skipped} skipped, ${row.errors} errors`);
  }
  console.log(`${report.summary.total} probes in ${report.runtimeSeconds.toFixed(1)}s`);
  if (report.summary.compared === 0 && report.summary.errors > 0) process.exitCode = 1;
}

export async function runMatrix(options: Options) {
  registerOracleTimelessData();
  const games: GameId[] = options.game === 'both' ? ['poe1', 'poe2'] : [options.game];
  const modes: readonly Mode[] = options.mode === 'all' ? MODES : [options.mode];
  const scratch = await mkdtemp(path.join(tmpdir(), 'webpob-oracle-matrix-'));
  const start = performance.now();
  try {
    const prepare = async (game: GameId) => {
      const upstream = upstreamPaths(game);
      const { stdout } = await run('git', ['rev-parse', 'HEAD'], { cwd: upstream.cwd });
      const catalog = await readUpstreamCatalog(upstream, path.join(scratch, game, 'catalog'));
      const data = registerData(game);
      return { game, upstream, revision: stdout.trim(), capabilities: data.capabilities,
        probes: planRegisteredProbes(game, catalog, modes, options, data) };
    };
    const plans = [];
    for (let offset = 0; offset < games.length; offset += options.concurrency) {
      const group = await Promise.allSettled(games.slice(offset, offset + options.concurrency).map(prepare));
      for (const plan of group) {
        if (plan.status === 'rejected') throw plan.reason;
        plans.push(plan.value);
      }
    }
    const tasks = plans.map(({ game, probes, upstream }) => {
      const runnable: Array<{ id: string; xml: string }> = [];
      const sharedBaselines = new Map<string, NonNullable<Probe['baseline']>>();
      for (const probe of probes) {
        if (!probe.xml) continue;
        validateCarrier(probe.id, probe.xml);
        runnable.push({ id: probe.id, xml: probe.xml });
        if (probe.carrier) runnable.push(probe.carrier);
        if (!probe.baseline) continue;
        const cached = sharedBaselines.get(probe.baseline.xml);
        if (cached) {
          probe.baseline = cached;
        } else {
          sharedBaselines.set(probe.baseline.xml, probe.baseline);
          runnable.push(probe.baseline);
        }
      }
      // For a small shard LuaJIT startup dominates. Batch its probes in one process per game.
      const chunks = Math.min(options.concurrency, Math.ceil(runnable.length / 10));
      return Array.from({ length: chunks }, (_, index) => () => runChunk(upstream,
        runnable.filter((_, probeIndex) => probeIndex % chunks === index), path.join(scratch, game, `batch-${index}`)));
    });
    const records = new Map<string, OracleRecord>();
    // Queue jobs round-robin across games so both datasets make progress together.
    const ordered = Array.from({ length: Math.max(...tasks.map(group => group.length)) }, (_, index) =>
      tasks.flatMap(group => group[index] ?? [])).flat();
    let cursor = 0;
    const workers = await Promise.allSettled(Array.from({ length: Math.min(options.concurrency, ordered.length) }, async () => {
      for (let task = ordered[cursor++]; task; task = ordered[cursor++]) {
        for (const record of await task()) records.set(record.id, record);
      }
    }));
    for (const worker of workers) if (worker.status === 'rejected') throw worker.reason;
    const results = plans.flatMap(({ probes }) => probes.map(probe => {
      const row = evaluate(probe, records);
      if (probe.carrier) row.carrier = evaluate({ ...probe, ...probe.carrier, carrier: undefined }, records);
      if (probe.id === 'unique-poe2-From%20Nothing-Diamond' &&
          (row.oracle?.remote !== 2 || row.carrier?.oracle?.remote !== 0)) {
        throw new Error('From Nothing must enable both remote nodes only while socketed');
      }
      return row;
    }));
    const probes = results.map(baselineProbe);
    const coverage = plans.flatMap(({ game }) => modes.map(mode => ({
      game, mode, ...summarize(results.filter(row => row.game === game && row.mode === mode)),
    })));
    const metadata = {
      version: 2 as const,
      revisions: Object.fromEntries(plans.map(({ game, revision }) => [game, revision])),
      treeVersions: VERSIONS,
      capabilities: [...new Set(plans.flatMap(plan => plan.capabilities))].sort(),
    };
    const report = {
      ...metadata, runtimeSeconds: (performance.now() - start) / 1000,
      summary: summarize(results), coverage, rankedGaps: rankGaps(results), results,
    };
    const baseline: MatrixReport = { ...metadata, probes };
    return { baseline, report };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
