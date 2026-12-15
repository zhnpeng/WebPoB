/** Offline, deterministic export of upstream PoB equipment bases and crafting tables. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type { GameId, WeaponBaseStats } from '@webpob/core';
import type { CompactBaseItemsPayload } from '../../../packages/data/src/baseItems.js';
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
const wearableTypes = new Set(['Helmet', 'Body Armour', 'Gloves', 'Boots', 'Ring', 'Amulet', 'Belt',
  'Shield', 'Buckler', 'Focus', 'Quiver', 'Wand', 'Staff', 'Quarterstaff', 'Warstaff', 'Bow', 'Crossbow',
  'Spear', 'Sceptre', 'Talisman', 'Flail', 'Trap', 'TrapTool', 'One Handed Mace', 'Two Handed Mace', 'One Handed Axe',
  'Two Handed Axe', 'One Handed Sword', 'Two Handed Sword', 'Thrusting One Handed Sword',
  'One Hand Axe', 'One Hand Sword', 'One Hand Mace', 'Two Hand Axe', 'Two Hand Sword', 'Two Hand Mace',
  'Dagger', 'Rune Dagger', 'Claw']);

// Exact weapon-class aliases avoid offering a two-handed Essence tier on a one-handed base.
function typeTag(type: string): string {
  if (/^(Thrusting )?One Hand(ed)? Sword$/.test(type)) return 'one_hand_sword';
  const handed = type.match(/^(One|Two) Hand(?:ed)? (Sword|Axe|Mace)$/);
  if (handed) return `${handed[1]!.toLowerCase()}_hand_${handed[2]!.toLowerCase()}`;
  if (type === 'Quarterstaff' || type === 'Warstaff') return 'warstaff';
  if (type === 'Rune Dagger') return 'rune_dagger';
  if (type === 'Trap' || type === 'TrapTool') return 'trap';
  return type.toLowerCase().replace(/ /g, '_');
}

const POE2_TRAP_BASE_TWOHAND_FAMILIES = new Set([
  'base:prefix:LocalFireDamage',
  'base:prefix:LocalColdDamage',
  'base:prefix:LocalLightningDamage',
]);

const POE2_TRAP_BASE_ALL_NON_TOP_FAMILIES = new Set([
  'base:suffix:Dexterity',
  'base:suffix:Intelligence',
]);

// Official PoE 2 1.0.0.1 Traps (ItemClass=TrapTool, AbstractTrapTool) are Two-Handed ranged
// martial weapons, matching Crossbow's 2H/ranged Essence tiers without melee-only tiers.
const POE2_TRAP_ESSENCE_TIER_MATCHERS: Readonly<Record<string, (tierId: string) => boolean>> = {
  'essence:prefix:DamageasExtraCold': (id) => id === 'EssenceDamageasExtraCold2H',
  'essence:prefix:DamageasExtraFire': (id) => id === 'EssenceDamageasExtraFire2H',
  'essence:prefix:DamageasExtraLightning': (id) => id === 'EssenceDamageasExtraLightning2H',
  'essence:prefix:DamageasExtraPhysical': (id) => id === 'EssenceDamageasExtraPhysical2H',
  'essence:prefix:LocalColdDamage': (id) => /^LocalAddedColdDamageTwoHand/.test(id),
  'essence:prefix:LocalFireDamage': (id) => /^LocalAddedFireDamageTwoHand/.test(id),
  'essence:prefix:LocalLightningDamage': (id) => /^LocalAddedLightningDamageTwoHand/.test(id),
  'essence:prefix:LocalPhysicalDamage': (id) => /^LocalAddedPhysicalDamageTwoHand/.test(id),
  'essence:prefix:LocalAccuracyRating': () => true,
  'essence:prefix:IncreasedAccuracy': () => true,
  'essence:suffix:EssenceAttackSkillLevel': (id) => id === 'EssenceAttackSkillLevel2H1',
  'essence:suffix:EssenceOnslaughtonKill': () => true,
  'essence:suffix:LocalBaseCriticalStrikeChance': () => true,
  'essence:suffix:LocalIncreasedAttackSpeed': (id) =>
    id === 'LocalIncreasedAttackSpeed4' || id === 'LocalIncreasedAttackSpeed3' || id === 'LocalIncreasedAttackSpeed2',
};

// Official PoE 2 1.0.0.1 GGG datc64 Trap-exclusive base suffixes & Abyss (Domain 28) families.
const POE2_TRAP_EXCLUSIVE_FAMILIES: readonly CraftModFamily[] = [
  {
    id: 'base:suffix:GlobalIncreaseTrapSkillGemLevelWeapon',
    pool: 'base',
    kind: 'suffix',
    group: 'GlobalIncreaseTrapSkillGemLevelWeapon',
    weightKeys: ['trap'],
    modTags: [],
    tiers: [
      { id: 'GlobalTrapSkillGemLevelWeapon5', tier: 1, ilvl: 81, template: '+5 to Level of all Trap Skills', affix: 'of Pyrotechnics' },
      { id: 'GlobalTrapSkillGemLevelWeapon4', tier: 2, ilvl: 55, template: '+4 to Level of all Trap Skills', affix: 'of Detonation' },
      { id: 'GlobalTrapSkillGemLevelWeapon3', tier: 3, ilvl: 36, template: '+3 to Level of all Trap Skills', affix: 'of Sabotage' },
      { id: 'GlobalTrapSkillGemLevelWeapon2', tier: 4, ilvl: 18, template: '+2 to Level of all Trap Skills', affix: 'of Shrapnel' },
    ],
  },
  {
    id: 'base:suffix:TrapCooldownRecoveryWeapon',
    pool: 'base',
    kind: 'suffix',
    group: 'TrapCooldownRecoveryWeapon',
    weightKeys: ['trap'],
    modTags: [],
    tiers: [
      { id: 'TrapCooldownRecoveryWeapon3', tier: 1, ilvl: 80, template: '(32-38)% increased Cooldown Recovery Rate for throwing Traps', affix: 'of Improvisation' },
      { id: 'TrapCooldownRecoveryWeapon2', tier: 2, ilvl: 66, template: '(24-31)% increased Cooldown Recovery Rate for throwing Traps', affix: 'of Recycling' },
      { id: 'TrapCooldownRecoveryWeapon1', tier: 3, ilvl: 42, template: '(15-23)% increased Cooldown Recovery Rate for throwing Traps', affix: 'of Tinkering' },
    ],
  },
  {
    id: 'base:suffix:TrapGlobalLimit',
    pool: 'base',
    kind: 'suffix',
    group: 'TrapGlobalLimit',
    weightKeys: ['trap'],
    modTags: [],
    tiers: [
      { id: 'TrapGlobalLimit2', tier: 1, ilvl: 70, template: '+2 to Trap Limit', affix: 'of Scheming' },
      { id: 'TrapGlobalLimit1', tier: 2, ilvl: 50, template: '+1 to Trap Limit', affix: 'of Preparation' },
    ],
  },
  {
    id: 'abyss:prefix:AdditionalImpaleExtractionSurpassingChance',
    pool: 'abyss',
    kind: 'prefix',
    group: 'AdditionalImpaleExtractionSurpassingChance',
    weightKeys: ['trap'],
    modTags: ['amanamu_mod', 'physical', 'unveiled_mod'],
    tiers: [
      {
        id: 'AbyssModTrapAmanamuPrefixAdditionalImpaleExtractionSurpassingChance',
        tier: 1,
        ilvl: 65,
        template: '(30-50)% Surpassing chance to extract an additional Impale',
        affix: "Amanamu's",
      },
    ],
  },
  {
    id: 'abyss:prefix:AdditionalTrapCooldown',
    pool: 'abyss',
    kind: 'prefix',
    group: 'AdditionalTrapCooldown',
    weightKeys: ['trap'],
    modTags: ['kurgal_mod', 'unveiled_mod'],
    tiers: [
      {
        id: 'AbyssModTrapKurgalPrefixAdditionalTrapCooldown',
        tier: 1,
        ilvl: 65,
        template: 'Skills which Throw Traps have +1 Cooldown Use',
        affix: "Kurgal's",
      },
    ],
  },
  {
    id: 'abyss:prefix:HazardAreaOfEffect',
    pool: 'abyss',
    kind: 'prefix',
    group: 'HazardAreaOfEffect',
    weightKeys: ['trap'],
    modTags: ['kurgal_mod', 'unveiled_mod'],
    tiers: [
      {
        id: 'AbyssModTrapKurgalPrefixHazardAreaOfEffect',
        tier: 1,
        ilvl: 65,
        template: '(10-20)% increased Hazard Area of Effect',
        affix: "Kurgal's",
      },
    ],
  },
  {
    id: 'abyss:prefix:ImpaleEffect',
    pool: 'abyss',
    kind: 'prefix',
    group: 'ImpaleEffect',
    weightKeys: ['trap'],
    modTags: ['amanamu_mod', 'physical', 'unveiled_mod'],
    tiers: [
      {
        id: 'AbyssModTrapAmanamuPrefixImpaleEffect',
        tier: 1,
        ilvl: 65,
        template: '(20-30)% increased Impale Magnitude',
        affix: "Amanamu's",
      },
    ],
  },
  {
    id: 'abyss:prefix:TrapSurpassingRearmChance',
    pool: 'abyss',
    kind: 'prefix',
    group: 'TrapSurpassingRearmChance',
    weightKeys: ['trap'],
    modTags: ['ulaman_mod', 'unveiled_mod'],
    tiers: [
      {
        id: 'AbyssModTrapUlamanPrefixTrapSurpassingRearmChance',
        tier: 1,
        ilvl: 65,
        template: 'Traps have (15-25)% Surpassing Chance to Rearm',
        affix: "Ulaman's",
      },
    ],
  },
  {
    id: 'abyss:suffix:AmbushingSkillCriticalHitChance',
    pool: 'abyss',
    kind: 'suffix',
    group: 'AmbushingSkillCriticalHitChance',
    weightKeys: ['trap'],
    modTags: ['critical', 'ulaman_mod', 'unveiled_mod'],
    tiers: [
      {
        id: 'AbyssModTrapUlamanSuffixAmbushingSkillCriticalHitChance',
        tier: 1,
        ilvl: 65,
        template: '(30-40)% increased Critical Hit chance with Ambushing Skills',
        affix: 'of Ulaman',
      },
    ],
  },
  {
    id: 'abyss:suffix:AmbushingSkillImmobilisationBuildup',
    pool: 'abyss',
    kind: 'suffix',
    group: 'AmbushingSkillImmobilisationBuildup',
    weightKeys: ['trap'],
    modTags: ['amanamu_mod', 'unveiled_mod'],
    tiers: [
      {
        id: 'AbyssModTrapAmanamuSuffixAmbushingSkillImmobilisationBuildup',
        tier: 1,
        ilvl: 65,
        template: '(25-35)% increased Immobilisation Buildup with Ambushing Skills',
        affix: 'of Amanamu',
      },
    ],
  },
  {
    id: 'abyss:suffix:HazardImmobilisationBuildup',
    pool: 'abyss',
    kind: 'suffix',
    group: 'HazardImmobilisationBuildup',
    weightKeys: ['trap'],
    modTags: ['kurgal_mod', 'unveiled_mod'],
    tiers: [
      {
        id: 'AbyssModTrapKurgalSuffixHazardImmobilisationBuildup',
        tier: 1,
        ilvl: 65,
        template: '(20-30)% increased Hazard Immobilisation buildup',
        affix: 'of Kurgal',
      },
    ],
  },
  {
    id: 'abyss:suffix:MaximumImpales',
    pool: 'abyss',
    kind: 'suffix',
    group: 'MaximumImpales',
    weightKeys: ['trap'],
    modTags: ['amanamu_mod', 'physical', 'unveiled_mod'],
    tiers: [
      {
        id: 'AbyssModTrapAmanamuSuffixMaximumImpales',
        tier: 1,
        ilvl: 65,
        template: 'You can apply +(3-5) Maximum Impales on targets',
        affix: 'of Amanamu',
      },
    ],
  },
  {
    id: 'abyss:suffix:TrapCooldownRecoveryRate',
    pool: 'abyss',
    kind: 'suffix',
    group: 'TrapCooldownRecoveryRate',
    weightKeys: ['trap'],
    modTags: ['kurgal_mod', 'unveiled_mod'],
    tiers: [
      {
        id: 'AbyssModTrapKurgalSuffixTrapCooldownRecoveryRate',
        tier: 1,
        ilvl: 65,
        template: '(15-25)% increased Cooldown Recovery Rate for throwing Traps',
        affix: 'of Kurgal',
      },
    ],
  },
  {
    id: 'abyss:suffix:TrapGlobalLimit',
    pool: 'abyss',
    kind: 'suffix',
    group: 'TrapGlobalLimit',
    weightKeys: ['trap'],
    modTags: ['ulaman_mod', 'unveiled_mod'],
    tiers: [
      {
        id: 'AbyssModTrapUlamanSuffixTrapLimit',
        tier: 1,
        ilvl: 65,
        template: '+1 to Trap Limit',
        affix: 'of Ulaman',
      },
    ],
  },
];

/**
 * Applies the official PoE 2 1.0.0.1 Trap crafting affix & Essence overlay onto
 * a PoE 2 CraftModFamily array without altering any non-Trap base's resolved mods.
 */
export function applyPoe2TrapCraftModsOverlay(families: readonly CraftModFamily[]): CraftModFamily[] {
  const exclusiveIds = new Set(POE2_TRAP_EXCLUSIVE_FAMILIES.map((f) => f.id));
  const updated: CraftModFamily[] = families
    .filter((f) => !exclusiveIds.has(f.id))
    .map((family) => {
      if (POE2_TRAP_BASE_TWOHAND_FAMILIES.has(family.id)) {
        const nextWk = sorted([...family.weightKeys, 'trap']);
        return {
          ...family,
          weightKeys: nextWk,
          tiers: family.tiers.map((tier) => {
            if (!/TwoHand/.test(tier.id)) return tier;
            const tierWk = sorted([...(tier.wk ?? family.weightKeys), 'trap']);
            return {
              ...tier,
              ...(JSON.stringify(tierWk) !== JSON.stringify(nextWk) ? { wk: tierWk } : {}),
            };
          }),
        };
      }

      if (POE2_TRAP_BASE_ALL_NON_TOP_FAMILIES.has(family.id)) {
        return {
          ...family,
          weightKeys: sorted([...family.weightKeys, 'trap']),
        };
      }

      if (family.id === 'abyss:prefix:DamagingAilmentEffect') {
        const baseTiers = family.tiers.filter(
          (t) => t.id !== 'AbyssModTrapUlamanPrefixDamagingAilmentMagnitude',
        );
        const nextWk = sorted([...family.weightKeys, 'trap']);
        const mergedTiers: CraftModTier[] = [
          ...baseTiers.map((t) => ({
            ...t,
            wk: sorted([...(t.wk ?? family.weightKeys)].filter((k) => k !== 'trap')),
          })),
          {
            id: 'AbyssModTrapUlamanPrefixDamagingAilmentMagnitude',
            tier: 0,
            ilvl: 65,
            template: '(40-64)% increased Magnitude of Damaging Ailments you inflict',
            affix: "Ulaman's",
            wk: ['trap'],
          },
        ]
          .sort((a, b) => b.ilvl - a.ilvl || a.id.localeCompare(b.id))
          .map((t, idx) => ({ ...t, tier: idx + 1 }));
        return {
          ...family,
          weightKeys: nextWk,
          tiers: mergedTiers,
        };
      }

      const essenceMatcher = POE2_TRAP_ESSENCE_TIER_MATCHERS[family.id];
      if (essenceMatcher) {
        const nextWk = sorted([...family.weightKeys, 'trap']);
        return {
          ...family,
          weightKeys: nextWk,
          tiers: family.tiers.map((tier) => {
            const existingWk = tier.wk ? [...tier.wk] : [...family.weightKeys];
            const tierWk = essenceMatcher(tier.id)
              ? sorted([...existingWk, 'trap'])
              : sorted(existingWk.filter((k) => k !== 'trap'));
            const { wk: _oldWk, ...rest } = tier;
            return JSON.stringify(tierWk) !== JSON.stringify(nextWk)
              ? { ...rest, wk: tierWk }
              : rest;
          }),
        };
      }

      return family;
    });

  updated.push(...POE2_TRAP_EXCLUSIVE_FAMILIES);
  updated.sort((a, b) => a.id.localeCompare(b.id));
  return updated;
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
      if (game === 'poe2' && base.type === 'TrapTool') base.type = 'Trap';
      const name = typeof base.name === 'string' ? base.name : match[1]!.replace(/\\"/g, '"');
      result.set(name, base);
    }
  }
  return result;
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

async function exportGame(game: GameId): Promise<void> {
  const dir = path.join(CACHE_DIR, game === 'poe1' ? 'upstream-pob' : 'upstream-pob2', 'src/Data');
  const bases = await readBases(dir, game);
  const explicit = await readTable(dir, game === 'poe1' ? 'ModExplicit.lua' : 'ModItem.lua');
  const veiled = await readTable(dir, 'ModVeiled.lua');
  const corrupted = await readTable(dir, 'ModCorrupted.lua');
  const essence = await readTable(dir, 'Essence.lua');
  const master = game === 'poe1' ? await readTable(dir, 'ModMaster.lua') : {};
  const allMods = [...Object.values(explicit), ...Object.values(veiled), ...Object.values(corrupted), ...Object.values(master)] as Lua[];
  const referenced = new Set(allMods.flatMap(m => list(m.weightKey)));
  const keepTag = (tag: string) => tag !== 'default' && (!/(?:_basetype$|^demigods$|^not_for_sale$|^atlas_base_type$)/.test(tag) || referenced.has(tag));
  const craftable = (base: Lua) => wearableTypes.has(base.type) && !base.hidden
    && !(game === 'poe1' && base.subType === 'Talisman')
    // Ignore PoB's generic gambling/unique placeholders ("Ring", "Garment",
    // "Random One Hand Sword") which have no actual craftable base stats.
    && Boolean(base.weapon || base.implicit || Object.values(base.armour ?? {}).some(Number) || base.req?.level);
  const equipmentTags = new Set<string>();
  for (const base of bases.values()) {
    if (!wearableTypes.has(base.type)) continue;
    // Upstream PoB2 0.5 traptool.lua predates the 1.0 martial Trap rework and
    // carries obsolete caster-trap weights; applyPoe2TrapCraftModsOverlay below
    // supplies the official PoE 2 1.0.0.1 Trap affix & Essence pools.
    if (game === 'poe2' && base.type === 'Trap') continue;
    for (const tag of Object.keys(base.tags ?? {}).filter(keepTag)) equipmentTags.add(tag);
    equipmentTags.add(typeTag(base.type));
  }
  const baseFile = path.join(OUTPUT_DIR, `${game}-bases.json`);
  const payload = JSON.parse(await fs.readFile(baseFile, 'utf8')) as CompactBaseItemsPayload;
  for (const [name, base] of bases) {
    if (game === 'poe2' && base.type === 'Trap') continue;
    if (!payload.bases[name] && !craftable(base)) continue;
    const existing = payload.bases[name];
    const compact = existing ?? {};
    compact.t = base.type;
    compact.g = sorted([...Object.keys(base.tags ?? {}).filter(keepTag), ...(wearableTypes.has(base.type) ? [typeTag(base.type)] : [])]);
    // Existing statistics and translations remain byte-for-byte equivalent values.
    if (!existing) {
      if (base.implicit) compact.i = base.implicit;
      if (base.armour) compact.a = [base.armour.Armour ?? 0, base.armour.Evasion ?? 0, base.armour.EnergyShield ?? 0, base.armour.BlockChance ?? 0, base.armour.Ward ?? 0];
      if (base.weapon) {
        const weapon = base.weapon;
        const weaponType = (base.type === 'Quarterstaff' ? 'Quarterstaff' : base.type.match(/Sword|Axe|Mace|Bow|Wand|Staff|Dagger|Claw|Crossbow|Talisman/)?.[0] ?? 'Mace') as WeaponBaseStats['weaponType'];
        compact.w = [weapon.PhysicalMin ?? 0, weapon.PhysicalMax ?? 0, weapon.AttackRateBase ?? 1, weapon.CritChanceBase ?? 5, weaponType, base.tags?.twohand ? 1 : 0];
        for (const element of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
          if (weapon[`${element}Min`] || weapon[`${element}Max`]) (compact.we ??= {})[element] = [weapon[`${element}Min`] ?? 0, weapon[`${element}Max`] ?? 0];
        }
      }
    }
    payload.bases[name] = compact;
  }
  payload.bases = Object.fromEntries(Object.entries(payload.bases).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  payload.count = Object.keys(payload.bases).length;
  await fs.writeFile(baseFile, JSON.stringify(payload) + '\n');

  const weights = (mod: Lua, mode: 'normal' | 'influence' = 'normal'): { wk: string[]; ek: string[] }[] => {
    const keys = list(mod.weightKey), values = mod.weightVal ?? [];
    const normalize = (tag: string) => mode === 'influence' ? tag.replace(influence, '') : tag;
    const valid = (tag: string) => (mode === 'influence' ? influence.test(tag) : !influence.test(tag)) && equipmentTags.has(normalize(tag));
    const clauses = new Map<string, { wk: string[]; ek: string[] }>();
    const excluded = new Set<string>();
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      if (key === 'default' && mode === 'normal') {
        // Ordinary PoB1 life tiers use { weapon = 0, default = 1000 }.
        // Materialize the fallback as wearable classes, retaining exclusions.
        if (values[i] > 0) {
          const ek = sorted(excluded);
          const identity = JSON.stringify(ek);
          const clause = clauses.get(identity) ?? { wk: [], ek };
          clause.wk.push(...[...bases.values()].filter(b => wearableTypes.has(b.type)).map(b => typeTag(b.type)));
          clauses.set(identity, clause);
        }
        // "default" always matches, so later weights cannot affect an item.
        break;
      }
      if (values[i] === 0 && equipmentTags.has(normalize(key))) excluded.add(normalize(key));
      if (values[i] > 0 && valid(key)) {
        // Lua weights use the FIRST matching tag. Each positive clause excludes
        // preceding zero tags, rather than globally banning a later zero tag
        // that an earlier positive match may legitimately override.
        const ek = sorted(excluded), identity = JSON.stringify(ek);
        const clause = clauses.get(identity) ?? { wk: [], ek };
        clause.wk.push(normalize(key));
        clauses.set(identity, clause);
      }
    }
    return [...clauses.values()].map(c => ({ wk: sorted(c.wk), ek: c.ek }));
  };
  type Row = { tier: CraftModTier; wk: string[]; ek: string[]; tags: string[] };
  const groups = new Map<string, { pool: CraftModPoolId; kind: CraftModKind; group: string; rows: Row[] }>();
  const add = (id: string, mod: Lua, pool: CraftModPoolId, wk: string[], ek: string[] = [], ilvl = Number(mod.level ?? 1)) => {
    const template = templateOf(mod);
    if (!wk.length || !template) return;
    // PoB gives continuation text a fractional order after the same stat.
    // Fractional orders can also represent independent effects, so check the text.
    const softWraps = template.split('\n').flatMap((line, i) => {
      const order = mod.statOrder?.[i];
      return i > 0 && !Number.isInteger(order) && Math.floor(order) === Math.floor(mod.statOrder?.[i - 1])
        && /^[a-z]/.test(line.trimStart()) ? [i] : [];
    });
    const kind: CraftModKind = /Corrupted/.test(mod.type) ? 'corrupted' : mod.type === 'Prefix' ? 'prefix' : 'suffix';
    const group = String(mod.group ?? id);
    const key = `${pool}:${kind}:${group}:${signature(template)}`;
    const family = groups.get(key) ?? { pool, kind, group, rows: [] };
    family.rows.push({ tier: { id, tier: 0, ilvl, template, ...(softWraps.length ? { softWraps } : {}),
      ...(mod.affix ? { affix: mod.affix } : {}) }, wk: sorted(wk), ek: sorted(ek), tags: list(mod.modTags) });
    groups.set(key, family);
  };
  for (const [id, mod] of Object.entries(explicit) as [string, Lua][]) {
    if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
    const inf = weights(mod, 'influence');
    if (game === 'poe1') for (const { wk, ek } of inf) add(id, mod, 'influence', wk, ek);
    if (/^Essence/i.test(id) || (game === 'poe1' && (/delve/i.test(id) || inf.length))) continue;
    for (const { wk, ek } of weights(mod)) add(id, mod, 'base', wk, ek);
  }
  for (const [id, mod] of Object.entries(veiled) as [string, Lua][]) {
    if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
    if (game === 'poe1') {
      for (const { wk, ek } of weights(mod)) add(id, mod, 'crafted', wk, ek);
    } else if (/^GenesisTree/.test(id) || list(mod.weightKey).includes('breach_desecration')) {
      const keys = list(mod.weightKey), vals = mod.weightVal ?? [];
      const excluded = keys.filter((_, i) => vals[i] === 0);
      const wk = ['amulet', 'ring', 'belt'].filter(k => !excluded.includes(k));
      const namedSlot = id.match(/^GenesisTree(Amulet|Ring|Belt)/)?.[1]?.toLowerCase();
      if (namedSlot && !wk.includes(namedSlot)) throw new Error(`Breach slot disagrees with weights: ${id}`);
      add(id, mod, 'breach', wk);
    } else if (/^AbyssMod/.test(id) || /(?:Ulaman|Amanamu|Kurgal)/.test(mod.affix ?? '')) {
      if (/(jewel|tablet|waystone|map)/i.test(id + list(mod.weightKey).join(' '))) continue;
      for (const { wk, ek } of weights(mod)) add(id, mod, 'abyss', wk, ek);
    }
  }
  for (const [id, mod] of Object.entries(master) as [string, Lua][]) {
    if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
    const wk = Object.keys(mod.types ?? {}).filter(t => mod.types[t]).map(typeTag).filter(t => equipmentTags.has(t));
    add(`Master${id}`, mod, 'crafted', wk);
  }
  const essenceMods = new Map<string, Set<string>>();
  for (const item of Object.values(essence) as Lua[]) {
    for (const [type, id] of Object.entries(item.mods ?? {}) as [string, string][]) {
      const tag = typeTag(type);
      if (!equipmentTags.has(tag) || !explicit[id]) continue;
      const mapped = essenceMods.get(id) ?? new Set<string>();
      mapped.add(tag);
      essenceMods.set(id, mapped);
    }
  }
  // Retain the affix's own required level, not the currency item's level:
  // Hysteria has tierLevel=1 but can guarantee an endgame ordinary affix.
  for (const [id, tags] of essenceMods) add(id, explicit[id], 'essence', [...tags]);
  for (const [id, mod] of Object.entries(corrupted) as [string, Lua][]) {
    if (!['Corrupted', 'SpecialCorrupted'].includes(mod.type)) continue;
    for (const { wk, ek } of weights(mod)) add(id, mod, 'corrupted', wk, ek);
  }
  const families: CraftModFamily[] = [];
  const groupCounts = new Map<string, number>();
  for (const f of groups.values()) {
    const key = `${f.pool}:${f.kind}:${f.group}`;
    groupCounts.set(key, (groupCounts.get(key) ?? 0) + 1);
  }
  for (const [key, f] of groups) {
    f.rows.sort((a, b) => b.tier.ilvl - a.tier.ilvl || primaryValue(b.tier.template) - primaryValue(a.tier.template) || a.tier.id.localeCompare(b.tier.id));
    const seen = new Set<string>();
    const rows = f.rows.filter(r => {
      const identity = JSON.stringify([r.tier.template, r.wk, r.ek]);
      if (seen.has(identity)) return false;
      seen.add(identity); return true;
    });
    const wk = sorted(rows.flatMap(r => r.wk));
    const ek = rows[0]!.ek.filter(k => rows.every(r => r.ek.includes(k)));
    const familyId = `${f.pool}:${f.kind}:${f.group}`;
    families.push({ id: familyId + (groupCounts.get(familyId)! > 1 ? `:${createHash('sha256').update(key).digest('hex').slice(0, 8)}` : ''),
      pool: f.pool, kind: f.kind, group: f.group, weightKeys: wk, ...(ek.length ? { excludeKeys: ek } : {}),
      modTags: sorted(rows.flatMap(r => r.tags)),
      tiers: rows.map((r, i) => ({ ...r.tier, tier: i + 1,
        ...(JSON.stringify(r.wk) !== JSON.stringify(wk) ? { wk: r.wk } : {}),
        ...(JSON.stringify(r.ek) !== JSON.stringify(ek) ? { ek: r.ek } : {}),
      })),
    });
  }
  families.sort((a, b) => a.id.localeCompare(b.id));
  const finalFamilies = game === 'poe2' ? applyPoe2TrapCraftModsOverlay(families) : families;
  await fs.writeFile(path.join(OUTPUT_DIR, `${game}-craft-mods.json`), JSON.stringify({ game, version: game === 'poe1' ? '3_30' : '0_5', families: finalFamilies }) + '\n');
  console.log(game, JSON.stringify(Object.fromEntries(sorted(finalFamilies.map(f => f.pool)).map(pool => [pool, {
    families: finalFamilies.filter(f => f.pool === pool).length,
    tiers: finalFamilies.filter(f => f.pool === pool).reduce((n, f) => n + f.tiers.length, 0),
  }]))));
}

const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(path.resolve(invokedPath)).href) {
  void (async () => {
    for (const game of ['poe1', 'poe2'] as const) await exportGame(game);
  })();
}
