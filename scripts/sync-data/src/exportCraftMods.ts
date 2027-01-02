/** Offline, deterministic export of upstream PoB equipment bases and crafting tables. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import type { GameId, WeaponBaseStats } from '@webpob/core';
import { toSimplifiedZh } from '../../../packages/i18n/src/traditional.js';
import type { CompactBaseItemsPayload } from '../../../packages/data/src/baseItems.js';
import type { CompactItemModsPayload } from '../../../packages/data/src/itemMods.js';
import type { CompactUniqueEntry, CompactUniquesPayload, CompactUniqueVariant } from '../../../packages/data/src/uniques.js';
import type { CraftModFamily, CraftModKind, CraftModPoolId, CraftModTier } from '../../../packages/data/src/craftMods.js';
import { parseLuaTable } from './luaParser.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CACHE_DIR = process.env.WEBPOB_CACHE_DIR ?? (process.env.WEBPOB_ORACLE_ROOT
  ? path.join(process.env.WEBPOB_ORACLE_ROOT, '.cache') : path.join(ROOT_DIR, '.cache'));
const OUTPUT_DIR = path.join(ROOT_DIR, 'apps/web/public/data');
type Lua = Record<string, any>;
const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort();
const list = (value: unknown): string[] => Array.isArray(value) ? value : [];
const influence = /_(shaper|elder|crusader|adjudicator|basilisk|eyrie)$/;
const INFLUENCE_FACTIONS: Record<string, string> = {
  shaper: 'shaper',
  elder: 'elder',
  crusader: 'crusader',
  adjudicator: 'warlord',
  basilisk: 'hunter',
  eyrie: 'redeemer',
};
const wearableTypes = new Set(['Helmet', 'Body Armour', 'Gloves', 'Boots', 'Ring', 'Amulet', 'Belt',
  'Shield', 'Buckler', 'Targe', 'Crest Shield', 'Tower Shield', 'Focus', 'Quiver', 'Wand', 'Staff', 'Quarterstaff', 'Warstaff', 'Bow', 'Crossbow',
  'Spear', 'Sceptre', 'Talisman', 'Flail', 'Trap', 'TrapTool', 'One Handed Mace', 'Two Handed Mace', 'One Handed Axe',
  'Two Handed Axe', 'One Handed Sword', 'Two Handed Sword', 'Thrusting One Handed Sword',
  'One Hand Axe', 'One Hand Sword', 'One Hand Mace', 'Two Hand Axe', 'Two Hand Sword', 'Two Hand Mace',
  'Dagger', 'Rune Dagger', 'Claw']);

const POE2_JEWEL_TAGS = new Set([
  'strjewel', 'intjewel', 'dexjewel', 'jewel',
  'str_radius_jewel', 'int_radius_jewel', 'dex_radius_jewel', 'radius_jewel',
]);
const POE2_FLASK_TAGS = new Set(['flask', 'life_flask', 'mana_flask']);
const POE1_NORMAL_JEWEL_TAGS = new Set(['strjewel', 'dexjewel', 'intjewel', 'not_str', 'not_dex', 'not_int', 'jewel']);
const POE1_ABYSS_JEWEL_TAGS = new Set([
  'abyss_jewel', 'abyss_jewel_melee', 'abyss_jewel_ranged',
  'abyss_jewel_caster', 'abyss_jewel_summoner', 'abyss_jewel_special',
]);
const POE1_CLUSTER_SIZE_TAGS = ['expansion_jewel_large', 'expansion_jewel_medium', 'expansion_jewel_small'] as const;
const POE1_FLASK_TAGS = new Set([
  'flask', 'life_flask', 'mana_flask', 'hybrid_flask', 'utility_flask', 'critical_utility_flask', 'expedition_flask',
]);
const POE1_ELDRITCH_SLOTS = new Set(['helmet', 'body_armour', 'gloves', 'boots']);
const POE1_CATARINA_ALL_SLOTS = ['weapon', 'helmet', 'body_armour', 'shield', 'quiver', 'flask'] as const;
const POE1_ONE_HAND_WEAPONS = ['one_hand_weapon', 'wand', 'sceptre', 'dagger', 'rune_dagger', 'claw', 'one_hand_sword', 'one_hand_axe', 'one_hand_mace'];
const POE1_TWO_HAND_WEAPONS = ['two_hand_weapon', 'bow', 'staff', 'warstaff', 'two_hand_sword', 'two_hand_axe', 'two_hand_mace'];
const POE1_ALL_WEAPONS = ['weapon', ...POE1_ONE_HAND_WEAPONS, ...POE1_TWO_HAND_WEAPONS];
const POE1_ALL_ARMOUR = ['helmet', 'body_armour', 'gloves', 'boots', 'shield'];
const POE1_ALL_JEWELLERY = ['ring', 'amulet', 'belt'];
const POE1_ALL_WEARABLE = [...POE1_ALL_ARMOUR, ...POE1_ALL_JEWELLERY, 'quiver', ...POE1_ALL_WEAPONS];

// Exact weapon-class aliases avoid offering a two-handed Essence tier on a one-handed base.
function typeTag(type: string): string {
  if (/^(Thrusting )?One Hand(ed)? Sword$/.test(type)) return 'one_hand_sword';
  const handed = type.match(/^(One|Two) Hand(?:ed)? (Sword|Axe|Mace)$/);
  if (handed) return `${handed[1]!.toLowerCase()}_hand_${handed[2]!.toLowerCase()}`;
  if (type === 'Quarterstaff' || type === 'Warstaff') return 'warstaff';
  if (type === 'Rune Dagger') return 'rune_dagger';
  if (['TowerShield', 'Targe', 'CrestShield'].includes(type.replaceAll(' ', ''))) return 'shield';
  if (type === 'Trap' || type === 'TrapTool') return 'trap';
  return type.toLowerCase().replace(/ /g, '_');
}

function poe1CategoryToTags(category: string): string[] {
  const trimmed = category.trim();
  if (trimmed === 'Dagger: Rune Dagger') return ['rune_dagger'];
  if (trimmed === 'Staff: Warstaff') return ['warstaff'];
  if (trimmed === 'Dagger') return ['dagger'];
  if (trimmed === 'Thrusting One Handed Sword') return ['one_hand_sword'];
  return [typeTag(trimmed)];
}

async function readTable(dir: string, file: string): Promise<Lua> {
  return parseLuaTable(await fs.readFile(path.join(dir, file), 'utf8')) as Lua;
}

export async function readBases(dir: string, game: GameId): Promise<Map<string, Lua>> {
  const result = new Map<string, Lua>();
  for (const file of (await fs.readdir(path.join(dir, 'Bases'))).filter(f => f.endsWith('.lua')).sort()) {
    const source = await fs.readFile(path.join(dir, 'Bases', file), 'utf8');
    for (const match of source.matchAll(/itemBases\["((?:[^"\\]|\\.)+)"\]\s*=\s*(\{[\s\S]*?\n\})/g)) {
      const base = parseLuaTable(match[2]!) as Lua;
      if (game === 'poe2' && base.type === 'Staff' && (base.tags?.warstaff || base.subType === 'Warstaff')) base.type = 'Quarterstaff';
      if (game === 'poe2' && base.type === 'Quarterstaff') base.subType ??= 'Warstaff';
      if (game === 'poe2' && base.type === 'TrapTool') base.type = 'Trap';
      const name = typeof base.name === 'string' ? base.name : match[1]!.replace(/\\"/g, '"');
      result.set(name, base);
    }
  }
  return result;
}

async function loadOptionalPoe1BaseLocalizations(): Promise<{ zhByEn: Map<string, string>; twByEn: Map<string, string> }> {
  const zhByEn = new Map<string, string>();
  const twByEn = new Map<string, string>();
  const cnCatalogPath = process.env.WEBPOB_POE1_CN_CATALOG;
  if (cnCatalogPath) {
    try {
      const catalog = JSON.parse(await fs.readFile(cnCatalogPath, 'utf8')) as { basesByEn?: Record<string, string> };
      for (const [en, zh] of Object.entries(catalog.basesByEn ?? {})) {
        if (en && zh) zhByEn.set(en, zh);
      }
    } catch {
      // Optional enrichment file; skip when unavailable.
    }
  }
  const twPath = process.env.WEBPOB_POE1_TW_BASES;
  const enPath = process.env.WEBPOB_POE1_EN_BASES;
  if (twPath && enPath) {
    try {
      const twRows = JSON.parse(await fs.readFile(twPath, 'utf8')) as Array<{ Id?: string; Name?: string }>;
      const enRows = JSON.parse(await fs.readFile(enPath, 'utf8')) as Array<{ Id?: string; Name?: string }>;
      const twById = new Map(twRows.filter(r => r.Id && r.Name).map(r => [r.Id!, r.Name!]));
      for (const row of enRows) {
        if (row.Id && row.Name && twById.has(row.Id)) {
          const tw = twById.get(row.Id)!;
          twByEn.set(row.Name, tw);
          if (!zhByEn.has(row.Name)) zhByEn.set(row.Name, toSimplifiedZh(tw));
        }
      }
    } catch {
      // Optional enrichment file; skip when unavailable.
    }
  }
  return { zhByEn, twByEn };
}

function templateOf(mod: Lua): string {
  return Object.keys(mod).filter(k => /^\d+$/.test(k)).sort((a, b) => +a - +b)
    .map(k => String(mod[k]).replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1'))
    .join('\n');
}
function signature(template: string): string {
  return template.replace(/\([-+]?\d*\.?\d+\s*-\s*[-+]?\d*\.?\d+\)/g, '#').replace(/[-+]?\d*\.?\d+/g, '#');
}
function primaryValue(template: string): number { return Number(template.match(/\d+(?:\.\d+)?/)?.[0] ?? 0); }

function evaluateDomainWeights(
  mod: Lua,
  allowedTags: ReadonlySet<string>,
  defaultExpansion: readonly string[],
  stopZeroTags: ReadonlySet<string> = new Set(),
): { wk: string[]; ek: string[] }[] {
  const keys = list(mod.weightKey), values = mod.weightVal ?? [];
  const clauses = new Map<string, { wk: string[]; ek: string[] }>();
  const excluded = new Set<string>();
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    const val = Number(values[i] ?? 0);
    if (val === 0 && stopZeroTags.has(key)) return [];
    if (key === 'default') {
      if (val > 0 && defaultExpansion.length) {
        const ek = sorted(excluded), identity = JSON.stringify(ek);
        const clause = clauses.get(identity) ?? { wk: [], ek };
        clause.wk.push(...defaultExpansion);
        clauses.set(identity, clause);
      }
      break;
    }
    if (val === 0 && allowedTags.has(key)) excluded.add(key);
    if (val > 0 && allowedTags.has(key)) {
      const ek = sorted(excluded), identity = JSON.stringify(ek);
      const clause = clauses.get(identity) ?? { wk: [], ek };
      clause.wk.push(key);
      clauses.set(identity, clause);
    }
  }
  return [...clauses.values()].map(c => ({ wk: sorted(c.wk), ek: c.ek }));
}

function inferPoe1SynthesisSlots(id: string, template: string): string[] {
  if (/Jewel/i.test(id)) return ['strjewel', 'dexjewel', 'intjewel', 'abyss_jewel'];
  if (/^SynthesisImplicit(?:Flask|ReducedFlask|GlobalFlask|Remove\w+OnFlaskUse)/i.test(id)) return ['belt'];
  const slotId = id.replace(
    /EnergyShield|ArcticArmour|GlobalArmour|Unwavering|Triggering|Suffering|Offering|Wandering|Enduring|During/gi,
    '',
  );
  const slots = new Set<string>();
  if (/Trinket/i.test(slotId)) for (const s of POE1_ALL_JEWELLERY) slots.add(s);
  if (/Ring/i.test(slotId)) slots.add('ring');
  if (/Amulet/i.test(slotId)) slots.add('amulet');
  if (/Belt/i.test(slotId)) slots.add('belt');
  if (/Quiver/i.test(slotId)) slots.add('quiver');
  if (/Shield/i.test(slotId)) slots.add('shield');
  if (/Boots/i.test(slotId)) slots.add('boots');
  if (/Gloves/i.test(slotId)) slots.add('gloves');
  if (/Helmet/i.test(slotId)) slots.add('helmet');
  if (/Body/i.test(slotId)) slots.add('body_armour');
  if (/Armour/i.test(slotId) && !/Body|Helmet|Gloves|Boots|Shield|TwoHand|OneHand/i.test(slotId)) {
    for (const s of POE1_ALL_ARMOUR) slots.add(s);
  }
  if (/TwoHand/i.test(slotId)) for (const s of POE1_TWO_HAND_WEAPONS) slots.add(s);
  if (/OneHand/i.test(slotId)) for (const s of POE1_ONE_HAND_WEAPONS) slots.add(s);
  if (/Bow/i.test(slotId)) slots.add('bow');
  if (/Wand/i.test(slotId)) slots.add('wand');
  if (/Staff/i.test(slotId)) { slots.add('staff'); slots.add('warstaff'); }
  if (/Sceptre/i.test(slotId)) slots.add('sceptre');
  if (/Dagger/i.test(slotId)) { slots.add('dagger'); slots.add('rune_dagger'); }
  if (/Claw/i.test(slotId)) slots.add('claw');
  if (/Sword/i.test(slotId)) { slots.add('sword'); slots.add('one_hand_sword'); slots.add('two_hand_sword'); }
  if (/Axe/i.test(slotId)) { slots.add('axe'); slots.add('one_hand_axe'); slots.add('two_hand_axe'); }
  if (/Mace/i.test(slotId)) { slots.add('mace'); slots.add('one_hand_mace'); slots.add('two_hand_mace'); }
  if (/Weapon/i.test(slotId) && !/OneHand|TwoHand/i.test(slotId)) {
    for (const s of POE1_ALL_WEAPONS) slots.add(s);
  }
  if (slots.size) return sorted(slots);
  // Generic Synthesis implicits: narrow only when stat text is explicitly local/weapon-only.
  if (/with this Weapon|Attacks with this Weapon|Local/i.test(template)) return sorted(POE1_ALL_WEAPONS);
  if (/Socketed .*Gems|Socketed Skills/i.test(template)) return sorted([...POE1_ALL_ARMOUR, ...POE1_ALL_WEAPONS]);
  return sorted(POE1_ALL_WEARABLE);
}

function inferPoe1DelveFallbackSlots(id: string, template: string): string[] {
  if (/Amulet/i.test(id)) return ['amulet'];
  if (/Ring/i.test(id)) return ['ring'];
  if (/Belt/i.test(id)) return ['belt'];
  if (/Helmet/i.test(id)) return ['helmet'];
  if (/Body/i.test(id)) return ['body_armour'];
  if (/Gloves/i.test(id)) return ['gloves'];
  if (/Boots/i.test(id)) return ['boots'];
  if (/Shield/i.test(id)) return ['shield'];
  if (/Quiver/i.test(id)) return ['quiver'];
  if (/1h/i.test(id)) return sorted(POE1_ONE_HAND_WEAPONS);
  if (/2h/i.test(id)) return sorted(POE1_TWO_HAND_WEAPONS);
  if (/Weapon/i.test(id)) return sorted(POE1_ALL_WEAPONS);
  if (/Socketed .*Gems/i.test(template)) return sorted([...POE1_ALL_ARMOUR, ...POE1_ALL_WEAPONS]);
  if (/Minion|Zombie|Skeleton|Spectre/i.test(id)) return ['helmet', 'body_armour', 'amulet', 'ring', 'wand', 'shield'];
  if (/Leech|Curse|ManaRegeneration/i.test(id)) return ['ring', 'amulet', 'belt', 'gloves'];
  return sorted(['body_armour', 'helmet', 'gloves', 'boots', 'shield', 'ring', 'amulet', 'belt']);
}

function resolvePoe1RecombinatorSlots(id: string, template: string): string[] {
  if (/1H$/i.test(id)) return sorted(POE1_ONE_HAND_WEAPONS);
  if (/2H$/i.test(id)) return sorted(POE1_TWO_HAND_WEAPONS);
  if (/Maximum(Endurance|Frenzy|Power)Charge/.test(id)) return ['ring', 'boots', 'helmet', 'gloves'];
  if (/FlaskEffect/.test(id)) return ['belt'];
  if (/AuraEffect/.test(id)) return ['body_armour', 'amulet'];
  if (/DamageToAttacksPer(Strength|Dexterity|Intelligence)/.test(id)) return ['boots', ...POE1_ALL_WEAPONS];
  if (/Can(Shock|Ignite|Freeze)$/.test(id)) return ['gloves', 'ring', 'amulet'];
  if (/MarkEffect/.test(id)) return ['ring', 'amulet', 'helmet'];
  if (/SupportedByLevelFour|TriggerSkillsDoubleDamage/.test(id)) return sorted([...POE1_ALL_ARMOUR, ...POE1_ALL_WEAPONS]);
  if (/Keystone/.test(id) || !template) return sorted([...POE1_ALL_ARMOUR, 'amulet', 'ring', 'belt', ...POE1_ALL_WEAPONS]);
  return sorted(POE1_ALL_WEARABLE);
}

function resolvePoe1VeiledFallback(id: string, mod: Lua, allowedTags: ReadonlySet<string>): { wk: string[]; extraTags: string[] } {
  const keys = list(mod.weightKey), vals = mod.weightVal ?? [];
  const extraTags: string[] = ['veiled'];
  const syndicateKey = keys.find(k => /_veiled_(?:prefix|suffix)$/.test(k));
  if (syndicateKey) {
    const member = syndicateKey.replace(/_veiled_(?:prefix|suffix)$/, '');
    extraTags.push(`syndicate_${member}`);
    if (syndicateKey === 'catarina_veiled_prefix') {
      const excluded = new Set(keys.filter((k, i) => vals[i] === 0));
      const remaining = POE1_CATARINA_ALL_SLOTS.filter(s => !excluded.has(s));
      return { wk: remaining.length ? [...remaining] : ['weapon', 'body_armour', 'helmet', 'shield'], extraTags };
    }
    if (syndicateKey === 'it_veiled_prefix') {
      const is2h = keys.includes('one_hand_weapon') || /2h/i.test(id);
      return { wk: is2h ? sorted(POE1_TWO_HAND_WEAPONS) : sorted([...POE1_ONE_HAND_WEAPONS, 'shield']), extraTags };
    }
    if (syndicateKey === 'tora_veiled_prefix') {
      return { wk: /2h/i.test(id) ? sorted(POE1_TWO_HAND_WEAPONS) : sorted(POE1_ONE_HAND_WEAPONS), extraTags };
    }
    const syndicateSlots: Record<string, string[]> = {
      elreon: ['ring', 'amulet'],
      gravicius: ['body_armour'],
      haku: [...POE1_ALL_ARMOUR, ...POE1_ALL_WEAPONS],
      hillock: ['amulet', 'ring', 'belt'],
      aislin: ['amulet', 'ring', ...POE1_ALL_WEAPONS],
      brinerot: ['belt'],
      cameria: ['ring', 'amulet', ...POE1_ALL_WEAPONS],
      janus: ['helmet', 'ring', 'amulet'],
      jorgin: ['amulet', 'ring', ...POE1_ALL_WEAPONS],
      keema: ['helmet', 'body_armour'],
      leo: ['ring', 'amulet', 'belt', 'gloves'],
      riker: ['ring', 'amulet', ...POE1_ALL_WEAPONS],
      rin: ['boots', 'helmet', 'body_armour'],
      vagan: [...POE1_ALL_WEAPONS],
      vorici: ['gloves', 'amulet'],
    };
    const mapped = syndicateSlots[member];
    if (mapped) return { wk: sorted(mapped), extraTags };
  }
  // Zero-weight unveiled mods (skip Kalandra Mist inverted mods).
  if (/Inverted$/i.test(id)) return { wk: [], extraTags };
  const explicitZeroSlots = keys.filter(k => k !== 'default' && k !== 'jewel' && k !== 'abyss_jewel' && allowedTags.has(k));
  if (explicitZeroSlots.length) return { wk: sorted(explicitZeroSlots), extraTags };
  if (/2h_?$/i.test(id)) return { wk: sorted(POE1_TWO_HAND_WEAPONS), extraTags };
  if (/1h_?$/i.test(id)) return { wk: sorted(POE1_ONE_HAND_WEAPONS), extraTags };
  if (/RangedWeapon$/i.test(id)) return { wk: ['bow', 'wand'], extraTags };
  if (/Local(?:AttackSpeed|CriticalStrikeChance|AccuracyRating)/i.test(id)) return { wk: sorted(POE1_ALL_WEAPONS), extraTags };
  return { wk: [], extraTags };
}

async function exportGame(game: GameId): Promise<void> {
  const dir = path.join(CACHE_DIR, game === 'poe1' ? 'upstream-pob' : 'upstream-pob2', 'src/Data');
  const bases = await readBases(dir, game);
  const explicit = await readTable(dir, game === 'poe1' ? 'ModExplicit.lua' : 'ModItem.lua');
  const veiled = await readTable(dir, 'ModVeiled.lua');
  // Implicits share the character affix ID protocol but are never selectable
  // prefix/suffix families, so keep them in a separate lookup.
  const exclusive = game === 'poe2' ? await readTable(dir, 'ModItemExclusive.lua') : {};
  const implicitMods = Object.fromEntries(Object.entries(exclusive)
    .filter(([id, mod]) => id.includes('Implicit') && templateOf(mod))
    .map(([id, mod]) => [id, { template: templateOf(mod), tags: list(mod.modTags) }]));
  const bloodmarked = game === 'poe2' ? await readTable(dir, 'ModBloodmarked.lua') : {};
  const assassinCoin = game === 'poe2' ? await readTable(dir, 'ModAssassinCoin.lua') : {};
  const poe2Jewel = game === 'poe2' ? await readTable(dir, 'ModJewel.lua') : {};
  const poe2Flask = game === 'poe2' ? await readTable(dir, 'ModFlask.lua') : {};
  const poe2Charm = game === 'poe2' ? await readTable(dir, 'ModCharm.lua') : {};
  const corrupted = await readTable(dir, 'ModCorrupted.lua');
  const essence = await readTable(dir, 'Essence.lua');
  const master = game === 'poe1' ? await readTable(dir, 'ModMaster.lua') : {};
  const delve = game === 'poe1' ? await readTable(dir, 'ModDelve.lua') : {};
  const delveDropOnly = game === 'poe1' ? await readTable(dir, 'DelveDropOnly.lua') : {};
  const incursionDropOnly = game === 'poe1' ? await readTable(dir, 'IncursionDropOnly.lua') : {};
  const beastCraft = game === 'poe1' ? await readTable(dir, 'BeastCraft.lua') : {};
  const eldritch = game === 'poe1' ? await readTable(dir, 'ModEldritch.lua') : {};
  const synthesis = game === 'poe1' ? await readTable(dir, 'ModSynthesis.lua') : {};
  const poe1Jewel = game === 'poe1' ? await readTable(dir, 'ModJewel.lua') : {};
  const poe1JewelAbyss = game === 'poe1' ? await readTable(dir, 'ModJewelAbyss.lua') : {};
  const poe1JewelCluster = game === 'poe1' ? await readTable(dir, 'ModJewelCluster.lua') : {};
  const poe1Flask = game === 'poe1' ? await readTable(dir, 'ModFlask.lua') : {};
  const poe1Tincture = game === 'poe1' ? await readTable(dir, 'ModTincture.lua') : {};
  const poe1ClusterMeta = game === 'poe1' ? await readTable(dir, 'ClusterJewels.lua') : {};
  const poe1Exclusive = game === 'poe1' ? await readTable(dir, 'ModItemExclusive.lua') : {};

  const allMods = [
    ...Object.values(explicit), ...Object.values(veiled), ...Object.values(corrupted),
    ...Object.values(master), ...Object.values(bloodmarked),
    ...Object.values(delve), ...Object.values(eldritch),
    ...Object.values(poe1Jewel), ...Object.values(poe1JewelAbyss), ...Object.values(poe1JewelCluster),
    ...Object.values(poe1Flask), ...Object.values(poe1Tincture),
  ] as Lua[];
  const referenced = new Set(allMods.flatMap(m => list(m.weightKey)));
  const keepTag = (tag: string) => tag !== 'default' && (!/(?:_basetype$|^demigods$|^not_for_sale$|^atlas_base_type$)/.test(tag) || referenced.has(tag));
  const craftable = (base: Lua) => !base.hidden && (
    (game === 'poe1' && (base.type === 'Flask' || base.type === 'Jewel' || base.type === 'Tincture')) ||
    (wearableTypes.has(base.type)
      && !(game === 'poe1' && base.subType === 'Talisman')
      // Ignore PoB's generic gambling/unique placeholders ("Ring", "Garment",
      // "Random One Hand Sword") which have no actual craftable base stats.
      && Boolean(base.weapon || base.implicit || Object.values(base.armour ?? {}).some(Number) || base.req?.level))
  );
  const equipmentTags = new Set<string>();
  const poe1InfluenceSlotTags = new Set<string>();
  for (const base of bases.values()) {
    if (game === 'poe1' && base.influenceTags) {
      for (const rawTag of Object.values(base.influenceTags) as string[]) {
        if (influence.test(rawTag)) poe1InfluenceSlotTags.add(`inf_${rawTag.replace(influence, '')}`);
      }
    }
    if (!wearableTypes.has(base.type)) continue;
    for (const tag of Object.keys(base.tags ?? {}).filter(keepTag)) equipmentTags.add(tag);
    equipmentTags.add(typeTag(base.type));
    if (game === 'poe1' && base.subType === 'Warstaff') equipmentTags.add('warstaff');
  }
  const poe1BaseLocalizations = game === 'poe1' && !process.argv.includes('--mods-only')
    ? await loadOptionalPoe1BaseLocalizations()
    : { zhByEn: new Map<string, string>(), twByEn: new Map<string, string>() };

  const baseFile = path.join(OUTPUT_DIR, `${game}-bases.json`);
  const payload = JSON.parse(await fs.readFile(baseFile, 'utf8')) as CompactBaseItemsPayload;
  for (const [name, base] of bases) {
    // The PoE 2 base contract also carries curated historical records, weapon
    // stats and localization. Preserve those fields while restoring the Warstaff
    // subtype and the ring-mod semantics of Grasping Mail.
    if (game === 'poe2') {
      const existing = payload.bases[name];
      if (existing && base.type === 'Quarterstaff') existing.st = base.subType;
      if (existing && base.implicit?.includes('Can roll Ring Modifiers')) {
        existing.g = sorted([...(existing.g ?? []), 'ring', 'genesis_tree_caster', 'genesis_tree_minion']);
      }
      continue;
    }
    if (!payload.bases[name] && !craftable(base)) continue;
    const existing = payload.bases[name];
    const compact = existing ?? {};
    compact.t = base.type;
    const tags = new Set<string>(Object.keys(base.tags ?? {}).filter(keepTag));
    if (wearableTypes.has(base.type)) tags.add(typeTag(base.type));
    if (base.type === 'Flask') tags.add('flask');
    if (base.type === 'Tincture') tags.add('tincture');
    if (base.type === 'Jewel' && !tags.has('abyss_jewel') && !tags.has('animal_charm')) tags.add('jewel');
    if (base.subType === 'Warstaff' || base.influenceTags?.shaper === 'warstaff_shaper') tags.add('warstaff');
    if (base.influenceTags) {
      const rawInf = String(base.influenceTags.shaper ?? Object.values(base.influenceTags)[0] ?? '');
      if (influence.test(rawInf)) tags.add(`inf_${rawInf.replace(influence, '')}`);
    }
    if (typeof base.implicit === 'string') {
      if (/Cannot roll Caster Modifiers/i.test(base.implicit)) tags.add('no_caster_mods');
      const nonElem = base.implicit.match(/Cannot roll Modifiers of Non-(Fire|Cold|Lightning|Chaos|Physical) Damage Types/i);
      if (nonElem) tags.add(`only_${nonElem[1]!.toLowerCase()}_damage_mods`);
    }
    compact.g = sorted(tags);
    // Existing statistics and translations remain byte-for-byte equivalent values.
    if (!existing) {
      if (base.implicit) compact.i = base.implicit;
      if (base.subType) compact.st = base.subType;
      if (base.req && (base.req.level || base.req.str || base.req.dex || base.req.int)) {
        compact.r = [base.req.level ?? 0, base.req.str ?? 0, base.req.dex ?? 0, base.req.int ?? 0];
      }
      if (base.armour) compact.a = [base.armour.Armour ?? 0, base.armour.Evasion ?? 0, base.armour.EnergyShield ?? 0, base.armour.BlockChance ?? 0, base.armour.Ward ?? 0];
      if (base.weapon) {
        const weapon = base.weapon;
        const weaponType = (base.type === 'Quarterstaff' ? 'Quarterstaff' : base.type.match(/Sword|Axe|Mace|Bow|Wand|Staff|Dagger|Claw|Crossbow|Talisman/)?.[0] ?? 'Mace') as WeaponBaseStats['weaponType'];
        compact.w = [weapon.PhysicalMin ?? 0, weapon.PhysicalMax ?? 0, weapon.AttackRateBase ?? 1, weapon.CritChanceBase ?? 5, weaponType, base.tags?.twohand ? 1 : 0];
        for (const element of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
          if (weapon[`${element}Min`] || weapon[`${element}Max`]) (compact.we ??= {})[element] = [weapon[`${element}Min`] ?? 0, weapon[`${element}Max`] ?? 0];
        }
      }
      const zh = poe1BaseLocalizations.zhByEn.get(name);
      if (zh) compact.zh = zh;
      const zhTw = poe1BaseLocalizations.twByEn.get(name);
      if (zhTw) compact.zhTw = zhTw;
    }
    payload.bases[name] = compact;
  }
  payload.bases = Object.fromEntries(Object.entries(payload.bases).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  payload.count = Object.keys(payload.bases).length;
  if (!process.argv.includes('--mods-only')) await fs.writeFile(baseFile, JSON.stringify(payload) + '\n');

  const weights = (mod: Lua, mode: 'normal' | 'influence' = 'normal'): { wk: string[]; ek: string[]; factions: string[] }[] => {
    const keys = list(mod.weightKey), values = mod.weightVal ?? [];
    const normalize = (tag: string) => mode === 'influence'
      ? (game === 'poe1' ? `inf_${tag.replace(influence, '')}` : tag.replace(influence, ''))
      : tag;
    const valid = (tag: string) => mode === 'influence'
      ? influence.test(tag) && (game === 'poe1' ? poe1InfluenceSlotTags.has(normalize(tag)) : equipmentTags.has(normalize(tag)))
      : !influence.test(tag) && equipmentTags.has(tag);
    const clauses = new Map<string, { wk: string[]; ek: string[]; factions: Set<string> }>();
    const excluded = new Set<string>();
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      if (key === 'default' && mode === 'normal') {
        // Ordinary PoB1 life tiers use { weapon = 0, default = 1000 }.
        // Materialize the fallback as wearable classes, retaining exclusions.
        if (values[i] > 0) {
          const ek = sorted(excluded);
          const identity = JSON.stringify(ek);
          const clause = clauses.get(identity) ?? { wk: [], ek, factions: new Set<string>() };
          clause.wk.push(...[...bases.values()].filter(b => wearableTypes.has(b.type)).map(b => typeTag(b.type)));
          clauses.set(identity, clause);
        }
        // "default" always matches, so later weights cannot affect an item.
        break;
      }
      const normKey = normalize(key);
      if (values[i] === 0 && (mode === 'influence'
        ? (influence.test(key) && (game === 'poe1' ? poe1InfluenceSlotTags.has(normKey) : equipmentTags.has(normKey)))
        : equipmentTags.has(normKey))) {
        excluded.add(normKey);
      }
      if (values[i] > 0 && valid(key)) {
        // Lua weights use the FIRST matching tag. Each positive clause excludes
        // preceding zero tags, rather than globally banning a later zero tag
        // that an earlier positive match may legitimately override.
        const ek = sorted(excluded), identity = JSON.stringify(ek);
        const clause = clauses.get(identity) ?? { wk: [], ek, factions: new Set<string>() };
        clause.wk.push(normKey);
        if (mode === 'influence') {
          const factionMatch = key.match(influence)?.[1];
          if (factionMatch && INFLUENCE_FACTIONS[factionMatch]) clause.factions.add(INFLUENCE_FACTIONS[factionMatch]!);
        }
        clauses.set(identity, clause);
      }
    }
    return [...clauses.values()].map(c => ({ wk: sorted(c.wk), ek: c.ek, factions: sorted(c.factions) }));
  };

  type Row = { tier: CraftModTier; wk: string[]; ek: string[]; tags: string[]; sortRank?: number };
  const groups = new Map<string, { pool: CraftModPoolId; kind: CraftModKind; group: string; idSuffix?: string; rows: Row[] }>();
  const add = (
    id: string,
    mod: Lua,
    pool: CraftModPoolId,
    wk: string[],
    ek: string[] = [],
    ilvl = Number(mod.level ?? 1),
    extraTags: readonly string[] = [],
    opts?: { kindOverride?: CraftModKind; idSuffix?: string; sortRank?: number },
  ) => {
    // PoB2 v0.26.0 has an unresolved stat-description formatter here.
    // GGG 1.0.0.1 Mods.dat Stat2Value is [8, 15] for this modifier.
    const rawTemplate = templateOf(mod);
    const template = id === 'AbyssModShieldUlamanSuffixLightningTakenAsPhysAndGlancingWhileActiveBlocking'
      ? rawTemplate.replace('{0:+%}%', '(8-15)%')
      : id === 'AbyssModTrapKurgalPrefixAdditionalTrapCooldown'
        ? rawTemplate.replace(/Cooldown use$/, 'Cooldown Use')
        : rawTemplate;
    if (!wk.length || !template) return;
    // PoB gives continuation text a fractional order after the same stat.
    // Fractional orders can also represent independent effects, so check the text.
    const softWraps = template.split('\n').flatMap((line, i) => {
      const order = mod.statOrder?.[i];
      return i > 0 && !Number.isInteger(order) && Math.floor(order) === Math.floor(mod.statOrder?.[i - 1])
        && /^[a-z]/.test(line.trimStart()) ? [i] : [];
    });
    const kind: CraftModKind = opts?.kindOverride ?? (
      /Corrupted/.test(mod.type ?? '') ? 'corrupted'
        : (mod.type === 'Exarch' || mod.type === 'Eater' || mod.type === 'Synthesis' || mod.type === 'DelveImplicit') ? 'implicit'
        : mod.type === 'Prefix' ? 'prefix' : 'suffix'
    );
    const group = String(mod.group ?? id);
    const idSuffix = opts?.idSuffix ?? '';
    // Staff and wand Alloys can have the same group and wording, but are
    // distinct currency outcomes, never successive tiers of one affix.
    const key = `${pool}:${kind}:${group}:${idSuffix}:${pool === 'alloy' ? id : signature(template)}`;
    const family = groups.get(key) ?? { pool, kind, group, ...(idSuffix ? { idSuffix } : {}), rows: [] };
    family.rows.push({
      tier: {
        id, tier: 0, ilvl, template,
        ...(pool === 'bloodmarked' ? { fractured: true } : {}),
        ...(softWraps.length ? { softWraps } : {}),
        ...(mod.affix ? { affix: mod.affix } : {}),
        ...(game === 'poe2' && list(mod.families).length ? { families: list(mod.families) } : {}),
      },
      wk: sorted(wk),
      ek: sorted(ek),
      tags: sorted([...list(mod.modTags), ...extraTags]),
      ...(opts?.sortRank !== undefined ? { sortRank: opts.sortRank } : {}),
    });
    groups.set(key, family);
  };

  for (const [id, mod] of Object.entries(explicit) as [string, Lua][]) {
    if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
    // PoE 2 Destruction Influence (Thrud's Might): 7 active suffixes with destruction=1.
    if (game === 'poe2' && id.startsWith('DestructionInfluence')) {
      const keys = list(mod.weightKey), vals = mod.weightVal ?? [];
      const destIdx = keys.indexOf('destruction');
      if (destIdx >= 0 && vals[destIdx] > 0) {
        const ek = sorted(keys.slice(0, destIdx).filter((k, i) => vals[i] === 0 && k !== 'default'));
        add(id, mod, 'base', ['destruction', 'weapon', 'wand', 'staff', 'sceptre'], ek, Number(mod.level ?? 1), ['destruction']);
      }
      continue;
    }
    const inf = weights(mod, 'influence');
    if (game === 'poe1') {
      for (const { wk, ek, factions } of inf) add(id, mod, 'influence', wk, ek, Number(mod.level ?? 1), factions);
      // Maven Elevated influence mods have weightVal=0 (created via Orb of Dominance).
      const isElevated = /Elevated/i.test(mod.affix ?? '') || /Maven$/i.test(id);
      if (isElevated && !inf.length) {
        const infKeys = list(mod.weightKey).filter(k => influence.test(k));
        const wk = sorted(infKeys.map(k => `inf_${k.replace(influence, '')}`).filter(k => poe1InfluenceSlotTags.has(k)));
        const factions = sorted(infKeys.map(k => INFLUENCE_FACTIONS[k.match(influence)?.[1] ?? '']).filter((x): x is string => Boolean(x)));
        if (wk.length) add(id, mod, 'influence', wk, [], Number(mod.level ?? 1), ['elevated', ...factions]);
      }
      // Breach / Grasping Mail exclusive body armour mods.
      if (/^BreachBody/.test(id)) {
        add(id, mod, 'incursion', ['body_armour'], [], Number(mod.level ?? 1), ['breach']);
        continue;
      }
      // Recombinator exclusive Sentinel mods.
      if (/^RecombinatorSpecial/.test(id)) {
        add(id, mod, 'incursion', resolvePoe1RecombinatorSlots(id, templateOf(mod)), [], Number(mod.level ?? 1), ['recombinator']);
        continue;
      }
    }
    if (/^Essence/i.test(id) || (game === 'poe2' && id.startsWith('Alloy')) ||
        (game === 'poe1' && (/delve/i.test(id) || inf.length))) continue;
    for (const { wk, ek } of weights(mod)) add(id, mod, 'base', wk, ek);
  }

  for (const [id, mod] of Object.entries(bloodmarked) as [string, Lua][]) {
    // Puppet Master uses the US spelling in the upstream weight table.
    const weightKey = list(mod.weightKey).map(key => key === 'scepter' ? 'sceptre' : key);
    for (const { wk, ek } of weights({ ...mod, weightKey })) add(id, mod, 'bloodmarked', wk, ek);
  }

  const poe1VeiledAllowedTags = new Set([...equipmentTags, 'flask']);
  for (const [id, mod] of Object.entries(veiled) as [string, Lua][]) {
    if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
    if (game === 'poe1') {
      const active = weights(mod);
      if (active.length) {
        for (const { wk, ek } of active) add(id, mod, 'veiled', wk, ek, Number(mod.level ?? 1), ['veiled']);
      } else {
        const fallback = resolvePoe1VeiledFallback(id, mod, poe1VeiledAllowedTags);
        if (fallback.wk.length) add(id, mod, 'veiled', fallback.wk, [], Number(mod.level ?? 1), fallback.extraTags);
      }
    } else if (/^GenesisTree/.test(id) || list(mod.weightKey).includes('breach_desecration')) {
      const keys = list(mod.weightKey), vals = mod.weightVal ?? [];
      const excluded = keys.filter((_, i) => vals[i] === 0);
      const wk = ['amulet', 'ring', 'belt'].filter(k => !excluded.includes(k));
      const namedSlot = id.match(/^GenesisTree(Amulet|Ring|Belt)/)?.[1]?.toLowerCase();
      if (namedSlot && !wk.includes(namedSlot)) throw new Error(`Breach slot disagrees with weights: ${id}`);
      add(id, mod, 'breach', wk);
    } else if (/^AbyssMod/.test(id) || /(?:Ulaman|Amanamu|Kurgal)/.test(mod.affix ?? '')) {
      if (/(tablet|waystone|map)/i.test(id + list(mod.weightKey).join(' '))) continue;
      // Export Abyss Jewel & Time-Lost Radius Jewel mods onto disjoint jewel tags.
      const jewelClauses = evaluateDomainWeights(mod, POE2_JEWEL_TAGS, []);
      if (jewelClauses.length) {
        for (const { wk, ek } of jewelClauses) add(id, mod, 'abyss', wk, ek);
        continue;
      }
      for (const { wk, ek } of weights(mod)) add(id, mod, 'abyss', wk, ek);
    }
  }

  const masterAllowedTags = new Set([...equipmentTags, ...(game === 'poe1' ? ['flask'] : [])]);
  for (const [id, mod] of Object.entries(master) as [string, Lua][]) {
    if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
    const wk = Object.keys(mod.types ?? {}).filter(t => mod.types[t]).map(typeTag).filter(t => masterAllowedTags.has(t));
    add(`Master${id}`, mod, 'crafted', wk);
  }

  const essenceMods = new Map<string, Set<string>>();
  for (const item of Object.values(essence) as Lua[]) {
    const mappings = { ...item.mods };
    // Preserve the established 1.0.0.1 martial Trap Essence overlay only where
    // PoB2's Essence table still omits TrapTool. Native 1.0 base/Abyss weights
    // and all explicit TrapTool Essence mappings remain authoritative.
    if (game === 'poe2' && !mappings.TrapTool &&
      /^(?:LocalIncreasedAccuracy|IncreasedAccuracy|LocalIncreasedCriticalStrikeChance|EssenceOnslaughtonKill)/.test(mappings.Crossbow ?? '')) {
      mappings.TrapTool = mappings.Crossbow;
    }
    for (const [type, id] of Object.entries(mappings) as [string, string][]) {
      const tag = typeTag(type);
      if (!equipmentTags.has(tag) || !explicit[id]) continue;
      const mapped = essenceMods.get(id) ?? new Set<string>();
      mapped.add(tag);
      essenceMods.set(id, mapped);
    }
  }
  // Retain the affix's own required level, not the currency item's level:
  // Hysteria has tierLevel=1 but can guarantee an endgame ordinary affix.
  if (game === 'poe2') {
    // Also incorporate live-patched 1.0.1 essences (e.g. Conqueror Sanguar & Bloodbound)
    // and item-mod additions (e.g. PuppetMasterChance1..2) from poe2-item-mods.json.
    const items: CompactItemModsPayload = JSON.parse(await fs.readFile(path.join(OUTPUT_DIR, 'poe2-item-mods.json'), 'utf8'));
    const itemModById = new Map(items.mods.map(m => [m.id, m]));
    for (const item of items.essences ?? []) {
      for (const [type, id] of Object.entries(item.mods ?? {}) as [string, string][]) {
        const tag = typeTag(type);
        if (!equipmentTags.has(tag) || (!explicit[id] && !itemModById.has(id))) continue;
        const mapped = essenceMods.get(id) ?? new Set<string>();
        mapped.add(tag);
        essenceMods.set(id, mapped);
      }
    }
    for (const [id, tags] of essenceMods) {
      const luaMod = explicit[id];
      const im = itemModById.get(id);
      if (im && /^EssenceVampireCorruptedBloodWith/.test(id) && (im.t === 'P' || im.t === 'S')) {
        add(id, { ...im.s, group: im.g, type: im.t === 'P' ? 'Prefix' : 'Suffix', level: im.lv, affix: im.a, modTags: im.tags, families: im.families }, 'essence', [...tags]);
      } else if (luaMod) {
        add(id, luaMod, 'essence', [...tags]);
      } else if (im && (im.t === 'P' || im.t === 'S')) {
        add(id, { ...im.s, group: im.g, type: im.t === 'P' ? 'Prefix' : 'Suffix', level: im.lv, affix: im.a, modTags: im.tags, families: im.families }, 'essence', [...tags]);
      }
    }
    for (const mod of items.mods) {
      if (mod.p === 'item' && !explicit[mod.id] && (mod.t === 'P' || mod.t === 'S')) {
        const wk: string[] = [], ek: string[] = [];
        for (const [tag, weight] of mod.wk ?? []) {
          if (tag === 'default') break;
          (weight > 0 ? wk : ek).push(tag);
        }
        if (wk.length) {
          add(mod.id, { ...mod.s, group: mod.g, type: mod.t === 'P' ? 'Prefix' : 'Suffix', level: mod.lv, affix: mod.a, modTags: mod.tags, families: mod.families }, 'base', wk, ek);
        }
      }
    }
  } else {
    for (const [id, tags] of essenceMods) add(id, explicit[id], 'essence', [...tags]);
  }

  const specialIds = new Set<string>();
  if (game === 'poe2') {
    // Direct export of upstream ModAssassinCoin.lua (1.0.1 Prospero's Coin mods).
    for (const [id, mod] of Object.entries(assassinCoin) as [string, Lua][]) {
      if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
      add(id, mod, 'base', ['prosperos_coin'], [], Number(mod.level ?? 1), [], { idSuffix: 'prosperos_coin' });
    }
    // Disjoint PoE 2 Jewel, Flask & Charm craft pools.
    for (const [id, mod] of Object.entries(poe2Jewel) as [string, Lua][]) {
      if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
      for (const { wk, ek } of evaluateDomainWeights(mod, POE2_JEWEL_TAGS, [])) add(id, mod, 'base', wk, ek);
    }
    for (const [id, mod] of Object.entries(poe2Flask) as [string, Lua][]) {
      if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
      for (const { wk, ek } of evaluateDomainWeights(mod, POE2_FLASK_TAGS, ['flask', 'life_flask', 'mana_flask'])) {
        add(id, mod, 'base', wk, ek);
      }
    }
    for (const [id, mod] of Object.entries(poe2Charm) as [string, Lua][]) {
      if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
      const keys = list(mod.weightKey), vals = mod.weightVal ?? [];
      if (keys.some((k, i) => (k === 'utility_flask' || k === 'default') && vals[i] > 0)) {
        add(id, mod, 'base', ['charm']);
      }
    }

    // PoB's Essence.lua lists display-only choices for attributes and omits
    // Abyss outcomes. Export the concrete affixes, including the dynamic anoint.
    for (const attribute of ['Strength', 'Dexterity', 'Intelligence']) {
      const id = `EssencePercent${attribute}1`;
      specialIds.add(id);
      add(id, explicit[id], 'essence', ['amulet']);
    }
    const wearable = [...bases.values()].filter(b => wearableTypes.has(b.type)).map(b => typeTag(b.type));
    for (const id of ['EssenceAbyssPrefix', 'EssenceAbyssSuffix']) {
      specialIds.add(id);
      add(id, explicit[id], 'essence', wearable);
    }

    // The item contract resolves the client target categories into ordered
    // weights. Keep all positive keys and preceding exclusions, including
    // future weapon classes absent from the current PoB bases.
    const items: CompactItemModsPayload = JSON.parse(await fs.readFile(path.join(OUTPUT_DIR, 'poe2-item-mods.json'), 'utf8'));
    for (const mod of items.mods) {
      if (mod.id === 'EssenceGrantedPassive') {
        specialIds.add(mod.id);
        add(mod.id, { ...mod.s, group: mod.g, type: 'Prefix', level: mod.lv, affix: mod.a, families: mod.families }, 'essence', ['body_armour']);
      }
      if (mod.p !== 'alloy') continue;
      const wk: string[] = [], ek: string[] = [];
      for (const [tag, weight] of mod.wk ?? []) {
        if (tag === 'default') break;
        (weight > 0 ? wk : ek).push(tag);
      }
      if (wk.length) add(mod.id, explicit[mod.id], 'alloy', wk, ek);
    }
  } else {
    // PoE 1 Delve fossil & drop-only mods (Prefix / Suffix / DelveImplicit).
    for (const [id, mod] of Object.entries(delve) as [string, Lua][]) {
      if (!['Prefix', 'Suffix', 'DelveImplicit'].includes(mod.type)) continue;
      const keys = list(mod.weightKey), vals = mod.weightVal ?? [];
      const nonEqPositive = keys.filter((k, i) => vals[i] > 0 && (k === 'map' || k === 'expedition_logbook'));
      const eqClauses = weights(mod);
      if (eqClauses.length) {
        for (const { wk, ek } of eqClauses) add(id, mod, 'delve', wk, ek, Number(mod.level ?? 1), ['delve']);
        continue;
      }
      // Also support Delve jewel mods (abyss_jewel / base jewels, excluding Cluster Jewels).
      const jewelWk = keys
        .filter((k, i) => vals[i] > 0 && (k === 'jewel' || k === 'abyss_jewel'))
        .flatMap((k) => (k === 'jewel' ? ['strjewel', 'dexjewel', 'intjewel'] : [k]));
      if (jewelWk.length) {
        add(id, mod, 'delve', sorted(jewelWk), [], Number(mod.level ?? 1), ['delve']);
        continue;
      }
      if (nonEqPositive.length) continue;
      const dropEntry = delveDropOnly[id];
      if (dropEntry?.categories) {
        const wk = sorted(list(dropEntry.categories).flatMap(poe1CategoryToTags).filter(t => equipmentTags.has(t)));
        if (wk.length) {
          add(id, mod, 'delve', wk, [], Number(mod.level ?? 1), ['delve']);
          continue;
        }
      }
      add(id, mod, 'delve', inferPoe1DelveFallbackSlots(id, templateOf(mod)), [], Number(mod.level ?? 1), ['delve']);
    }

    // PoE 1 Incursion Temple drop-only mods (both Level50 and lower-tier Enhanced mods).
    const incursionGroupTags = new Map<string, Set<string>>();
    for (const [id, entry] of Object.entries(incursionDropOnly) as [string, Lua][]) {
      const mod = explicit[id] ?? poe1Exclusive[id];
      if (!mod || !['Prefix', 'Suffix'].includes(mod.type)) continue;
      const wk = sorted(list(entry.categories).flatMap(poe1CategoryToTags).filter(t => equipmentTags.has(t)));
      if (wk.length) {
        add(id, mod, 'incursion', wk, [], Number(mod.level ?? 1), ['incursion']);
        if (mod.group) {
          const set = incursionGroupTags.get(mod.group) ?? new Set<string>();
          for (const tag of wk) set.add(tag);
          incursionGroupTags.set(mod.group, set);
        }
      }
    }
    for (const [id, mod] of Object.entries(explicit) as [string, Lua][]) {
      if (incursionDropOnly[id] || !['Prefix', 'Suffix'].includes(mod.type) || /Inverted$/i.test(id)) continue;
      if (!/Enhanced.*Mod|Incursion/i.test(id) && !/Tacati|Citaqualotl|Guatelitzi|Matatl|Puhuarte|Topotante|Xopec/i.test(mod.affix ?? '')) continue;
      const byGroup = mod.group ? incursionGroupTags.get(mod.group) : undefined;
      let wk = byGroup?.size ? sorted(byGroup) : [];
      if (!wk.length) {
        if (/TwoHandWeapon/i.test(id)) wk = sorted(POE1_TWO_HAND_WEAPONS);
        else if (/OnWeapon/i.test(id)) wk = sorted(POE1_ONE_HAND_WEAPONS);
        else if (/SocketedTrapGemLevel/i.test(id)) wk = ['gloves'];
        else if (/SocketedMinionGemLevel/i.test(id)) wk = ['helmet'];
        else if (/ManaEnhanced.*Cost/i.test(id)) wk = ['amulet', 'ring'];
      }
      if (wk.length) add(id, mod, 'incursion', wk, [], Number(mod.level ?? 1), ['incursion']);
    }

    // PoE 1 Bestiary Aspect crafts.
    for (const [id, mod] of Object.entries(beastCraft) as [string, Lua][]) {
      if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
      add(id, mod, 'incursion', sorted(POE1_ALL_WEARABLE), [], Number(mod.level ?? 1), ['bestiary']);
    }

    // PoE 1 Eldritch Exarch & Eater implicit mods (helmet, body_armour, gloves, boots).
    for (const [id, mod] of Object.entries(eldritch) as [string, Lua][]) {
      if (mod.type !== 'Exarch' && mod.type !== 'Eater') continue;
      const keys = list(mod.weightKey);
      const wk = sorted(keys.filter(k => POE1_ELDRITCH_SLOTS.has(k)));
      if (!wk.length) continue;
      const rankKey = keys.find(k => /^no_tier_(\d+)_eldritch_implicit$/.test(k));
      const sortRank = rankKey ? Number(rankKey.match(/^no_tier_(\d+)_eldritch_implicit$/)![1]) : 99;
      const pool: CraftModPoolId = mod.type === 'Exarch' ? 'eldritch_exarch' : 'eldritch_eater';
      add(id, mod, pool, wk, [], Number(mod.level ?? 75), [pool], { kindOverride: 'implicit', sortRank });
    }

    // PoE 1 Synthesised implicit mods.
    for (const [id, mod] of Object.entries(synthesis) as [string, Lua][]) {
      if (mod.type !== 'Synthesis') continue;
      const wk = inferPoe1SynthesisSlots(id, templateOf(mod));
      add(id, mod, 'synthesised', wk, [], Number(mod.level ?? 1), ['synthesised'], { kindOverride: 'implicit' });
    }

    // PoE 1 Normal Jewels (disjoint from wearable equipment & Cluster Jewels).
    for (const [id, mod] of Object.entries(poe1Jewel) as [string, Lua][]) {
      if (mod.type === 'Corrupted') {
        add(id, mod, 'corrupted', ['jewel'], [], Number(mod.level ?? 1), [], { kindOverride: 'corrupted' });
        continue;
      }
      if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
      const clauses = evaluateDomainWeights(
        mod,
        POE1_NORMAL_JEWEL_TAGS,
        ['strjewel', 'dexjewel', 'intjewel'],
        new Set(['jewel', 'abyss_jewel']),
      );
      for (const { wk, ek } of clauses) {
        // Normalize generic 'jewel' positive weight on normal jewel explicits to attribute jewel tags
        // so Cluster Jewels (which carry 'jewel' + 'expansion_jewel_*') never pull normal jewel explicits.
        const normWk = sorted(wk.flatMap(k => k === 'jewel' ? ['strjewel', 'dexjewel', 'intjewel'] : [k]));
        add(id, mod, 'base', normWk, ek);
      }
    }

    // PoE 1 Abyss Jewels (disjoint from wearable equipment).
    for (const [id, mod] of Object.entries(poe1JewelAbyss) as [string, Lua][]) {
      if (mod.type === 'Corrupted') {
        add(id, mod, 'corrupted', ['abyss_jewel'], [], Number(mod.level ?? 1), [], { kindOverride: 'corrupted' });
        continue;
      }
      if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
      const clauses = evaluateDomainWeights(
        mod,
        POE1_ABYSS_JEWEL_TAGS,
        ['abyss_jewel'],
        new Set(['abyss_jewel']),
      );
      for (const { wk, ek } of clauses) add(id, mod, 'base', wk, ek);
    }

    // PoE 1 Cluster Jewels (mapped cleanly to expansion_jewel_{large,medium,small}).
    const afflictionTagToSizes = new Map<string, Set<string>>();
    const clusterSizeByName: Record<string, string> = {
      'Large Cluster Jewel': 'expansion_jewel_large',
      'Medium Cluster Jewel': 'expansion_jewel_medium',
      'Small Cluster Jewel': 'expansion_jewel_small',
    };
    for (const [jName, jData] of Object.entries(poe1ClusterMeta.jewels ?? {}) as [string, Lua][]) {
      const sizeTag = clusterSizeByName[jName];
      if (!sizeTag) continue;
      for (const skill of Object.values(jData.skills ?? {}) as Lua[]) {
        if (typeof skill.tag === 'string') {
          const set = afflictionTagToSizes.get(skill.tag) ?? new Set<string>();
          set.add(sizeTag);
          afflictionTagToSizes.set(skill.tag, set);
        }
      }
    }
    for (const [id, mod] of Object.entries(poe1JewelCluster) as [string, Lua][]) {
      if (mod.type === 'Corrupted') {
        add(id, mod, 'corrupted', [...POE1_CLUSTER_SIZE_TAGS], [], Number(mod.level ?? 1), [], { kindOverride: 'corrupted' });
        continue;
      }
      if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
      const keys = list(mod.weightKey), vals = mod.weightVal ?? [];
      const wk = new Set<string>();
      const extraTags: string[] = [];
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i]!, val = Number(vals[i] ?? 0);
        if (val <= 0) continue;
        if (key === 'default' || key === 'jewel') {
          for (const s of POE1_CLUSTER_SIZE_TAGS) wk.add(s);
        } else if ((POE1_CLUSTER_SIZE_TAGS as readonly string[]).includes(key)) {
          wk.add(key);
        } else if (afflictionTagToSizes.has(key)) {
          for (const s of afflictionTagToSizes.get(key)!) wk.add(s);
          extraTags.push(key);
        }
      }
      if (wk.size) add(id, mod, 'base', sorted(wk), [], Number(mod.level ?? 1), extraTags);
    }

    // PoE 1 Flasks & Tinctures (disjoint from wearable equipment).
    for (const [id, mod] of Object.entries(poe1Flask) as [string, Lua][]) {
      if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
      for (const { wk, ek } of evaluateDomainWeights(mod, POE1_FLASK_TAGS, ['flask'])) add(id, mod, 'base', wk, ek);
    }
    for (const [id, mod] of Object.entries(poe1Tincture) as [string, Lua][]) {
      if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
      for (const { wk, ek } of evaluateDomainWeights(mod, new Set(['tincture']), [])) add(id, mod, 'base', wk, ek);
    }
  }

  for (const [id, mod] of Object.entries(corrupted) as [string, Lua][]) {
    if (!['Corrupted', 'SpecialCorrupted'].includes(mod.type)) continue;
    if (game === 'poe2' && mod.type === 'SpecialCorrupted') {
      add(id, mod, 'corrupted', ['special_corrupted'], [], Number(mod.level ?? 1), ['special_corrupted']);
      continue;
    }
    for (const { wk, ek } of weights(mod)) add(id, mod, 'corrupted', wk, ek);
    // Export Jewel corrupted implicits (PoE 1 & PoE 2 CorruptionJewel*).
    const keys = list(mod.weightKey), vals = mod.weightVal ?? [];
    const jewelIdx = keys.indexOf('jewel');
    if (jewelIdx >= 0 && vals[jewelIdx] > 0) {
      add(id, mod, 'corrupted', ['jewel'], [], Number(mod.level ?? 1), [], { kindOverride: 'corrupted' });
    }
  }

  const families: CraftModFamily[] = [];
  const groupCounts = new Map<string, number>();
  for (const f of groups.values()) {
    const key = `${f.pool}:${f.kind}:${f.group}${f.idSuffix ? `:${f.idSuffix}` : ''}`;
    groupCounts.set(key, (groupCounts.get(key) ?? 0) + 1);
  }
  for (const [key, f] of groups) {
    f.rows.sort((a, b) =>
      b.tier.ilvl - a.tier.ilvl ||
      (a.sortRank ?? 0) - (b.sortRank ?? 0) ||
      primaryValue(b.tier.template) - primaryValue(a.tier.template) ||
      a.tier.id.localeCompare(b.tier.id),
    );
    const seen = new Set<string>();
    const rows = f.rows.filter(r => {
      const identity = JSON.stringify([r.tier.template, r.wk, r.ek, r.tier.families]);
      if (seen.has(identity)) return false;
      seen.add(identity); return true;
    });
    const wk = sorted(rows.flatMap(r => r.wk));
    const ek = rows[0]!.ek.filter(k => rows.every(r => r.ek.includes(k)));
    const familyId = `${f.pool}:${f.kind}:${f.group}${f.idSuffix ? `:${f.idSuffix}` : ''}`;
    families.push({
      id: familyId + (groupCounts.get(familyId)! > 1 ? `:${createHash('sha256').update(key).digest('hex').slice(0, 8)}` : ''),
      pool: f.pool, kind: f.kind, group: f.group, weightKeys: wk, ...(ek.length ? { excludeKeys: ek } : {}),
      modTags: sorted(rows.flatMap(r => r.tags)),
      tiers: rows.map((r, i) => ({
        ...r.tier, tier: i + 1,
        ...(JSON.stringify(r.wk) !== JSON.stringify(wk) ? { wk: r.wk } : {}),
        ...(JSON.stringify(r.ek) !== JSON.stringify(ek) ? { ek: r.ek } : {}),
      })),
    });
  }
  families.sort((a, b) => a.id.localeCompare(b.id));
  let mergedImplicitMods = implicitMods;
  if (game === 'poe2') {
    const file = path.join(OUTPUT_DIR, 'poe2-craft-mods.json');
    const previous = JSON.parse(await fs.readFile(file, 'utf8')) as {
      families: CraftModFamily[];
      implicitMods?: Record<string, { template: string; tags: string[] }>;
    };
    if (process.argv.includes('--special-only')) {
      // Keep independent live patches (bloodmarked, traps, coins, implicits)
      // which may be newer than the upstream Lua checkout.
      const special = (f: CraftModFamily) => f.pool === 'alloy' ||
        (f.pool === 'essence' && f.tiers.every(t => specialIds.has(t.id)));
      const replacement = families.filter(special);
      if (replacement.length !== 52) throw new Error('Expected 46 Alloys and six concrete Essence families');
      previous.families = [...previous.families.filter(f => !special(f)), ...replacement].sort((a, b) => a.id.localeCompare(b.id));
      await fs.writeFile(file, JSON.stringify(previous) + '\n');
      return;
    }
    // Preserve live-patched 1.0.1 implicit tags (e.g. AmuletImplicitLifeRegenerationPercent1).
    mergedImplicitMods = { ...implicitMods, ...(previous.implicitMods ?? {}) };
  }
  const finalFamilies = families;
  await fs.writeFile(path.join(OUTPUT_DIR, `${game}-craft-mods.json`), JSON.stringify({ game, version: game === 'poe1' ? '3_30' : '1_0', families: finalFamilies, ...(game === 'poe2' ? { implicitMods: mergedImplicitMods } : {}) }) + '\n');
  console.log(game, JSON.stringify(Object.fromEntries(sorted(finalFamilies.map(f => f.pool)).map(pool => [pool, {
    families: finalFamilies.filter(f => f.pool === pool).length,
    tiers: finalFamilies.filter(f => f.pool === pool).reduce((n, f) => n + f.tiers.length, 0),
  }]))));
}

const UNIQUE_META_RE = /^(?:Variant:|Version:|League:|Source:|Requires|Selected|Has Alt|Upgrade|LevelReq:|Limited|Radius:|Item Level:|Quality:|Implicit Modifier|Prefix Modifier|Suffix Modifier|Allow Duplicate Variants:|Base Type Id:|Crafted:|Shaper Item$|Elder Item$|Corrupted$|Historic$|Synthesised Item$|Fractured Item$|Mirrored$|Searing Exarch Item$|Eater of Worlds Item$|Crusader Item$|Hunter Item$|Redeemer Item$|Warlord Item$|Sockets:)/;
const UNIQUE_CLEANED_META_RE = /^(?:Corrupted|Elder Item|Shaper Item|Historic|Synthesised Item|Fractured Item|Mirrored|Searing Exarch Item|Eater of Worlds Item|Crusader Item|Hunter Item|Redeemer Item|Warlord Item|Version:.*)$/;
const UNIQUE_VARIANT_LABELS: Record<string, [string, string?]> = {
  Current: ['当前', '當前'], Physical: ['物理'], Fire: ['火焰'], Cold: ['冰霜', '冰冷'],
  Lightning: ['闪电', '閃電'], Chaos: ['混沌'], Armour: ['护甲', '護甲'], Evasion: ['闪避', '閃避'],
  'Energy Shield': ['能量护盾', '能量護盾'], ES: ['能量护盾', '能量護盾'],
  Life: ['生命'], Mana: ['魔力'], Strength: ['力量'], Dexterity: ['敏捷'], Intelligence: ['智慧'],
  Spells: ['法术', '法術'], Attacks: ['攻击', '攻擊'], Penetration: ['穿透'], Conversion: ['转化', '轉化'],
  Proliferation: ['扩散', '擴散'],
};

function stripUniqueTags(line: string): string {
  return line.replace(/\{[^}]+\}/g, '').trim();
}

function resolveUniqueMidpoint(line: string): string {
  return line.replace(/\((-?\d+\.?\d*)-(-?\d+\.?\d*)\)/g, (_, a: string, b: string) => {
    const na = Number(a), nb = Number(b);
    if (!Number.isFinite(na) || !Number.isFinite(nb)) return a;
    const isFloat = a.includes('.') || b.includes('.');
    const mid = (na + nb) / 2;
    if (!isFloat) return String(Math.floor(mid));
    const precision = Math.max((a.split('.')[1] ?? '').length, (b.split('.')[1] ?? '').length);
    const scale = 10 ** precision;
    return String(Math.floor(mid * scale + 0.5) / scale);
  });
}

function uniqueVariantMatches(line: string, targetVar: number): boolean {
  const m = line.match(/\{variant:([^}]+)\}/);
  if (!m) return true;
  return (m[1]!.match(/\d+/g) ?? []).some(n => Number(n) === targetVar);
}

function uniqueVersionMatches(line: string, targetVer: number): boolean {
  const m = line.match(/\{version:([^}]+)\}/);
  if (!m) return true;
  return (m[1]!.match(/\d+/g) ?? []).some(n => Number(n) === targetVer);
}

function localizeUniqueVariantLabel(label: string, idx: 0 | 1): string | undefined {
  const pre = label.match(/^Pre ([\d.]+)(?:\s*\((.+)\))?$/);
  if (pre) {
    const inner = pre[2] ? localizeUniqueVariantLabel(pre[2], idx) ?? pre[2] : '';
    return `${pre[1]} 之前${inner ? `（${inner}）` : ''}`;
  }
  const curParen = label.match(/^Current \((.+)\)$/);
  if (curParen) {
    const inner = localizeUniqueVariantLabel(curParen[1]!, idx) ?? curParen[1]!;
    return `${idx === 0 ? '当前' : '當前'}（${inner}）`;
  }
  if (label.includes('/')) {
    const parts = label.split('/');
    const translated = parts.map(p => localizeUniqueVariantLabel(p.trim(), idx));
    if (translated.some(Boolean)) return parts.map((p, i) => translated[i] ?? p.trim()).join('/');
  }
  const hit = UNIQUE_VARIANT_LABELS[label];
  return hit ? (hit[idx] ?? hit[0]) : undefined;
}

function parseUniqueTemplate(lines: string[], variants: string[], pickVer: number, pickVar?: number) {
  const targetVar = pickVar ?? Math.max(1, variants.length);
  const selected = (line: string) => uniqueVersionMatches(line, pickVer) && uniqueVariantMatches(line, targetVar);
  let baseName: string | undefined;
  let impCount = 0, rawModIdx = 0;
  const i: string[] = [], e: string[] = [], ir: string[] = [], er: string[] = [];
  let hasImpRoll = false, hasExpRoll = false;
  const modTags: Record<string, string> = {};
  for (let idx = 1; idx < lines.length; idx++) {
    const l = lines[idx]!;
    const stripped = stripUniqueTags(l);
    const impMatch = l.match(/^Implicits:\s*(\d+)/);
    if (impMatch) { impCount = Number(impMatch[1]); rawModIdx = 0; continue; }
    if (UNIQUE_META_RE.test(l) || UNIQUE_META_RE.test(stripped)) continue;
    if (!baseName) {
      if (selected(l)) baseName = stripped;
      continue;
    }
    rawModIdx++;
    if (!selected(l)) continue;
    const rawClean = stripped;
    const clean = resolveUniqueMidpoint(rawClean);
    if (!clean || UNIQUE_CLEANED_META_RE.test(clean)) continue;
    const isImp = rawModIdx <= impCount;
    if (isImp) {
      i.push(clean); ir.push(rawClean);
      if (clean !== rawClean) hasImpRoll = true;
    } else {
      e.push(clean); er.push(rawClean);
      if (clean !== rawClean) hasExpRoll = true;
    }
    const tagMatch = l.match(/\{tags:([^}]+)\}/);
    if (tagMatch) {
      modTags[clean] = tagMatch[1]!;
      modTags[rawClean] = tagMatch[1]!;
    }
  }
  return {
    b: baseName,
    i: i.length ? i : undefined,
    ir: hasImpRoll ? ir : undefined,
    e,
    er: hasExpRoll ? er : undefined,
    modTags: Object.keys(modTags).length ? modTags : undefined,
  };
}

export async function enrichPoe1Uniques(): Promise<void> {
  const dir = path.join(CACHE_DIR, 'upstream-pob/src/Data/Uniques');
  const file = path.join(OUTPUT_DIR, 'poe1-uniques.json');
  const payload = JSON.parse(await fs.readFile(file, 'utf8')) as CompactUniquesPayload;
  const rawBlocks = new Map<string, string[]>();
  for (const luaFile of (await fs.readdir(dir)).filter(f => f.endsWith('.lua')).sort()) {
    const src = await fs.readFile(path.join(dir, luaFile), 'utf8');
    for (const match of src.matchAll(/\[\[([\s\S]*?)\]\]/g)) {
      const lines = match[1]!.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      if (lines.length < 2) continue;
      const name = stripUniqueTags(lines[0]!);
      if (name && !rawBlocks.has(name)) rawBlocks.set(name, lines);
    }
  }

  let withIr = 0, withEr = 0, withTags = 0, withVariants = 0, totalVariants = 0, withLegacy = 0;
  const enriched: CompactUniqueEntry[] = payload.uniques.map(entry => {
    const lines = rawBlocks.get(entry.en);
    if (!lines) return entry;
    const variants = lines.filter(l => /^Variant:/.test(l)).map(l => l.replace(/^Variant:\s*/, '').trim());
    const versions = lines.filter(l => /^Version:/.test(l)).map(l => l.replace(/^Version:\s*/, '').trim());
    const latestVer = Math.max(1, versions.length);
    const def = parseUniqueTemplate(lines, variants, latestVer);
    const allCandidates = [
      def,
      ...variants.map((_, vi) => parseUniqueTemplate(lines, variants, latestVer, vi + 1)),
      ...versions.slice(0, -1).map((_, vi) => parseUniqueTemplate(lines, variants, vi + 1)),
    ];

    const out: CompactUniqueEntry = { ...entry };
    delete out.ir;
    delete out.er;
    delete out.modTags;
    delete out.variantNames;
    delete out.variants;
    delete out.legacyVersions;

    if (versions.length > 1 && def.e.length > 0) {
      if (def.b) out.b = def.b;
      if (def.i?.length) out.i = def.i;
      else delete out.i;
      out.e = def.e;
    }

    // Align ir / er against out.i / out.e (isolated latest version for multi-version entries).
    const alignRolls = (existing: readonly string[] | undefined, field: 'i' | 'e'): string[] | undefined => {
      if (!existing?.length) return undefined;
      const rawField = field === 'i' ? 'ir' : 'er';
      const exact = def[field];
      const exactRaw = def[rawField];
      if (exactRaw && exact && exact.length === existing.length && exact.every((l, idx) => l === existing[idx])) {
        return exactRaw;
      }
      const rollByResolved = new Map<string, string>();
      for (const cand of allCandidates) {
        const resolvedList = cand[field] ?? [];
        const rawList = cand[rawField] ?? [];
        for (let k = 0; k < resolvedList.length; k++) {
          const raw = rawList[k];
          if (raw && raw !== resolvedList[k] && !rollByResolved.has(resolvedList[k]!)) {
            rollByResolved.set(resolvedList[k]!, raw);
          }
        }
      }
      const aligned = existing.map(line => rollByResolved.get(line) ?? line);
      return aligned.some((line, idx) => line !== existing[idx]) ? aligned : undefined;
    };

    const ir = alignRolls(out.i, 'i');
    if (ir) { out.ir = ir; withIr++; }
    const er = alignRolls(out.e, 'e');
    if (er) { out.er = er; withEr++; }

    const allTagPairs: Record<string, string> = {};
    for (const cand of allCandidates) {
      if (cand.modTags) Object.assign(allTagPairs, cand.modTags);
    }
    const entryKeys = new Set([...(out.i ?? []), ...(ir ?? []), ...out.e, ...(er ?? [])]);
    const entryModTags: Record<string, string> = {};
    for (const key of entryKeys) {
      if (allTagPairs[key]) entryModTags[key] = allTagPairs[key]!;
    }
    if (Object.keys(entryModTags).length) { out.modTags = entryModTags; withTags++; }

    if (variants.length > 1) {
      const builtVars: CompactUniqueVariant[] = [];
      for (let vi = 0; vi < variants.length; vi++) {
        const label = variants[vi]!;
        const opt = parseUniqueTemplate(lines, variants, latestVer, vi + 1);
        if (!opt.e.length) continue;
        const zh = localizeUniqueVariantLabel(label, 0);
        const zhTw = localizeUniqueVariantLabel(label, 1);
        const sameBase = !opt.b || opt.b === out.b;
        const sameImp = sameBase && JSON.stringify(opt.i ?? []) === JSON.stringify(out.i ?? [])
          && JSON.stringify(opt.ir ?? null) === JSON.stringify(ir ?? null);
        const varModTags: Record<string, string> = {};
        if (opt.modTags) {
          for (const [k, v] of Object.entries(opt.modTags)) {
            if (entryModTags[k] !== v) varModTags[k] = v;
          }
        }
        const vObj: CompactUniqueVariant = {
          id: `variant-${vi + 1}`,
          en: label,
          ...(zh ? { zh } : {}),
          ...(zhTw ? { zhTw } : {}),
          variant: vi + 1,
          ...(!sameBase && opt.b ? { b: opt.b } : {}),
          ...(!sameImp && opt.i ? { i: opt.i } : !sameImp && (out.i?.length ?? 0) > 0 ? { i: [] } : {}),
          ...(!sameImp && opt.ir ? { ir: opt.ir } : {}),
          e: opt.e,
          ...(opt.er ? { er: opt.er } : {}),
          ...(Object.keys(varModTags).length ? { modTags: { ...entryModTags, ...varModTags } } : {}),
        };
        builtVars.push(vObj);
      }
      if (builtVars.length > 1) {
        out.variantNames = builtVars.map(v => v.en);
        out.variants = builtVars;
        withVariants++;
        totalVariants += builtVars.length;
      }
    }

    if (versions.length > 1) {
      const legacyVersions: CompactUniqueVariant[] = [];
      for (let vi = 0; vi < versions.length - 1; vi++) {
        const label = versions[vi]!;
        const opt = parseUniqueTemplate(lines, variants, vi + 1);
        if (!opt.e.length) continue;
        const zh = localizeUniqueVariantLabel(label, 0);
        const zhTw = localizeUniqueVariantLabel(label, 1);
        legacyVersions.push({
          id: `version-${vi + 1}`,
          en: label,
          ...(zh ? { zh } : {}),
          ...(zhTw ? { zhTw } : {}),
          ...(opt.b ? { b: opt.b } : { b: out.b }),
          ...(opt.i ? { i: opt.i } : {}),
          ...(opt.ir ? { ir: opt.ir } : {}),
          e: opt.e,
          ...(opt.er ? { er: opt.er } : {}),
          ...(opt.modTags ? { modTags: opt.modTags } : {}),
        });
      }
      if (legacyVersions.length) {
        out.legacyVersions = legacyVersions;
        withLegacy++;
      }
    }

    return out;
  });

  await fs.writeFile(file, JSON.stringify({ game: 'poe1', count: enriched.length, uniques: enriched }));
  console.log('poe1-uniques', JSON.stringify({ count: enriched.length, withIr, withEr, withTags, withVariants, totalVariants, withLegacy }));
}

const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(path.resolve(invokedPath)).href) {
  void (async () => {
    if (process.argv.includes('--uniques')) {
      await enrichPoe1Uniques();
      return;
    }
    const requestedGame = process.argv[process.argv.indexOf('--game') + 1];
    if (process.argv.includes('--special-only') && (requestedGame !== 'poe2' || !process.argv.includes('--mods-only'))) {
      throw new Error('--special-only requires --game poe2 --mods-only');
    }
    if (process.argv.includes('--game') && !['poe1', 'poe2'].includes(requestedGame ?? '')) {
      throw new Error('--game must be poe1 or poe2');
    }
    for (const game of ['poe1', 'poe2'] as const) {
      if (!process.argv.includes('--game') || requestedGame === game) await exportGame(game);
    }
  })();
}
