import type { GameId } from '@webpob/core';
import { fetchVersionedDataJson, loadDataManifest } from './manifestResolver.js';

export type ModWeightConfidence =
  | 'ggg_exact'
  | 'recomb_verified'
  | 'trade_estimated'
  | 'desecrated_uniform'
  | 'corrupted_uniform'
  | 'bloodforged_uniform'
  | 'unverified_1_0';

export interface FamilyWeightRule {
  /** Weight curve ordered from T1 (highest level) downwards; last value repeats for lower tiers. */
  w: number[];
  /** Provenance / calibration confidence tag. */
  c: ModWeightConfidence;
}

export type CraftCurrencyOperation =
  | 'transmute'
  | 'augment'
  | 'regal'
  | 'exalt'
  | 'chaos'
  | 'alchemy'
  | 'annul'
  | 'divine'
  | 'fracture'
  | 'chance'
  | 'vaal'
  | 'vaal_cultivate'
  | 'socket'
  | 'quality';

export interface CraftCurrencyDef {
  id: string;
  tier: 'normal' | 'greater' | 'perfect' | 'special' | 'utility';
  operation: CraftCurrencyOperation;
  minLevel: number;
  qualityTarget?: 'weapon' | 'armour' | 'caster' | 'flask' | 'any';
  en: string;
  zh: string;
  zhTw: string;
  descEn: string;
  descZh: string;
  descZhTw: string;
}

export interface CraftOmenDef {
  id: string;
  group: 'equipment' | 'abyss';
  operation:
    | 'exalt'
    | 'regal'
    | 'chaos'
    | 'annul'
    | 'alchemy'
    | 'divine'
    | 'vaal'
    | 'perfect_essence'
    | 'desecrate'
    | 'reveal'
    | 'recombine';
  exclusiveGroup: string;
  addSide?: 'P' | 'S';
  removeSide?: 'P' | 'S';
  addCount?: number;
  removeCount?: number;
  alchemyMaxSide?: 'P' | 'S';
  catalystWeightPerPct?: number;
  removeLowestLevel?: boolean;
  desecratedOnly?: boolean;
  revealRerolls?: number;
  desecrationTag?: string;
  targetGroups?: Array<'weapon' | 'armour' | 'accessory' | 'jewel'>;
  homogenising?: boolean;
  rerollImplicitsOnly?: boolean;
  sanctify?: boolean;
  putrefyCorrupt?: boolean;
  removeDoNothing?: boolean;
  luckyRecombine?: boolean;
  legacy?: boolean;
  en: string;
  zh: string;
  zhTw: string;
  descEn: string;
  descZh: string;
  descZhTw: string;
}

export interface CraftBoneDef {
  id: string;
  targetGroup: 'weapon' | 'armour' | 'accessory' | 'jewel';
  minLevel: number;
  maxItemLevel?: number;
  en: string;
  zh: string;
  zhTw: string;
  descEn: string;
  descZh: string;
  descZhTw: string;
}

export interface CraftCatalystDef {
  id: string;
  qualityTag: string;
  matchTags: string[];
  /** 'jewellery' (Ring/Amulet, default) or 'jewel' (Refined Catalysts). */
  targetCategory?: 'jewellery' | 'jewel';
  en: string;
  zh: string;
  zhTw: string;
}

export interface CraftMarkDef {
  id: string;
  kind: 'forgemark' | 'upgrading_forgemark' | 'bloodmark';
  tier?: 'normal' | 'greater' | 'perfect';
  minLevel: number;
  maxItemLevel?: number;
  targetGroup: 'weapon' | 'armour' | 'jewellery' | 'amulet_belt' | 'jewel';
  sideRestriction?: 'P' | 'S';
  bloodforgedFaction?: 'karui' | 'ezomyte' | 'maraketh' | 'vampire';
  en: string;
  zh: string;
  zhTw: string;
  descEn: string;
  descZh: string;
  descZhTw: string;
}

export interface CraftFluxDef {
  id: string;
  targetResist: 'fire' | 'cold' | 'lightning' | 'chaos';
  en: string;
  zh: string;
  zhTw: string;
  descEn: string;
  descZh: string;
  descZhTw: string;
}

export interface CompactCraftExtraBase {
  /** Official PoE 2 item class (e.g. "Life Flask", "Mana Flask", "Flask"). */
  c: string;
  st?: string;
  tg: string[];
  rq?: [number, number, number, number];
  sk?: number;
  i?: string;
  zh?: string;
  zhTw?: string;
}

export interface AlloyCurrencyDef {
  id: string;
  en: string;
  zh: string;
  zhTw: string;
  mods: string[];
}

export interface CraftMetaPayload {
  game: GameId;
  schemaVersion: number;
  patchTarget: string;
  source: string;
  generatedAt: string;
  defaultNormalWeight: number;
  /**
   * First-party Prohibited Library / Krakenbul Recombinator integer weights keyed by exact `ModId`.
   * Value is either a uniform integer weight or `{ "*": defaultWeight, "<RECOMB_BASE_CAT>": slotWeight }`.
   */
  modWeights?: Record<string, number | Record<string, number>>;
  /**
   * Non-measured weights transferred from sibling 0.4 modifier families onto 1.0+ ModIds.
   * Resolved with `'trade_estimated'` confidence rather than measured `'recomb_verified'`.
   */
  inferredModWeights?: Record<string, number | Record<string, number>>;
  /** Official non-chanceable Unique names (boss-drop, trial/pinnacle, quest, or unobtainable). */
  nonChanceableUniques?: string[];
  /** Craftable non-equipment PoE 2 bases (such as Flasks) kept outside `poe2-bases.json` to preserve its 1,831-equipment contract. */
  extraBases?: Record<string, CompactCraftExtraBase>;
  familyWeights: Record<string, FamilyWeightRule>;
  currencies: CraftCurrencyDef[];
  alloyCurrencies?: AlloyCurrencyDef[];
  omens: CraftOmenDef[];
  bones: CraftBoneDef[];
  catalysts: CraftCatalystDef[];
  fluxes: CraftFluxDef[];
  /** PoE 2 1.0 Forgemark, Upgrading Forgemark, and Bloodmark Conqueror currencies. */
  marks?: CraftMarkDef[];
  /** PoE 2 Verisium Runeforging base transformations (`sourceBaseName -> targetBaseNames[]`). */
  verisiumTransforms?: Record<string, string[]>;
}

export const OFFICIAL_CRAFT_META_FILES: Record<GameId, string> = {
  poe1: 'poe1-craft-meta.json',
  poe2: 'poe2-craft-meta.json',
};

const registeredCraftMetaByGame: Record<GameId, CraftMetaPayload | null> = { poe1: null, poe2: null };
const craftMetaLoadPromiseByGame: Partial<Record<GameId, Promise<CraftMetaPayload | null>>> = {};

export function registerCraftMeta(payload: CraftMetaPayload): CraftMetaPayload {
  const game: GameId = payload.game === 'poe1' ? 'poe1' : 'poe2';
  registeredCraftMetaByGame[game] = payload;
  return payload;
}

export function getCraftMetaForGame(game: GameId = 'poe2'): CraftMetaPayload | null {
  return registeredCraftMetaByGame[game];
}

export async function loadOfficialCraftMeta(
  game: GameId = 'poe2',
  basePath = '/data',
): Promise<CraftMetaPayload | null> {
  if (registeredCraftMetaByGame[game]) return registeredCraftMetaByGame[game];
  if (craftMetaLoadPromiseByGame[game]) return craftMetaLoadPromiseByGame[game]!;
  const promise = (async () => {
    const manifest = await loadDataManifest(basePath);
    const file = manifest?.games?.[game]?.craftMeta ?? OFFICIAL_CRAFT_META_FILES[game];
    if (!file) return null;
    try {
      const payload = await fetchVersionedDataJson<CraftMetaPayload>(basePath, file, manifest);
      return registerCraftMeta({ ...payload, game: payload.game ?? game });
    } catch {
      return null;
    }
  })().finally(() => {
    craftMetaLoadPromiseByGame[game] = undefined;
  });
  craftMetaLoadPromiseByGame[game] = promise;
  return promise;
}
