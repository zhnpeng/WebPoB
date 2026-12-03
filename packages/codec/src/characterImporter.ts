import type {
  Build,
  EquipmentSlotId,
  GameId,
  GemInstance,
  Item,
  ItemRarity,
  SkillGroup,
} from '@webpob/core';
import {
  createDefaultConfig,
  getBaseItemStats,
  getClassesForGame,
  getGemsForGame,
  getTreeForGame,
} from '@webpob/data';
import { toSimplifiedZh } from '@webpob/i18n';

export interface GggCharacterPayload {
  name?: string;
  class?: string;
  level?: number;
  league?: string;
}

export type GggRawModEntry =
  | string
  | {
      description?: unknown;
      text?: unknown;
      mod?: unknown;
      value?: unknown;
      mods?: unknown;
      stats?: unknown;
      values?: unknown;
    };

export interface GggRawItem {
  id?: string | number;
  name?: string;
  typeLine?: string;
  baseType?: string;
  inventoryId?: string;
  frameType?: number;
  x?: number;
  ilvl?: number;
  implicitMods?: unknown;
  explicitMods?: unknown;
  craftedMods?: unknown;
  enchantMods?: unknown;
  fracturedMods?: unknown;
  utilityMods?: unknown;
  scourgeMods?: unknown;
  crucibleMods?: unknown;
  mutatedMods?: unknown;
  properties?: Array<{ name?: string; values?: Array<[string | number, number?]> }>;
  socketedItems?: Array<{
    baseType?: string;
    typeLine?: string;
    support?: boolean;
    properties?: Array<{ name?: string; values?: Array<[string | number, number?]> }>;
  }>;
}

export interface GggPassiveSkillsResponse {
  hashes?: Array<number | string>;
  hashes_ex?: Array<number | string>;
  mastery_effects?: Record<string, number>;
  items?: GggRawItem[];
  jewel_data?: Record<string, unknown>;
}

export interface GggItemsResponse {
  character?: GggCharacterPayload;
  items?: GggRawItem[];
}

const INVENTORY_TO_SLOT: Record<string, EquipmentSlotId> = {
  Weapon: 'Weapon 1',
  Offhand: 'Weapon 2',
  Weapon2: 'Weapon 1 Swap',
  Offhand2: 'Weapon 2 Swap',
  Helm: 'Helmet',
  BodyArmour: 'Body Armour',
  Gloves: 'Gloves',
  Boots: 'Boots',
  Amulet: 'Amulet',
  Ring: 'Ring 1',
  Ring2: 'Ring 2',
  Belt: 'Belt',
};

function mapFrameTypeToRarity(frameType?: number): ItemRarity {
  switch (frameType) {
    case 1:
      return 'MAGIC';
    case 2:
      return 'RARE';
    case 3:
      return 'UNIQUE';
    default:
      return 'NORMAL';
  }
}

function extractNumericProp(
  props: GggRawItem['properties'] | undefined,
  propNames: string | readonly string[],
  fallback = 0,
): number {
  if (!Array.isArray(props)) return fallback;
  const targets = (Array.isArray(propNames) ? propNames : [propNames]).map((name) =>
    name.toLowerCase(),
  );
  const found = props.find(
    (p) => typeof p?.name === 'string' && targets.includes(p.name.trim().toLowerCase()),
  );
  const raw =
    Array.isArray(found?.values) && Array.isArray(found.values[0])
      ? found.values[0][0]
      : undefined;
  if (raw === undefined || raw === null) return fallback;
  const m = String(raw).match(/(\d+)/);
  return m ? Number(m[1]) : fallback;
}

function cleanGggName(str: unknown): string {
  if (typeof str === 'string') return str.replace(/<<[^>]+>>/g, '').trim();
  if (typeof str === 'number' && Number.isFinite(str)) return String(str);
  return '';
}

function splitCleanModLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/<<[^>]+>>/g, '').trim())
    .filter(Boolean);
}

/**
 * Safely normalizes any GGG / Tencent CN mod field (`explicitMods`, `implicitMods`, etc.)
 * into clean `string[]` lines. Handles plain strings, arrays, nested arrays, and structured
 * Tencent/WeGame objects (`{ description }`, `{ text }`, `{ mod }`, `{ value }`, `{ values }`,
 * `{ mods }`, `{ stats }`), while dropping numbers, nulls, booleans, and unparseable objects.
 */
export function extractModStrings(input: unknown, depth = 0): string[] {
  if (depth > 4 || input === null || input === undefined) return [];
  if (typeof input === 'string') {
    return splitCleanModLines(input);
  }
  if (Array.isArray(input)) {
    const out: string[] = [];
    for (const entry of input) {
      out.push(...extractModStrings(entry, depth + 1));
    }
    return out;
  }
  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    for (const key of ['description', 'text', 'mod', 'value'] as const) {
      const candidate = obj[key];
      if (typeof candidate === 'string' && candidate.trim()) {
        return splitCleanModLines(candidate);
      }
    }
    for (const key of ['mods', 'stats', 'values'] as const) {
      const candidate = obj[key];
      if (Array.isArray(candidate)) {
        return extractModStrings(candidate, depth + 1);
      }
    }
  }
  return [];
}

function resolveSlot(raw: GggRawItem): EquipmentSlotId | undefined {
  const inv = typeof raw.inventoryId === 'string' ? raw.inventoryId : '';
  if (!inv) return undefined;
  if (inv === 'Flask' && typeof raw.x === 'number' && raw.x >= 0 && raw.x < 5) {
    return `Flask ${raw.x + 1}` as EquipmentSlotId;
  }
  return INVENTORY_TO_SLOT[inv];
}

function convertRawItem(raw: GggRawItem, game: GameId, idx: number): { item: Item; slot?: EquipmentSlotId } {
  const baseName = cleanGggName(raw.baseType) || cleanGggName(raw.typeLine) || 'Unknown Base';
  const name = cleanGggName(raw.name) || baseName;
  const quality = extractNumericProp(raw.properties, ['Quality', '品质', '品質'], 0);
  const slot = resolveSlot(raw);
  const baseStats = getBaseItemStats(baseName, 0, game);

  const implicits = [
    ...extractModStrings(raw.enchantMods),
    ...extractModStrings(raw.implicitMods),
    ...extractModStrings(raw.utilityMods),
  ];
  const explicits = [
    ...extractModStrings(raw.fracturedMods),
    ...extractModStrings(raw.explicitMods),
    ...extractModStrings(raw.craftedMods),
    ...extractModStrings(raw.scourgeMods),
    ...extractModStrings(raw.crucibleMods),
    ...extractModStrings(raw.mutatedMods),
  ];

  const rawId =
    typeof raw.id === 'string'
      ? raw.id.trim()
      : typeof raw.id === 'number' && Number.isFinite(raw.id)
        ? String(raw.id)
        : '';

  const item: Item = {
    id: rawId ? `ggg_${rawId.slice(0, 12)}` : `ggg_item_${idx}_${Date.now()}`,
    name,
    baseName,
    rarity: mapFrameTypeToRarity(raw.frameType),
    slotType: slot ?? 'Any',
    quality,
    weaponStats: baseStats?.weapon,
    armourStats: baseStats?.armour,
    implicits,
    explicits,
    localStatsPrecomputed: false,
  };
  return { item, slot };
}

/**
 * Parses official GGG / Tencent CN `get-passive-skills` and/or `get-items` JSON payloads
 * into a complete WebPoB `Build` without requiring any server roundtrip.
 */
export function parseCharacterJsonToBuild(params: {
  game?: GameId;
  characterName?: string;
  passivesJson?: string | GggPassiveSkillsResponse;
  itemsJson?: string | GggItemsResponse;
}): Build {
  const game: GameId = params.game ?? 'poe1';
  const passives: GggPassiveSkillsResponse =
    typeof params.passivesJson === 'string' && params.passivesJson.trim()
      ? (JSON.parse(params.passivesJson) as GggPassiveSkillsResponse)
      : typeof params.passivesJson === 'object' && params.passivesJson
        ? params.passivesJson
        : {};
  const itemsPayload: GggItemsResponse =
    typeof params.itemsJson === 'string' && params.itemsJson.trim()
      ? (JSON.parse(params.itemsJson) as GggItemsResponse)
      : typeof params.itemsJson === 'object' && params.itemsJson
        ? params.itemsJson
        : {};

  const tree = getTreeForGame(game);
  const classes = getClassesForGame(game);
  const charMeta = itemsPayload.character;

  // Match class or ascendancy name from GGG / Tencent CN character payload
  let classId = classes[0]!.id;
  let ascendancyId = '';
  const rawClass = typeof charMeta?.class === 'string' ? charMeta.class.trim() : '';
  if (rawClass) {
    const rawClassLower = rawClass.toLowerCase();
    const rawClassSimplified = toSimplifiedZh(rawClass);
    const exactClass = classes.find(
      (c) =>
        c.id.toLowerCase() === rawClassLower ||
        c.name.en.toLowerCase() === rawClassLower ||
        c.name.zh === rawClass ||
        c.name.zhTw === rawClass ||
        c.name.zh === rawClassSimplified,
    );
    if (exactClass) {
      classId = exactClass.id;
    } else {
      for (const c of classes) {
        const asc = c.ascendancies.find(
          (a) =>
            a.id.toLowerCase() === rawClassLower ||
            a.name.en.toLowerCase() === rawClassLower ||
            a.name.zh === rawClass ||
            a.name.zhTw === rawClass ||
            a.name.zh === rawClassSimplified,
        );
        if (asc) {
          classId = c.id;
          ascendancyId = asc.id;
          break;
        }
      }
    }
  }

  const startNodeId = tree.classStartNodeIds[classId] ?? Object.values(tree.classStartNodeIds)[0]!;
  const hashSet = new Set<number>([startNodeId]);
  const addPassiveHashes = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const h of list) {
      const n = typeof h === 'number' ? h : typeof h === 'string' && /^\d+$/.test(h.trim()) ? Number(h.trim()) : NaN;
      if (Number.isFinite(n)) hashSet.add(n);
    }
  };
  addPassiveHashes(passives.hashes);
  addPassiveHashes(passives.hashes_ex);

  // Convert equipped items & extract socketed gems into SkillGroups
  const items: Record<string, Item> = {};
  const equipped: Partial<Record<EquipmentSlotId, string>> = {};
  const activeFlaskSlots: Partial<Record<EquipmentSlotId, boolean>> = {};
  const skills: SkillGroup[] = [];
  const gemsCatalog = getGemsForGame(game);

  const matchGemId = (gemName: string): string | undefined => {
    const clean = cleanGggName(gemName).replace(/\s+Support$/i, '').toLowerCase();
    if (!clean) return undefined;
    const cleanSimplified = toSimplifiedZh(clean);
    const found = gemsCatalog.find(
      (g) =>
        g.name.en.replace(/\s+Support$/i, '').toLowerCase() === clean ||
        g.name.zh.toLowerCase() === clean ||
        g.name.zhTw?.toLowerCase() === clean ||
        g.name.zh.toLowerCase() === cleanSimplified,
    );
    return found?.id;
  };

  let idx = 0;
  for (const rawItem of Array.isArray(itemsPayload.items) ? itemsPayload.items : []) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    idx++;
    const { item, slot } = convertRawItem(rawItem, game, idx);
    if (!slot) continue;
    items[item.id] = item;
    equipped[slot] = item.id;
    if (slot.startsWith('Flask ')) {
      activeFlaskSlots[slot] = true;
    }

    if (Array.isArray(rawItem.socketedItems) && rawItem.socketedItems.length > 0) {
      const groupGems: GemInstance[] = [];
      rawItem.socketedItems.forEach((sg, gi) => {
        if (!sg || typeof sg !== 'object') return;
        const gName = cleanGggName(sg.baseType) || cleanGggName(sg.typeLine);
        const gemId = matchGemId(gName);
        if (!gemId) return;
        groupGems.push({
          instanceId: `ggg_gem_${idx}_${gi}`,
          gemId,
          level: extractNumericProp(sg.properties, ['Level', '等级', '等級'], 20),
          quality: extractNumericProp(sg.properties, ['Quality', '品质', '品質'], 0),
          enabled: true,
        });
      });
      if (groupGems.length > 0) {
        const firstGemLabel =
          cleanGggName(rawItem.socketedItems[0]?.baseType) ||
          cleanGggName(rawItem.socketedItems[0]?.typeLine) ||
          'Skills';
        skills.push({
          id: `ggg_sg_${idx}`,
          label: `${slot} (${firstGemLabel})`,
          enabled: true,
          slot,
          gems: groupGems,
        });
      }
    }
  }

  // Pick largest non-aura skill group as main skill
  let mainSkillGroupId = skills[0]?.id ?? '';
  let bestScore = -1;
  for (const sg of skills) {
    const hasActiveNonAura = sg.gems.some((gi) => {
      const def = gemsCatalog.find((g) => g.id === gi.gemId);
      return def?.category === 'active' && !def.isAuraOrBuff;
    });
    const score = (hasActiveNonAura ? 100 : 0) + sg.gems.length;
    if (score > bestScore) {
      bestScore = score;
      mainSkillGroupId = sg.id;
    }
  }

  // Fallback skill group if only passives JSON was provided
  if (skills.length === 0 && gemsCatalog.length > 0) {
    const fallbackGem = gemsCatalog.find((g) => g.category === 'active' && !g.isAuraOrBuff) ?? gemsCatalog[0]!;
    const sgId = 'ggg_sg_default';
    skills.push({
      id: sgId,
      label: fallbackGem.name.en,
      enabled: true,
      slot: game === 'poe1' ? 'Body Armour' : undefined,
      gems: [{ instanceId: 'ggg_g_0', gemId: fallbackGem.id, level: 20, quality: 0, enabled: true }],
    });
    mainSkillGroupId = sgId;
  }

  const rawLevel =
    typeof charMeta?.level === 'number'
      ? charMeta.level
      : typeof charMeta?.level === 'string'
        ? Number(charMeta.level)
        : NaN;
  const level = Number.isFinite(rawLevel) ? Math.max(1, Math.min(100, Math.trunc(rawLevel))) : 90;
  const charMetaName = typeof charMeta?.name === 'string' ? charMeta.name.trim() : '';
  const buildName =
    params.characterName?.trim() ||
    charMetaName ||
    `${rawClass || classId} (Lv.${level})`;
  const leagueLabel =
    typeof charMeta?.league === 'string' && charMeta.league.trim()
      ? charMeta.league.trim()
      : 'Standard';

  return {
    id: `char_${Date.now()}`,
    name: buildName,
    game,
    level,
    classId,
    ascendancyId,
    activeWeaponSet: 1,
    bandit: 'None',
    tree: {
      title: `${buildName} Tree`,
      treeVersion: tree.version,
      allocatedNodeIds: [...hashSet],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      masteryEffects: {},
    },
    skills,
    mainSkillGroupId,
    items,
    equipped,
    ...(Object.keys(activeFlaskSlots).length > 0 ? { activeFlaskSlots } : {}),
    config: createDefaultConfig(),
    notes: `Imported from GGG/Tencent Character Profile (${leagueLabel}).`,
  };
}

export type PoeRealm = 'pc' | 'tencent';

export type CharacterImportErrorCode =
  | 'TENCENT_AUTH_REQUIRED'
  | 'PROFILE_PRIVATE_OR_AUTH'
  | 'CHARACTER_NOT_FOUND'
  | 'PROXY_OR_HTTP_ERROR';

export class CharacterImportError extends Error {
  readonly code: CharacterImportErrorCode;
  readonly realm: PoeRealm;
  readonly passivesStatus: number;
  readonly itemsStatus: number;

  constructor(params: {
    code: CharacterImportErrorCode;
    realm: PoeRealm;
    passivesStatus: number;
    itemsStatus: number;
    message: string;
  }) {
    super(params.message);
    this.name = 'CharacterImportError';
    this.code = params.code;
    this.realm = params.realm;
    this.passivesStatus = params.passivesStatus;
    this.itemsStatus = params.itemsStatus;
  }
}

export function getCharacterWindowBaseUrl(realm: PoeRealm): string {
  return realm === 'tencent'
    ? 'https://poe.game.qq.com/character-window'
    : 'https://www.pathofexile.com/character-window';
}

export function buildCharacterWindowUrls(params: {
  realm: PoeRealm;
  accountName: string;
  characterName: string;
}): { passivesUrl: string; itemsUrl: string } {
  const base = getCharacterWindowBaseUrl(params.realm);
  const qs = `accountName=${encodeURIComponent(params.accountName.trim())}&character=${encodeURIComponent(params.characterName.trim())}`;
  return {
    passivesUrl: `${base}/get-passive-skills?${qs}&reqData=0`,
    itemsUrl: `${base}/get-items?${qs}`,
  };
}

function classifyCharacterImportFailure(
  realm: PoeRealm,
  passivesStatus: number,
  itemsStatus: number,
): CharacterImportError {
  const isAuthError =
    passivesStatus === 401 ||
    itemsStatus === 401 ||
    passivesStatus === 403 ||
    itemsStatus === 403;
  if (isAuthError && realm === 'tencent') {
    return new CharacterImportError({
      code: 'TENCENT_AUTH_REQUIRED',
      realm,
      passivesStatus,
      itemsStatus,
      message: `HTTP ${passivesStatus}/${itemsStatus} — Tencent CN (poe.game.qq.com) requires QQ login even for public profiles. For PoE 2 CN, paste a WeGame Helper share link above; for PoE 1 CN, open the official JSON links while logged in and paste them in Zero-Proxy Mode.`,
    });
  }
  if (isAuthError) {
    return new CharacterImportError({
      code: 'PROFILE_PRIVATE_OR_AUTH',
      realm,
      passivesStatus,
      itemsStatus,
      message: `HTTP ${passivesStatus}/${itemsStatus} — Character profile appears private or requires login. Make your profile public on pathofexile.com, or paste JSON in Zero-Proxy Mode.`,
    });
  }
  if (passivesStatus === 404 || itemsStatus === 404) {
    return new CharacterImportError({
      code: 'CHARACTER_NOT_FOUND',
      realm,
      passivesStatus,
      itemsStatus,
      message: `HTTP ${passivesStatus}/${itemsStatus} — Account or character not found. Check exact account name (including #tag if applicable) and character name.`,
    });
  }
  return new CharacterImportError({
    code: 'PROXY_OR_HTTP_ERROR',
    realm,
    passivesStatus,
    itemsStatus,
    message: `HTTP ${passivesStatus}/${itemsStatus} — Failed to fetch character data from upstream. Retry later or use Zero-Proxy JSON import.`,
  });
}

async function parseJsonResponseOrUndefined<T>(res: Response): Promise<T | undefined> {
  if (!res.ok) return undefined;
  const text = await res.text();
  if (!text.trim().startsWith('{') && !text.trim().startsWith('[')) {
    return undefined;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

/**
 * Fetches `get-passive-skills` and `get-items` from GGG International or Tencent CN
 * via the configured CORS proxy (or built-in `/api/proxy`) and imports into a WebPoB `Build`.
 */
export async function fetchCharacterProfileBuild(params: {
  realm: PoeRealm;
  accountName: string;
  characterName: string;
  game?: GameId;
  corsProxyBase?: string;
}): Promise<Build> {
  const { passivesUrl, itemsUrl } = buildCharacterWindowUrls(params);

  const wrap = (url: string) =>
    params.corsProxyBase?.trim()
      ? `${params.corsProxyBase.replace(/\/+$/, '')}/?url=${encodeURIComponent(url)}`
      : url;

  const [pRes, iRes] = await Promise.all([fetch(wrap(passivesUrl)), fetch(wrap(itemsUrl))]);
  if (!pRes.ok && !iRes.ok) {
    throw classifyCharacterImportFailure(params.realm, pRes.status, iRes.status);
  }
  const passivesJson = await parseJsonResponseOrUndefined<GggPassiveSkillsResponse>(pRes);
  const itemsJson = await parseJsonResponseOrUndefined<GggItemsResponse>(iRes);
  if (!passivesJson && !itemsJson) {
    throw classifyCharacterImportFailure(
      params.realm,
      pRes.ok ? 401 : pRes.status,
      iRes.ok ? 401 : iRes.status,
    );
  }

  return parseCharacterJsonToBuild({
    game: params.game ?? 'poe1',
    characterName: params.characterName,
    passivesJson,
    itemsJson,
  });
}
