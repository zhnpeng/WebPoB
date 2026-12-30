import type {
  Build, EquipmentSlotId, GemDefinition, GemInstance, Item, ItemGrantedSkillRef, ItemRarity,
  ItemSetSpec, PassiveTreeData, SkillGroup, SkillSetSpec, TreeSpec, WeaponBaseStats, WeaponSetId,
} from '@webpob/core';
import {
  createDefaultConfig, findSpectreCompanionEntry, formatPoe2StatMapToModLines, getAscendancyStartNodeId, getBaseItemStats,
  getGemById, getGemsForGame, getPoe2MetadataIndex, getSelectedPassiveVariantEffect, getTreeForGame,
  getUniquesForGame, lookupUniqueNameByStableId, normalizeAscendancyTreeKey, resolveCanonicalPassiveNodeId,
  POE2_ITEM_TRIGGERED_SKILLS, resolveCharacterDefaultEnemyConfig, resolveGemFromPobRef,
  resolvePassiveNodeForClass, resolvePoe2MetadataBaseName,
} from '@webpob/data';
import { buildItemViaCanonicalPipeline } from '../canonicalItemBuilder.js';
import { POE2_LIMB_INVENTORY_TO_SLOT } from '../characterImporter.js';

export interface MaxrollPoe2PlannerResponse {
  id?: string;
  name?: string;
  class?: string;
  date?: string;
  season?: string | number;
  game?: string;
  data: string | MaxrollPoe2PlannerData;
}

export interface MaxrollPoe2PlannerData {
  profiles?: MaxrollPoe2Profile[];
  items?: Record<string, MaxrollPoe2RawItem>;
  activeProfile?: number;
  globalNotes?: unknown;
  author?: string;
}

export interface MaxrollPoe2Profile {
  id?: string;
  name?: string;
  class?: string;
  ascendancy?: string;
  version?: number | string;
  level?: number;
  equipment?: {
    variants?: Array<{ id?: string; name?: string; items?: Record<string, number | string> }>;
    active?: number;
  };
  skills?: {
    steps?: Array<{
      name?: string;
      skills?: Array<{
        name?: string;
        enabled?: boolean;
        weaponSet?: number | number[] | string | null;
        weaponSets?: number[];
        gems?: Array<{
          id?: string;
          name?: string;
          level?: number;
          quality?: number;
          corrupted?: boolean;
          enabled?: boolean;
          spectre?: string;
          minion?: string;
          skillMinion?: string;
          skillMinionSkill?: number | string;
          monster?: string;
        }>;
      }>;
    }>;
    step?: number;
    active?: number;
  };
  passives?: {
    variants?: MaxrollPoe2PassiveVariant[];
    active?: number;
  };
}

export type MaxrollPoe2HistoryNodeRef =
  | number
  | {
      id: number;
      set?: number;
    };

export type MaxrollPoe2HistoryEntry =
  | MaxrollPoe2HistoryNodeRef
  | {
      add?: MaxrollPoe2HistoryNodeRef[];
      remove?: MaxrollPoe2HistoryNodeRef[];
    };

export interface MaxrollPoe2PassiveVariant {
  name?: string;
  history?: MaxrollPoe2HistoryEntry[];
  attributes?: Record<string, number>;
  jewels?: Record<string, number | string>;
  masteries?: Record<string, string | number>;
  weaponSet1?: number[];
  weaponSet2?: number[];
  weaponSet3?: number[];
  specialisations?: { set1?: number[]; set2?: number[]; set3?: number[] };
  notes?: unknown[];
}

type StatSection =
  | 'implicit'
  | 'explicit'
  | 'enchant'
  | 'crafted'
  | 'fractured'
  | 'rune'
  | 'desecrated'
  | 'mutated';

export interface MaxrollPoe2RawItem {
  base?: string;
  name?: string;
  unique?: string;
  rarity?: string;
  ilvl?: number;
  levelReq?: number;
  quality?: number;
  catalyst?: string;
  catalystQuality?: number;
  flags?: number;
  corrupted?: boolean;
  doubleCorrupted?: boolean;
  twiceCorrupted?: boolean;
  sanctified?: boolean;
  mirrored?: boolean;
  sockets?: Array<string | null>;
  grantedSkills?: Array<string | { name?: string; level?: number; skillId?: string }>;
  properties?: {
    armour?: number; evasion?: number; energyShield?: number; ward?: number; block?: number;
    physicalMin?: number; physicalMax?: number; critChance?: number; attacksPerSecond?: number;
    reloadTime?: number;
    fireMin?: number; fireMax?: number; coldMin?: number; coldMax?: number;
    lightningMin?: number; lightningMax?: number; chaosMin?: number; chaosMax?: number;
    spirit?: number; charmSlots?: number;
    catalyst?: string; catalystQuality?: number;
  };
  stats?: Partial<Record<StatSection, Record<string, number>>>;
  mods?: Partial<Record<StatSection, Record<string, Record<string, number>>>>;
}

export type MaxrollPlannerImportErrorCode =
  | 'MAXROLL_PLANNER_INVALID_URL'
  | 'MAXROLL_PLANNER_NOT_FOUND'
  | 'MAXROLL_PLANNER_HTTP_ERROR'
  | 'MAXROLL_PLANNER_NETWORK_ERROR'
  | 'MAXROLL_PLANNER_INVALID_JSON'
  | 'MAXROLL_PLANNER_INVALID_DATA'
  | 'MAXROLL_PLANNER_UNSUPPORTED_GAME'
  | 'MAXROLL_PLANNER_CATALOG_UNAVAILABLE';

export class MaxrollPlannerImportError extends Error {
  readonly code: MaxrollPlannerImportErrorCode;
  readonly status?: number;

  constructor(code: MaxrollPlannerImportErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'MaxrollPlannerImportError';
    this.code = code;
    this.status = status;
  }
}

export interface MaxrollPoe2PlannerResolvers {
  resolveBaseName?: (metadataPath: string) => string | undefined;
  formatStats?: (
    stats: Record<string, number> | undefined,
    mods?: Record<string, Record<string, number>>,
  ) => string[];
}

export interface MaxrollPoe2PlannerParseOptions {
  plannerId?: string;
  profileIndex?: number;
  resolvers?: MaxrollPoe2PlannerResolvers;
}

export interface MaxrollPoe2PlannerFetchOptions {
  fetchImpl?: typeof fetch;
  ensureTreeVersion?: (treeVersion: string) => Promise<void>;
  resolvers?: MaxrollPoe2PlannerResolvers;
}

const RESERVED_IDS = new Set(['community', 'community-builds', 'new', 'create', 'my-builds', 'guides', 'pob']);
const validId = (id: string): boolean => /^[A-Za-z0-9_-]{4,64}$/.test(id) && !RESERVED_IDS.has(id.toLowerCase());

export function extractMaxrollPoe2PlannerId(input: string): string | null {
  try {
    const url = new URL(input.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase();
    const path = host === 'maxroll.gg' || host === 'www.maxroll.gg'
      ? /^\/poe2\/planner\/([A-Za-z0-9_-]+)\/?$/i
      : host === 'planners.maxroll.gg' ? /^\/profiles\/poe2\/([A-Za-z0-9_-]+)\/?$/i : undefined;
    const id = path?.exec(url.pathname)?.[1];
    return id && validId(id) ? id : null;
  } catch {
    return null;
  }
}

export function isMaxrollPoe2PlannerUrl(input: string): boolean {
  return extractMaxrollPoe2PlannerId(input) !== null;
}

const CLASSES: Record<string, string> = {
  StrFourb: 'Warrior', IntFourb: 'Sorceress', DexFourb: 'Huntress',
  StrDexFourb: 'Mercenary', DexIntFourb: 'Monk', StrIntFourb: 'Druid',
  IntFour: 'Witch', DexFour: 'Ranger', StrDexFour: 'Duelist',
  DexIntFour: 'Shadow', StrFour: 'Marauder', StrIntFour: 'Templar',
};
const ASCENDANCIES: Record<string, string> = {
  Warrior1: 'Titan', Warrior2: 'Warbringer', Warrior3: 'Smith of Kitava',
  Ranger1: 'Deadeye', Ranger3: 'Pathfinder',
  Huntress1: 'Amazon', Huntress2: 'Spirit Walker', Huntress3: 'Ritualist',
  Witch1: 'Infernalist', Witch2: 'Blood Mage', Witch3: 'Lich', Witch3b: 'Abyssal Lich',
  Sorceress1: 'Stormweaver', Sorceress2: 'Chronomancer', Sorceress3: 'Disciple of Varashta',
  Duelist1: 'Master at Arms', Duelist2: 'Knight',
  Mercenary1: 'Tactician', Mercenary2: 'Witchhunter', Mercenary3: 'Gemling Legionnaire',
  Druid1: 'Oracle', Druid2: 'Shaman', Shadow1: 'Assassin', Shadow2: 'Infiltrator',
  Monk1: 'Martial Artist', Monk2: 'Invoker', Monk3: 'Acolyte of Chayula',
};

function canonicalName(raw: string | undefined, names: Record<string, string>): string | undefined {
  const key = raw?.trim().toLowerCase();
  return Object.entries(names).find(([id, name]) => id.toLowerCase() === key || name.toLowerCase() === key)?.[1];
}

function characterClass(profile: MaxrollPoe2Profile, fallback?: string): { classId: string; ascendancyId: string } {
  const ascendancyId = canonicalName(profile.ascendancy, ASCENDANCIES) ?? '';
  const internalAsc = Object.entries(ASCENDANCIES).find(([, name]) => name === ascendancyId)?.[0];
  return {
    classId: canonicalName(profile.class ?? fallback, CLASSES) ?? internalAsc?.replace(/\d+b?$/, '') ?? 'Warrior',
    ascendancyId,
  };
}

const SLOTS: Record<string, EquipmentSlotId> = {
  Weapon: 'Weapon 1', Offhand: 'Weapon 2', Weapon2: 'Weapon 1 Swap', Offhand2: 'Weapon 2 Swap',
  Weapon3: 'Weapon 1 Set 3', Offhand3: 'Weapon 2 Set 3', BodyArmour: 'Body Armour', Helm: 'Helmet',
  Gloves: 'Gloves', Boots: 'Boots', Amulet: 'Amulet', Ring: 'Ring 1', Ring2: 'Ring 2', Ring3: 'Ring 3', Belt: 'Belt',
  AssassinCoin1: "Prospero's Coin 1", AssassinCoin2: "Prospero's Coin 2",
  IncursionArm: 'Arm', IncursionLeg: 'Leg', Arm: 'Arm', Leg: 'Leg',
  ...POE2_LIMB_INVENTORY_TO_SLOT,
  Chakra: 'Chakra' as EquipmentSlotId,
  Graft: 'Graft 1', Graft1: 'Graft 1', Graft2: 'Graft 2',
  Flask1: 'Flask 1', Flask2: 'Flask 2',
  Charm1: 'Charm 1', Charm2: 'Charm 2', Charm3: 'Charm 3',
  Charm4: 'Charm 4', Charm5: 'Charm 5', Charm6: 'Charm 6',
};

function clampIndex(index: number | undefined, length: number): number {
  return Math.max(0, Math.min(length - 1, Number.isFinite(index) ? Math.trunc(index!) : 0));
}

function metadataName(path: string): string {
  const tail = path.split('/').pop() ?? path;
  const rune = /^Rune(Cold|Fire|Lightning|Iron|Body|Mind|Rebirth|Vision|Inspiration|Stone|Storm|Glacial|Desert)$/.exec(tail);
  if (rune) return `${({ Cold: 'Glacial', Fire: 'Desert', Lightning: 'Storm' } as Record<string, string>)[rune[1]!] ?? rune[1]} Rune`;
  return tail.replace(/([a-z])([A-Z])/g, '$1 $2');
}

/** Small offline fallback; the caller can supply the full localized stat catalog. */
function formatCommonStats(stats: Record<string, number> | undefined, mods?: Record<string, Record<string, number>>): string[] {
  const flat = { ...stats };
  for (const group of Object.values(mods ?? {})) {
    for (const [stat, value] of Object.entries(group)) {
      if (!stats || !(stat in stats)) flat[stat] = (flat[stat] ?? 0) + value;
    }
  }
  const labels: Record<string, string> = {
    base_maximum_life: 'maximum Life', base_maximum_mana: 'maximum Mana',
    additional_strength: 'Strength', additional_dexterity: 'Dexterity', additional_intelligence: 'Intelligence',
    base_spirit: 'Spirit', 'base_fire_damage_resistance_%': 'Fire Resistance',
    'base_cold_damage_resistance_%': 'Cold Resistance', 'base_lightning_damage_resistance_%': 'Lightning Resistance',
    'base_chaos_damage_resistance_%': 'Chaos Resistance',
  };
  return Object.entries(flat).flatMap(([stat, value]) => {
    if (!Number.isFinite(value)) return [];
    if (stat.includes('_permyriad')) return formatPoe2StatMapToModLines({ [stat]: value });
    const label = labels[stat];
    if (label) return [`${value >= 0 ? '+' : ''}${value}${stat.endsWith('%') ? '%' : ''} to ${label}`];
    const increased: Record<string, string> = {
      'local_physical_damage_+%': 'Physical Damage', 'physical_damage_+%': 'Physical Damage',
      'local_attack_speed_+%': 'Attack Speed', 'attack_speed_+%': 'Attack Speed',
      'maximum_life_+%': 'maximum Life', 'maximum_mana_+%': 'maximum Mana',
    };
    return increased[stat] ? [`${Math.abs(value)}% ${value < 0 ? 'reduced' : 'increased'} ${increased[stat]}`] : [];
  });
}

// These sections are also encoded in the canonical `modLines` and `rawText`, which drive calculations and PoB XML.
type PlannerItem = Item & {
  enchantMods: string[];
  craftedMods: string[];
  fracturedMods: string[];
  runeMods: string[];
  desecratedMods: string[];
  mutatedMods: string[];
};

// Maxroll can send a visual identity in either name field, with no display name.
// Only supplement the shared stable-ID table with verified identities.
const MAXROLL_UNIQUE_NAMES = new Map([
  ['FourUniqueShieldStrDex1', "Arvil's Wheel"],
  ['FourUniqueOneHandSword1c', 'Greentusk'],
]);

function resolveUniqueId(value?: string): string | undefined {
  const id = value?.trim().split('/').pop()?.replace(/_+$/, '');
  return id && (lookupUniqueNameByStableId(id, 'poe2') ?? MAXROLL_UNIQUE_NAMES.get(id));
}

function convertItem(raw: MaxrollPoe2RawItem, id: string, slot: EquipmentSlotId | 'Any', resolvers?: MaxrollPoe2PlannerResolvers): Item {
  const resolveName = (path: string): string =>
    resolvers?.resolveBaseName?.(path) || resolvePoe2MetadataBaseName(path) || metadataName(path);
  const format = resolvers?.formatStats
    ?? (getPoe2MetadataIndex() ? formatPoe2StatMapToModLines : formatCommonStats);
  const section = (key: StatSection): string[] => format(raw.stats?.[key], raw.mods?.[key]);
  const stableName = resolveUniqueId(raw.unique) || resolveUniqueId(raw.name);
  const isUnique = Boolean(stableName || raw.unique || raw.rarity?.toLowerCase() === 'unique');
  const unique = isUnique
    ? getUniquesForGame('poe2').find(entry => [raw.name, raw.unique].some(name =>
      name && [entry.en, entry.zh, entry.zhTw].some(candidate => candidate?.toLowerCase() === name.toLowerCase())))
      ?? (stableName ? getUniquesForGame('poe2').find(entry => entry.en === stableName) : undefined)
    : undefined;
  const baseName = unique?.b || resolveName(raw.base || raw.name || 'Unknown Item');
  const quality = raw.quality ?? 0;
  const props = raw.properties;
  const localWeaponPrecomputed = Boolean(props && [
    props.physicalMin, props.physicalMax, props.critChance, props.attacksPerSecond,
    props.fireMin, props.fireMax, props.coldMin, props.coldMax,
    props.lightningMin, props.lightningMax, props.chaosMin, props.chaosMax,
  ].some(value => value !== undefined));
  const localArmourPrecomputed = Boolean(props && [
    props.armour, props.evasion, props.energyShield, props.ward, props.block,
  ].some(value => value !== undefined));
  const localStatsPrecomputed = localWeaponPrecomputed || localArmourPrecomputed;
  // The calculation engine applies quality and local mods to uncomputed base stats.
  const base = getBaseItemStats(baseName, localStatsPrecomputed ? quality : 0, 'poe2');
  const enchantMods = section('enchant');
  const craftedMods = section('crafted');
  const fracturedMods = section('fractured');
  const desecratedMods = section('desecrated');
  const mutatedMods = section('mutated');
  const runeMods = section('rune');
  const implicits = section('implicit');
  let explicits = section('explicit');
  let weaponStats = base?.weapon ? { ...base.weapon } : undefined;
  if (localWeaponPrecomputed) {
    const path = raw.base ?? baseName;
    const weaponType: WeaponBaseStats['weaponType'] = /Quarterstaff/i.test(path) ? 'Quarterstaff'
      : /Crossbow/i.test(path) ? 'Crossbow' : /Bow/i.test(path) ? 'Bow' : /Wand/i.test(path) ? 'Wand'
        : /Staff/i.test(path) ? 'Staff' : /Spear/i.test(path) ? 'Spear' : /Trap/i.test(path) ? 'Trap'
          : /Dagger|Kris/i.test(path) ? 'Dagger' : /Claw/i.test(path) ? 'Claw' : /Axe/i.test(path) ? 'Axe'
            : /Flail/i.test(path) ? 'Flail' : /Mace|Sceptre/i.test(path) ? 'Mace' : 'Sword';
    const elementalDamage: NonNullable<WeaponBaseStats['elementalDamage']> = {};
    const affixEle: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', [number, number]>> = {};
    let affixFlatPhysMin = 0;
    let affixFlatPhysMax = 0;
    let affixIncPhys = 0;
    let affixIncAs = 0;
    let affixFlatCrit = 0;
    let affixIncCrit = 0;
    let noQualityPhys = false;
    for (const line of [...implicits, ...explicits, ...enchantMods, ...craftedMods, ...fracturedMods, ...desecratedMods, ...mutatedMods, ...runeMods]) {
      const clean = line.replace(/\{[^}]*\}/g, '').trim();
      if (/^Quality does not increase Physical Damage$/i.test(clean)) { noQualityPhys = true; continue; }
      const mPhysFlat = /^Adds (\d+) to (\d+) Physical Damage$/i.exec(clean);
      if (mPhysFlat) { affixFlatPhysMin += Number(mPhysFlat[1]); affixFlatPhysMax += Number(mPhysFlat[2]); continue; }
      const mPhysInc = /^(\d+(?:\.\d+)?)% (increased|reduced) Physical Damage$/i.exec(clean);
      if (mPhysInc) { affixIncPhys += (mPhysInc[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(mPhysInc[1]); continue; }
      const mAsInc = /^(\d+(?:\.\d+)?)% (increased|reduced) Attack Speed$/i.exec(clean);
      if (mAsInc) { affixIncAs += (mAsInc[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(mAsInc[1]); continue; }
      const mCritFlat = /^\+(\d+(?:\.\d+)?)% to Critical (?:Strike|Hit) Chance$/i.exec(clean);
      if (mCritFlat) { affixFlatCrit += Number(mCritFlat[1]); continue; }
      const mCritInc = /^(\d+(?:\.\d+)?)% (increased|reduced) Critical (?:Strike|Hit) Chance$/i.exec(clean);
      if (mCritInc) { affixIncCrit += (mCritInc[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(mCritInc[1]); continue; }
      const m = /^Adds (\d+) to (\d+) (Fire|Cold|Lightning|Chaos) Damage$/i.exec(clean);
      if (!m) continue;
      const dt = (m[3]![0]!.toUpperCase() + m[3]!.slice(1).toLowerCase()) as 'Fire' | 'Cold' | 'Lightning' | 'Chaos';
      const prev = affixEle[dt];
      affixEle[dt] = [(prev?.[0] ?? 0) + Number(m[1]), (prev?.[1] ?? 0) + Number(m[2])];
    }
    const rawBaseWeapon = getBaseItemStats(baseName, 0, 'poe2')?.weapon;
    if (rawBaseWeapon) {
      const fmtPct = (v: number): string => String(Math.round(v * 100) / 100);
      if (props?.physicalMin !== undefined || props?.physicalMax !== undefined) {
        const qMult = noQualityPhys ? 1 : 1 + Math.max(0, quality) / 100;
        const physFactor = Math.max(0.01, (1 + affixIncPhys / 100) * qMult);
        const targetMin = props?.physicalMin ?? rawBaseWeapon.physicalMin;
        const targetMax = props?.physicalMax ?? rawBaseWeapon.physicalMax;
        const coveredMin = Math.round((rawBaseWeapon.physicalMin + affixFlatPhysMin) * physFactor);
        const coveredMax = Math.round((rawBaseWeapon.physicalMax + affixFlatPhysMax) * physFactor);
        if (targetMin !== coveredMin || targetMax !== coveredMax) {
          const deltaMin = Math.max(0, Math.round(targetMin / physFactor - (rawBaseWeapon.physicalMin + affixFlatPhysMin)));
          const deltaMax = Math.max(0, Math.round(targetMax / physFactor - (rawBaseWeapon.physicalMax + affixFlatPhysMax)));
          if (deltaMin > 0 || deltaMax > 0) {
            explicits.push(`Adds ${deltaMin} to ${deltaMax} Physical Damage`);
          }
        }
      }
      if (props?.critChance !== undefined) {
        const critScale = Math.max(0.01, 1 + affixIncCrit / 100);
        const coveredCrit = Math.round((rawBaseWeapon.critChance + affixFlatCrit) * critScale * 100) / 100;
        if (Math.abs(props.critChance - coveredCrit) >= 0.01) {
          const deltaFlat = Math.round(((props.critChance / critScale) - (rawBaseWeapon.critChance + affixFlatCrit)) * 100) / 100;
          if (deltaFlat > 0) {
            explicits.push(`+${fmtPct(deltaFlat)}% to Critical Hit Chance`);
          } else if (deltaFlat < 0 && rawBaseWeapon.critChance + affixFlatCrit > 0) {
            const targetInc = (props.critChance / (rawBaseWeapon.critChance + affixFlatCrit) - 1) * 100;
            const deltaInc = Math.round((targetInc - affixIncCrit) * 100) / 100;
            if (deltaInc < 0) explicits.push(`${fmtPct(Math.abs(deltaInc))}% reduced Critical Hit Chance`);
          }
        }
      }
      if (props?.attacksPerSecond !== undefined && rawBaseWeapon.attacksPerSecond > 0) {
        const coveredAps = Math.round(rawBaseWeapon.attacksPerSecond * (1 + affixIncAs / 100) * 100) / 100;
        if (Math.abs(props.attacksPerSecond - coveredAps) >= 0.01) {
          const targetIncAs = (props.attacksPerSecond / rawBaseWeapon.attacksPerSecond - 1) * 100;
          const exactDelta = targetIncAs - affixIncAs;
          const intDelta = Math.round(exactDelta);
          const intAps = Math.round(rawBaseWeapon.attacksPerSecond * (1 + (affixIncAs + intDelta) / 100) * 100) / 100;
          const chosenDelta = Math.abs(intAps - props.attacksPerSecond) < 0.005
            ? intDelta : Math.round(exactDelta * 100) / 100;
          if (chosenDelta > 0) {
            explicits.push(`${fmtPct(chosenDelta)}% increased Attack Speed`);
          } else if (chosenDelta < 0) {
            explicits.push(`${fmtPct(Math.abs(chosenDelta))}% reduced Attack Speed`);
          }
        }
      }
    }
    const propEle: Array<['Fire' | 'Cold' | 'Lightning' | 'Chaos', number | undefined, number | undefined]> = [
      ['Fire', props?.fireMin, props?.fireMax],
      ['Cold', props?.coldMin, props?.coldMax],
      ['Lightning', props?.lightningMin, props?.lightningMax],
      ['Chaos', props?.chaosMin, props?.chaosMax],
    ];
    for (const [dt, pMin, pMax] of propEle) {
      const baseRange = weaponStats?.elementalDamage?.[dt];
      const affixRange = affixEle[dt];
      if (pMin !== undefined || pMax !== undefined) {
        const targetMin = pMin ?? 0;
        const targetMax = pMax ?? pMin ?? 0;
        elementalDamage[dt] = [targetMin, targetMax];
        // PoE 2 XML re-import recomputes known bases from base + affixes; preserve property-only elemental damage via an explicit delta line.
        const coveredMin = (baseRange?.[0] ?? 0) + (affixRange?.[0] ?? 0);
        const coveredMax = (baseRange?.[1] ?? 0) + (affixRange?.[1] ?? 0);
        const deltaMin = targetMin - coveredMin;
        const deltaMax = targetMax - coveredMax;
        if (deltaMin > 0 || deltaMax > 0) {
          explicits.push(`Adds ${Math.max(0, deltaMin)} to ${Math.max(0, deltaMax)} ${dt} Damage`);
        }
      } else if (baseRange || affixRange) {
        elementalDamage[dt] = [
          (baseRange?.[0] ?? 0) + (affixRange?.[0] ?? 0),
          (baseRange?.[1] ?? 0) + (affixRange?.[1] ?? 0),
        ];
      }
    }
    weaponStats = {
      physicalMin: props?.physicalMin ?? weaponStats?.physicalMin ?? 0,
      physicalMax: props?.physicalMax ?? weaponStats?.physicalMax ?? 0,
      critChance: props?.critChance ?? weaponStats?.critChance ?? 5,
      attacksPerSecond: props?.attacksPerSecond ?? weaponStats?.attacksPerSecond ?? 1,
      weaponType: weaponStats?.weaponType ?? weaponType,
      twoHanded: weaponStats?.twoHanded ?? /TwoHand|Quarterstaff|Crossbow|Bow|Staff|Talisman/i.test(path),
      ...(props?.reloadTime !== undefined
        ? { reloadTime: props.reloadTime }
        : weaponStats?.reloadTime !== undefined
          ? { reloadTime: weaponStats.reloadTime }
          : {}),
      ...(Object.keys(elementalDamage).length > 0 ? { elementalDamage } : {}),
    };
  }
  const armourStats = { ...base?.armour };
  if (props?.armour !== undefined) armourStats.armour = props.armour;
  if (props?.evasion !== undefined) armourStats.evasion = props.evasion;
  if (props?.energyShield !== undefined) armourStats.energyShield = props.energyShield;
  if (props?.ward !== undefined) armourStats.ward = props.ward;
  if (props?.block !== undefined) armourStats.blockChance = props.block;
  // A Spirit property is a final local value; strip local Spirit mods so Sceptre base Spirit
  // is never double-counted, and let `canonicalItemBuilder` emit `Spirit: <N>` + reconcile cleanly.
  const spiritBase = props?.spirit !== undefined && Number.isFinite(props.spirit) && props.spirit > 0
    ? Math.round(props.spirit)
    : undefined;
  if (spiritBase !== undefined) {
    const isSpirit = (line: string): boolean => /(?:to Spirit|(?:increased|reduced) Spirit)$/i.test(line);
    explicits = explicits.filter(line => !isSpirit(line));
    for (const lines of [implicits, enchantMods, craftedMods, fracturedMods, desecratedMods, mutatedMods, runeMods]) {
      for (let i = lines.length - 1; i >= 0; i--) if (isSpirit(lines[i]!)) lines.splice(i, 1);
    }
  }
  const rawSockets = Array.isArray(raw.sockets) ? raw.sockets : [];
  const runes = rawSockets
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    .map(resolveName);
  const sockets = rawSockets.length ? Array(rawSockets.length).fill('S').join(' ') : undefined;
  const rarity: ItemRarity = isUnique ? 'UNIQUE'
    : raw.rarity?.toLowerCase() === 'rare' ? 'RARE' : raw.rarity?.toLowerCase() === 'magic' ? 'MAGIC' : 'NORMAL';
  const catalyst = raw.catalyst ?? props?.catalyst;
  const catalystQuality = raw.catalystQuality ?? props?.catalystQuality;
  const itemLevel = typeof raw.ilvl === 'number' && Number.isFinite(raw.ilvl) && raw.ilvl > 0
    ? Math.trunc(raw.ilvl)
    : undefined;
  const levelReq = typeof raw.levelReq === 'number' && Number.isFinite(raw.levelReq) && raw.levelReq > 0
    ? Math.trunc(raw.levelReq)
    : undefined;
  const doubleCorrupted = Boolean(raw.doubleCorrupted || raw.twiceCorrupted);
  const corrupted = Boolean(raw.corrupted || doubleCorrupted || unique?.corrupted);
  const sanctified = Boolean(raw.sanctified);
  const mirrored = Boolean(raw.mirrored);
  const charmSlots = props?.charmSlots !== undefined && Number.isFinite(props.charmSlots) && props.charmSlots > 0
    ? Math.round(props.charmSlots)
    : undefined;
  const grantedSkills: ItemGrantedSkillRef[] = [];
  for (const gs of raw.grantedSkills ?? []) {
    if (typeof gs === 'string' && gs.trim()) {
      const m = gs.trim().match(/^(?:Grants\s+Skill:\s*)?(?:Level\s+(\d+)\s+)?(.+)$/i);
      if (m?.[2]) grantedSkills.push({ name: m[2].trim(), level: m[1] ? Number(m[1]) : 20 });
    } else if (gs && typeof gs === 'object' && typeof gs.name === 'string' && gs.name.trim()) {
      grantedSkills.push({
        name: gs.name.trim(),
        level: typeof gs.level === 'number' && Number.isFinite(gs.level) ? Math.trunc(gs.level) : 20,
        ...(gs.skillId ? { skillId: gs.skillId } : {}),
      });
    }
  }

  const built = buildItemViaCanonicalPipeline({
    game: 'poe2',
    id,
    rarity,
    name: unique?.en || stableName || raw.name || raw.unique || baseName,
    ...(unique?.zh ? { nameZh: unique.zh } : {}),
    ...(unique?.zhTw ? { nameZhTw: unique.zhTw } : {}),
    baseName,
    slotType: slot,
    quality,
    ...(catalyst ? { catalyst } : {}),
    ...(catalystQuality !== undefined && catalystQuality > 0 ? { catalystQuality } : {}),
    ...(itemLevel !== undefined ? { itemLevel } : {}),
    ...(levelReq !== undefined ? { levelReq } : {}),
    ...(rawSockets.length ? { sockets, runes, socketCount: rawSockets.length, filledSocketCount: runes.length } : {}),
    ...(corrupted ? { corrupted: true } : {}),
    ...(doubleCorrupted ? { doubleCorrupted: true } : {}),
    ...(sanctified ? { sanctified: true } : {}),
    ...(mirrored ? { mirrored: true } : {}),
    ...(spiritBase !== undefined ? { spiritBase } : {}),
    ...(charmSlots !== undefined ? { charmSlots } : {}),
    ...(grantedSkills.length > 0 ? { grantedSkills } : {}),
    enchantMods,
    runeMods,
    implicitMods: implicits,
    fracturedMods,
    desecratedMods,
    mutatedMods,
    explicitMods: explicits,
    craftedMods,
    ...(weaponStats ? { weaponStats } : {}),
    ...(Object.keys(armourStats).length ? { armourStats } : {}),
    localStatsPrecomputed,
  });

  const item: PlannerItem = {
    ...built,
    enchantMods,
    craftedMods,
    fracturedMods,
    runeMods,
    desecratedMods,
    mutatedMods,
  };
  return item;
}

function convertTree(variant: MaxrollPoe2PassiveVariant, title: string, tree: PassiveTreeData,
  classId: string, ascendancyId: string, resolveItem: (id: number | string, slot: EquipmentSlotId | 'Any') => string | undefined): TreeSpec {
  const isValidNodeId = (id: unknown): id is number =>
    typeof id === 'number' && Number.isInteger(id) && id >= 0 && (!tree.isOfficialFull || Boolean(tree.nodes[id]));
  const validNodes = (ids: number[]): number[] => [...new Set(ids.filter(isValidNodeId))];

  const sharedSet = new Set<number>();
  const ws1Set = new Set<number>();
  const ws2Set = new Set<number>();
  const ws3Set = new Set<number>();
  const orderList: number[] = [];

  const removeFromOrder = (id: number) => {
    const idx = orderList.indexOf(id);
    if (idx !== -1) orderList.splice(idx, 1);
  };
  const appendToOrder = (id: number) => {
    if (!orderList.includes(id)) orderList.push(id);
  };
  const applyRemove = (ref: MaxrollPoe2HistoryNodeRef) => {
    if (typeof ref === 'number') {
      sharedSet.delete(ref);
      ws1Set.delete(ref);
      ws2Set.delete(ref);
      ws3Set.delete(ref);
      removeFromOrder(ref);
      return;
    }
    if (!ref || typeof ref !== 'object' || typeof ref.id !== 'number') return;
    if (ref.set === 1) ws1Set.delete(ref.id);
    else if (ref.set === 2) ws2Set.delete(ref.id);
    else if (ref.set === 3) ws3Set.delete(ref.id);
    else {
      sharedSet.delete(ref.id);
      ws1Set.delete(ref.id);
      ws2Set.delete(ref.id);
      ws3Set.delete(ref.id);
    }
    if (!sharedSet.has(ref.id) && !ws1Set.has(ref.id) && !ws2Set.has(ref.id) && !ws3Set.has(ref.id)) {
      removeFromOrder(ref.id);
    }
  };
  const applyAdd = (ref: MaxrollPoe2HistoryNodeRef) => {
    if (typeof ref === 'number') {
      if (!isValidNodeId(ref)) return;
      ws1Set.delete(ref);
      ws2Set.delete(ref);
      ws3Set.delete(ref);
      sharedSet.add(ref);
      appendToOrder(ref);
      return;
    }
    if (!ref || typeof ref !== 'object' || !isValidNodeId(ref.id)) return;
    if (ref.set === 1) {
      sharedSet.delete(ref.id);
      ws2Set.delete(ref.id);
      ws3Set.delete(ref.id);
      ws1Set.add(ref.id);
    } else if (ref.set === 2) {
      sharedSet.delete(ref.id);
      ws1Set.delete(ref.id);
      ws3Set.delete(ref.id);
      ws2Set.add(ref.id);
    } else if (ref.set === 3) {
      sharedSet.delete(ref.id);
      ws1Set.delete(ref.id);
      ws2Set.delete(ref.id);
      ws3Set.add(ref.id);
    } else {
      ws1Set.delete(ref.id);
      ws2Set.delete(ref.id);
      ws3Set.delete(ref.id);
      sharedSet.add(ref.id);
    }
    appendToOrder(ref.id);
  };

  for (const entry of variant.history ?? []) {
    if (typeof entry === 'number') {
      applyAdd(entry);
    } else if (entry && typeof entry === 'object') {
      if ('id' in entry && typeof entry.id === 'number') {
        applyAdd(entry);
      }
      if ('remove' in entry && Array.isArray(entry.remove)) {
        for (const removed of entry.remove) applyRemove(removed);
      }
      if ('add' in entry && Array.isArray(entry.add)) {
        for (const added of entry.add) applyAdd(added);
      }
    }
  }

  for (const id of validNodes([...(variant.weaponSet1 ?? []), ...(variant.specialisations?.set1 ?? [])])) {
    sharedSet.delete(id);
    ws1Set.add(id);
  }
  for (const id of validNodes([...(variant.weaponSet2 ?? []), ...(variant.specialisations?.set2 ?? [])])) {
    sharedSet.delete(id);
    ws2Set.add(id);
  }
  for (const id of validNodes([...(variant.weaponSet3 ?? []), ...(variant.specialisations?.set3 ?? [])])) {
    sharedSet.delete(id);
    ws3Set.add(id);
  }

  const ws1 = [...ws1Set];
  const ws2 = [...ws2Set];
  const ws3 = [...ws3Set];
  const all = new Set([...sharedSet, ...ws1, ...ws2, ...ws3]);
  const start = tree.classStartNodeIds[classId];
  const ascStart = getAscendancyStartNodeId(tree, ascendancyId);
  if (start !== undefined && (!tree.isOfficialFull || tree.nodes[start])) all.add(start);
  if ([...all].some(id => tree.nodes[id]?.ascendancyId)) {
    if (ascStart !== undefined) all.add(ascStart);
  }
  const exclusive = new Set([...ws1, ...ws2, ...ws3]);
  const attributeOverrides: NonNullable<TreeSpec['attributeOverrides']> = {};
  for (const [key, value] of Object.entries(variant.attributes ?? {})) {
    const id = Number(key);
    const node = tree.nodes[id];
    const attribute = (['str', 'dex', 'int'] as const)[value];
    if (all.has(id) && node && attribute && (node.name.en === 'Attribute' || node.stats.some(stat => /any Attribute/i.test(stat)))) {
      attributeOverrides[id] = attribute;
    }
  }
  const socketedJewels: Record<number, string> = {};
  for (const [key, ref] of Object.entries(variant.jewels ?? {})) {
    const id = Number(key);
    if (!all.has(id)) continue;
    const item = resolveItem(ref, 'Any');
    if (item) socketedJewels[id] = item;
  }
  const masteryEffects: Record<number, string> = {};
  for (const [key, value] of Object.entries(variant.masteries ?? {})) {
    if (all.has(Number(key))) masteryEffects[Number(key)] = String(value);
  }
  const finalOrder = orderList.filter(id => all.has(id));
  return {
    title, treeVersion: tree.version,
    allocatedNodeIds: [...all].filter(id => !exclusive.has(id)),
    weaponSet1NodeIds: ws1, weaponSet2NodeIds: ws2, weaponSet3NodeIds: ws3,
    allocationOrder: finalOrder.filter(id => tree.nodes[id]?.kind !== 'start' && id !== start && !tree.nodes[id]?.ascendancyId),
    ascendancyAllocationOrder: finalOrder.filter(id => tree.nodes[id]?.ascendancyId && tree.nodes[id]?.kind !== 'start' && id !== ascStart),
    masteryEffects, attributeOverrides, socketedJewels,
  };
}

function gemLookup(): Map<string, GemDefinition> {
  const lookup = new Map<string, GemDefinition>();
  for (const gem of [...getGemsForGame('poe2'), ...POE2_ITEM_TRIGGERED_SKILLS]) {
    for (const id of [gem.id, gem.gameId, gem.grantedEffectId, ...(gem.altIds ?? [])]) {
      if (!id) continue;
      const key = id.toLowerCase();
      for (const alias of [key, key.slice(key.lastIndexOf('/') + 1)]) {
        if (!gem.internalOnly || !lookup.has(alias)) lookup.set(alias, gem);
      }
    }
  }
  const parry = lookup.get('poe2_parry');
  if (parry) lookup.set('skillgemparrysword', parry);
  const swordSlash = lookup.get('poe2_swordslash');
  if (swordSlash) lookup.set('skillgemplayerdefault2hsword', swordSlash);
  const axeSlash = lookup.get('poe2_axeslash');
  if (axeSlash) lookup.set('skillgemplayerdefault2haxe', axeSlash);
  return lookup;
}

interface AscendancyGrantedSkill {
  gem: GemDefinition;
  level: number;
  source: string;
  weaponSets: WeaponSetId[];
}

function parseAscendancyGrantLine(rawLine: string): { skillName: string; level: number } | null {
  const line = rawLine
    .replace(/^\{[^}]+\}\s*/g, '')
    .replace(/\{[^}]+\}/g, '')
    .replace(/<underline>\{([^}]+)\}/g, '$1')
    .replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')
    .trim()
    .replace(/^(Grants\s+Skill:\s*Level\s+)\(\d+-(\d+)\)/i, '$1$2');
  if (!line) return null;
  const withLevel = /^Grants\s+Skill:\s*Level\s+(\d+)\s+(.+)$/i.exec(line)
    ?? /^Grants\s+Level\s+(\d+)\s+(.+?)\s+Skill$/i.exec(line);
  if (withLevel) {
    return { level: Math.min(40, Math.max(1, Number(withLevel[1]) || 20)), skillName: withLevel[2]!.trim() };
  }
  const noLevel = /^Grants\s+Skill:\s*(.+)$/i.exec(line);
  if (!noLevel) return null;
  const rest = noLevel[1]!.trim();
  const lvPrefix = /^Level\s+(\d+)\s+(.+)$/i.exec(rest);
  if (lvPrefix) {
    return { level: Math.min(40, Math.max(1, Number(lvPrefix[1]) || 20)), skillName: lvPrefix[2]!.trim() };
  }
  return { level: 20, skillName: rest };
}

function collectAscendancyGrantedSkills(
  spec: TreeSpec,
  tree: PassiveTreeData,
  classId: string,
  ascendancyId: string,
): AscendancyGrantedSkill[] {
  const canon = (id: number) => resolveCanonicalPassiveNodeId(tree, id);
  const sharedSet = new Set(spec.allocatedNodeIds.map(canon));
  const ws1Set = new Set(spec.weaponSet1NodeIds.map(canon));
  const ws2Set = new Set(spec.weaponSet2NodeIds.map(canon));
  const ws3Set = new Set((spec.weaponSet3NodeIds ?? []).map(canon));
  const allNodeIds = new Set<number>([...sharedSet, ...ws1Set, ...ws2Set, ...ws3Set]);
  const expectedAscKey = ascendancyId ? normalizeAscendancyTreeKey(ascendancyId) : '';
  const out: AscendancyGrantedSkill[] = [];
  const seen = new Set<string>();
  const poe2Gems = getGemsForGame('poe2');

  for (const nodeId of allNodeIds) {
    const baseNode = tree.nodes[nodeId];
    if (!baseNode) continue;
    const node = resolvePassiveNodeForClass(baseNode, 'poe2', classId, ascendancyId);
    if (!node.ascendancyId) continue;
    if (expectedAscKey && normalizeAscendancyTreeKey(node.ascendancyId) !== expectedAscKey) continue;
    const selectedVariant = node.variantEffects?.length
      ? getSelectedPassiveVariantEffect(node, spec.masteryEffects?.[nodeId])
      : undefined;
    if (node.variantEffects?.length && !selectedVariant) continue;
    const stats = selectedVariant?.stats ?? node.stats;
    if (!stats?.length) continue;

    const weaponSets: WeaponSetId[] = sharedSet.has(nodeId)
      ? [1, 2, 3]
      : ([
          ...(ws1Set.has(nodeId) ? [1 as const] : []),
          ...(ws2Set.has(nodeId) ? [2 as const] : []),
          ...(ws3Set.has(nodeId) ? [3 as const] : []),
        ]);
    if (!weaponSets.length) continue;

    const source = `Ascendancy:${node.name.en}`;
    for (const stat of stats) {
      for (const rawLine of stat.split(/\r?\n/)) {
        const parsed = parseAscendancyGrantLine(rawLine);
        if (!parsed) continue;
        const lower = parsed.skillName.toLowerCase();
        const direct = resolveGemFromPobRef('poe2', { nameSpec: parsed.skillName });
        const gem = (direct && direct.category !== 'support' ? direct : undefined)
          ?? poe2Gems.find(
            (g) => g.category !== 'support' && (
              g.name.en.trim().toLowerCase() === lower
              || g.id.toLowerCase() === `poe2_${lower.replace(/[^a-z0-9]+/g, '')}`
            ),
          );
        if (!gem) continue;
        const key = `${source.toLowerCase()}::${gem.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ gem, level: parsed.level, source, weaponSets });
      }
    }
  }
  return out;
}

const MAXROLL_SPECTRE_PREFIX_RE = /^(?:spectre|灵体|靈體|幽魂)\s*[：:]\s*(.+)$/i;
const MAXROLL_COMPANION_PREFIX_RE = /^(?:companion|伙伴|夥伴|伴侣|伴侶|盟友)\s*[：:]\s*(.+)$/i;

function extractMaxrollPrefixedMonster(raw?: string): { kind: 'spectre' | 'companion'; monster: string; title: string } | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  const mSpec = trimmed.match(MAXROLL_SPECTRE_PREFIX_RE);
  if (mSpec?.[1]) return { kind: 'spectre', monster: mSpec[1].trim(), title: trimmed };
  const mComp = trimmed.match(MAXROLL_COMPANION_PREFIX_RE);
  if (mComp?.[1]) return { kind: 'companion', monster: mComp[1].trim(), title: trimmed };
  return undefined;
}

function skillWeaponSets(value: unknown): WeaponSetId[] {
  const all: WeaponSetId[] = [1, 2, 3];
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^0b[01]{1,3}$/i.test(text) && Number(text)) return all.filter(id => Number(text) & (1 << (id - 1)));
    if (/^[1-3](?:\s*,\s*[1-3])+$/.test(text)) value = text.split(',').map(Number);
    else if (/^[1-7]$/.test(text)) value = Number(text);
  }
  if (Array.isArray(value)) {
    return value.length && value.every(id => all.includes(id)) ? all.filter(id => value.includes(id)) : all;
  }
  // Maxroll's scalar 3 selects the third set. Only 4–7 unambiguously encode masks.
  if (value === 1 || value === 2 || value === 3) return [value];
  if (typeof value === 'number' && Number.isInteger(value) && value >= 4 && value <= 7) {
    return all.filter(id => value & (1 << (id - 1)));
  }
  return all;
}

function matchSkillNameInTitle(def: GemDefinition | undefined, title: string | undefined): number {
  if (!def || !title) return 0;
  let matchedLength = 0;
  for (const name of [def.name.en, def.name.zh, def.name.zhTw]) {
    const trimmed = name?.trim();
    if (!trimmed || trimmed.length < (/\p{Script=Han}/u.test(trimmed) ? 2 : 3)) continue;
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const leading = /^\p{Script=Han}/u.test(trimmed) ? '' : '(?<![\\p{L}\\p{M}\\p{N}_])';
    const trailing = /\p{Script=Han}$/u.test(trimmed) ? '' : '(?![\\p{L}\\p{M}\\p{N}_])';
    if (new RegExp(leading + escaped + trailing, 'iu').test(title)) {
      matchedLength = Math.max(matchedLength, trimmed.length);
    }
  }
  return matchedLength;
}

function convertSkills(step: NonNullable<NonNullable<MaxrollPoe2Profile['skills']>['steps']>[number],
  prefix: string, lookup: Map<string, GemDefinition>,
  ascendancyGrants: AscendancyGrantedSkill[],
  titleHints?: { stepTitle?: string; profileTitle?: string; plannerTitle?: string },
): { skills: SkillGroup[]; mainSkillGroupId: string } {
  const skills: SkillGroup[] = [];
  const definitionFor = (gem: GemInstance) => lookup.get(gem.gemId.toLowerCase()) ?? getGemById('poe2', gem.gemId);
  for (const [index, raw] of (step.skills ?? []).entries()) {
    const gems: GemInstance[] = [];
    for (const [gemIndex, gem] of (raw.gems ?? []).entries()) {
      const key = gem.id?.trim().toLowerCase();
      const prefixedFromId = extractMaxrollPrefixedMonster(gem.id);
      const prefixedFromName = extractMaxrollPrefixedMonster(gem.name);
      const prefixed = prefixedFromId ?? prefixedFromName;
      let def = key ? lookup.get(key) ?? lookup.get(key.split('/').pop()!) ?? getGemById('poe2', key) : undefined;
      if (!def && prefixed) {
        def = lookup.get(prefixed.kind === 'companion' ? 'poe2_summonbeast' : 'poe2_summonspectre');
      }
      if (!def) continue;
      const isSpectreOrBeastGem =
        def.id === 'poe2_summonspectre' ||
        def.id === 'poe2_bindspectre' ||
        def.id === 'poe2_summonbeast' ||
        def.id === 'poe2_tamebeast';
      let skillMinion: string | undefined;
      let skillMinionSkill: number | undefined;
      let nameSpec: string | undefined;
      if (isSpectreOrBeastGem) {
        const prefixedFromGroup = extractMaxrollPrefixedMonster(raw.name);
        const rawMonsterRef =
          gem.skillMinion?.trim() ||
          gem.spectre?.trim() ||
          gem.minion?.trim() ||
          gem.monster?.trim() ||
          prefixed?.monster ||
          prefixedFromGroup?.monster;
        if (rawMonsterRef) {
          const entry = findSpectreCompanionEntry('poe2', rawMonsterRef, rawMonsterRef);
          if (entry) {
            skillMinion = entry.id;
          } else if (/^Metadata\/Monsters\//i.test(rawMonsterRef)) {
            skillMinion = rawMonsterRef;
          }
        }
        const rawSkillIdx =
          typeof gem.skillMinionSkill === 'number'
            ? gem.skillMinionSkill
            : typeof gem.skillMinionSkill === 'string' && gem.skillMinionSkill.trim()
              ? Number(gem.skillMinionSkill)
              : undefined;
        skillMinionSkill =
          rawSkillIdx !== undefined && Number.isFinite(rawSkillIdx) && rawSkillIdx >= 1
            ? Math.trunc(rawSkillIdx)
            : undefined;
        nameSpec =
          prefixed?.title ??
          (!skillMinion && rawMonsterRef
            ? `${def.id === 'poe2_summonbeast' || def.id === 'poe2_tamebeast' ? 'Companion' : 'Spectre'}: ${rawMonsterRef}`
            : undefined);
      }
      gems.push({
        instanceId: `${prefix}_${index}_${gemIndex}`, gemId: def.id,
        level: gem.level ?? 1, quality: gem.quality ?? 0, enabled: gem.enabled !== false,
        ...(gem.corrupted !== undefined ? { corrupted: gem.corrupted } : {}),
        ...(skillMinion ? { skillMinion } : {}),
        ...(skillMinionSkill !== undefined ? { skillMinionSkill } : {}),
        ...(nameSpec ? { nameSpec } : {}),
      });
    }
    if (!gems.length) continue;
    const definitions = gems.map(definitionFor);
    const titleGem = definitions.find(def => def?.category === 'active') ?? definitions[0];
    skills.push({
      id: `${prefix}_${index}`, label: raw.name || titleGem?.name.en || 'Skill',
      enabled: raw.enabled !== false, weaponSets: skillWeaponSets(raw.weaponSets ?? raw.weaponSet), gems,
    });
  }
  const existingGemIds = new Set(skills.flatMap(group => group.gems.map(gem => gem.gemId)));
  for (const [grantIndex, grant] of ascendancyGrants.entries()) {
    if (existingGemIds.has(grant.gem.id)) continue;
    existingGemIds.add(grant.gem.id);
    skills.push({
      id: `sg_grant_${prefix}_${grantIndex}`,
      label: grant.gem.name.en,
      enabled: true,
      source: grant.source,
      weaponSets: grant.weaponSets,
      gems: [{
        instanceId: `g_grant_${prefix}_${grantIndex}`,
        gemId: grant.gem.id,
        level: grant.level,
        quality: 0,
        enabled: true,
        fromItem: true,
      }],
    });
  }
  const score = (group: SkillGroup, enabledGems: Array<GemDefinition | undefined>, def: GemDefinition | undefined): number => {
    if (!group.enabled) return -1;
    if (!def) return 0;
    const itemTriggered = def.uniqueTriggered || def.internalOnly || Boolean(def.skillData?.fromItem)
      || (def.color === 'white' && def.uncutTier == null && def.tags.some(tag => tag.toLowerCase() === 'trigger'));
    const utility = def.isAuraOrBuff || group.id.startsWith('sg_grant_')
      || itemTriggered
      || /Aura|Herald|Banner|Warcry|Parry|Companion/i.test([def.name.en, def.gemType, ...def.tags].join(' '));
    return utility ? 1 : 10 + enabledGems.filter(gem => gem?.category === 'support').length;
  };
  const ranked = skills.map(group => {
    const enabledGems = group.gems.filter(gem => gem.enabled).map(definitionFor);
    const primary = enabledGems.find(gem => gem?.category === 'active');
    const stepMatch = matchSkillNameInTitle(primary, titleHints?.stepTitle);
    const profileMatch = matchSkillNameInTitle(primary, titleHints?.profileTitle);
    const plannerMatch = matchSkillNameInTitle(primary, titleHints?.plannerTitle);
    return { group, score: score(group, enabledGems, primary), stepMatch, profileMatch, plannerMatch };
  });
  const best = ranked.sort(
    (a, b) =>
      b.score - a.score
      || b.stepMatch - a.stepMatch
      || b.profileMatch - a.profileMatch
      || b.plannerMatch - a.plannerMatch,
  )[0]?.group;
  return { skills, mainSkillGroupId: best?.id ?? '' };
}

/** Strip Maxroll's internal embed anchor markers (e.g. "Endgame{6}" -> "Endgame"). */
function cleanMaxrollLabel(label: string | undefined): string {
  return (label ?? '').replace(/\s*\{\d+\}/g, '').trim();
}

export function resolveMaxrollPoe2TreeVersion(
  response: Pick<MaxrollPoe2PlannerResponse, 'season'>,
  profile?: { version?: number | string },
): string | undefined {
  return Number(response?.season) === 404 || Number(profile?.version) === 404 ? '0_5' : undefined;
}

function readMaxrollPlanner(raw: MaxrollPoe2PlannerResponse | MaxrollPoe2PlannerData, profileIndex?: number) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new MaxrollPlannerImportError('MAXROLL_PLANNER_INVALID_DATA', 'Invalid Maxroll PoE 2 planner JSON.');
  }
  const response = 'data' in raw ? raw : undefined;
  if (response?.game && response.game.toLowerCase() !== 'poe2') {
    throw new MaxrollPlannerImportError('MAXROLL_PLANNER_UNSUPPORTED_GAME', 'Maxroll planner is not for PoE 2.');
  }
  let data: MaxrollPoe2PlannerData;
  try {
    data = response ? (typeof response.data === 'string' ? JSON.parse(response.data) : response.data) : raw as MaxrollPoe2PlannerData;
  } catch {
    throw new MaxrollPlannerImportError('MAXROLL_PLANNER_INVALID_JSON', 'Invalid JSON in Maxroll PoE 2 planner data.');
  }
  if (!data || !Array.isArray(data.profiles) || !data.profiles.length || data.profiles.some(profile => !profile || typeof profile !== 'object')) {
    throw new MaxrollPlannerImportError('MAXROLL_PLANNER_INVALID_DATA', 'Maxroll PoE 2 planner contains no valid profiles.');
  }
  const activeProfile = clampIndex(profileIndex ?? data.activeProfile, data.profiles.length);
  const profile = data.profiles[activeProfile]!;
  const targetTreeVersion = resolveMaxrollPoe2TreeVersion(response ?? {}, profile);
  return { response, data, profiles: data.profiles, activeProfile, profile, targetTreeVersion };
}

export function parseMaxrollPoe2Planner(
  raw: MaxrollPoe2PlannerResponse | MaxrollPoe2PlannerData,
  options?: MaxrollPoe2PlannerParseOptions,
): Build {
  return convertMaxrollPlanner(readMaxrollPlanner(raw, options?.profileIndex), options);
}

function convertMaxrollPlanner(
  { response, data, profiles, activeProfile, profile, targetTreeVersion }: ReturnType<typeof readMaxrollPlanner>,
  options?: MaxrollPoe2PlannerParseOptions,
): Build {
  const { classId, ascendancyId } = characterClass(profile, response?.class);
  const tree = getTreeForGame('poe2', targetTreeVersion);
  if (targetTreeVersion && tree.version !== targetTreeVersion) {
    throw new MaxrollPlannerImportError(
      'MAXROLL_PLANNER_CATALOG_UNAVAILABLE',
      `Required PoE 2 passive tree ${targetTreeVersion} is unavailable.`,
    );
  }
  const lookup = gemLookup();
  const items: Record<string, Item> = {};
  const resolveItem = (ref: number | string, slot: EquipmentSlotId | 'Any'): string | undefined => {
    const key = String(ref);
    const rawItem = Object.hasOwn(data.items ?? {}, key) ? data.items?.[key] : undefined;
    if (!rawItem) return undefined;
    const id = `maxroll_item_${key}`;
    items[id] ??= convertItem(rawItem, id, slot, options?.resolvers);
    return id;
  };
  const treeSpecs: TreeSpec[] = [];
  const itemSets: ItemSetSpec[] = [];
  const skillSets: SkillSetSpec[] = [];
  let activeTreeSpecIndex = 0;
  let activeItemSetIndex = 0;
  let activeSkillSetIndex = 0;
  const plannerTitle = cleanMaxrollLabel(response?.name);
  for (const [index, entry] of profiles.entries()) {
    const profileTitle = cleanMaxrollLabel(entry.name);
    const title = profileTitle || `Profile ${index + 1}`;
    const character = characterClass(entry, response?.class);
    const variants = entry.passives?.variants?.length ? entry.passives.variants : [{}];
    const equipment = entry.equipment?.variants?.length ? entry.equipment.variants : [{}];
    const steps = entry.skills?.steps?.length ? entry.skills.steps : [{}];
    if (index === activeProfile) {
      activeTreeSpecIndex = treeSpecs.length + clampIndex(entry.passives?.active, variants.length);
      activeItemSetIndex = itemSets.length + clampIndex(entry.equipment?.active, equipment.length);
      activeSkillSetIndex = skillSets.length + clampIndex(entry.skills?.step ?? entry.skills?.active, steps.length);
    }
    const profileTreeSpecs = variants.map((variant) => {
      const variantLabel = cleanMaxrollLabel(variant.name);
      return convertTree(
        variant, variantLabel ? `${title} — ${variantLabel}` : title, tree,
        character.classId, character.ascendancyId, resolveItem,
      );
    });
    treeSpecs.push(...profileTreeSpecs);
    const profileActiveSpec = profileTreeSpecs[clampIndex(entry.passives?.active, profileTreeSpecs.length)]!;
    for (const variant of equipment) {
      const equipped: Build['equipped'] = {};
      for (const [rawSlot, ref] of Object.entries(variant.items ?? {})) {
        const slot = SLOTS[rawSlot];
        if (!slot) continue;
        const id = resolveItem(ref, slot);
        if (id) equipped[slot] = id;
      }
      const variantLabel = cleanMaxrollLabel(variant.name);
      itemSets.push({ id: String(itemSets.length + 1), title: variantLabel ? `${title} — ${variantLabel}` : title, weaponSet: 1, equipped });
    }
    const ascendancyGrants = collectAscendancyGrantedSkills(
      profileActiveSpec, tree, character.classId, character.ascendancyId,
    );
    for (const step of steps) {
      const stepLabel = cleanMaxrollLabel(step.name);
      skillSets.push({ id: String(skillSets.length + 1), title: stepLabel ? `${title} — ${stepLabel}` : title,
        ...convertSkills(step, `maxroll_skills_${skillSets.length}`, lookup, ascendancyGrants, {
          stepTitle: stepLabel, profileTitle, plannerTitle,
        }) });
    }
  }
  const level = Math.max(1, Math.min(100, Math.round(Number(profile.level) || 1)));
  const plannerId = options?.plannerId ?? response?.id;
  const name = plannerTitle || cleanMaxrollLabel(profile.name) || 'Maxroll PoE 2 Planner';
  const activeSkills = skillSets[activeSkillSetIndex]!;
  return {
    id: `maxroll_${plannerId ?? 'planner'}`, name, game: 'poe2', level, classId, ascendancyId,
    activeWeaponSet: 1, bandit: 'None',
    tree: treeSpecs[activeTreeSpecIndex]!, treeSpecs, activeTreeSpecIndex,
    items, equipped: itemSets[activeItemSetIndex]!.equipped, itemSets, activeItemSetIndex,
    skills: activeSkills.skills, mainSkillGroupId: activeSkills.mainSkillGroupId, skillSets, activeSkillSetIndex,
    config: {
      ...createDefaultConfig(),
      usePowerCharges: false,
      powerCharges: 0,
      enemyShocked: false,
      shockValue: 0,
      ...resolveCharacterDefaultEnemyConfig('poe2', level),
    },
    notes: [`Imported from Maxroll PoE 2 Planner: ${name}`, ...(plannerId ? [`Planner ID: ${plannerId}`] : []),
      'Profiles:', ...profiles.map((entry, index) => `- ${cleanMaxrollLabel(entry.name) || `Profile ${index + 1}`}${index === activeProfile ? ' (active)' : ''}`)].join('\n'),
  };
}

export async function fetchMaxrollPoe2PlannerBuild(
  urlOrId: string,
  corsProxyBase?: string,
  options?: MaxrollPoe2PlannerFetchOptions,
): Promise<Build> {
  const id = extractMaxrollPoe2PlannerId(urlOrId) ?? (validId(urlOrId.trim()) ? urlOrId.trim() : null);
  if (!id) {
    throw new MaxrollPlannerImportError('MAXROLL_PLANNER_INVALID_URL', 'Invalid Maxroll PoE 2 planner URL or ID.');
  }
  const endpoint = `https://planners.maxroll.gg/profiles/poe2/${id}`;
  const proxy = corsProxyBase?.trim().replace(/\/+$/, '');
  const url = proxy ? `${proxy}?url=${encodeURIComponent(endpoint)}` : endpoint;
  let response: Response;
  try {
    response = await (options?.fetchImpl ?? fetch)(url);
  } catch {
    throw new MaxrollPlannerImportError('MAXROLL_PLANNER_NETWORK_ERROR', 'Unable to fetch Maxroll PoE 2 planner.');
  }
  if (!response.ok) {
    throw new MaxrollPlannerImportError(
      response.status === 404 ? 'MAXROLL_PLANNER_NOT_FOUND' : 'MAXROLL_PLANNER_HTTP_ERROR',
      `Maxroll PoE 2 planner request failed (HTTP ${response.status}).`,
      response.status,
    );
  }
  let raw: MaxrollPoe2PlannerResponse;
  try {
    raw = await response.json() as MaxrollPoe2PlannerResponse;
  } catch {
    throw new MaxrollPlannerImportError('MAXROLL_PLANNER_INVALID_JSON', 'Maxroll PoE 2 planner returned invalid JSON.');
  }
  const planner = readMaxrollPlanner(raw);
  if (planner.targetTreeVersion) await options?.ensureTreeVersion?.(planner.targetTreeVersion);
  return convertMaxrollPlanner(planner, { plannerId: id, resolvers: options?.resolvers });
}
