import type { DamageType } from '@webpob/core';
import { fetchVersionedDataJson, loadDataManifest } from '../manifestResolver.js';

export type Poe2MonsterCategory = 'Beast' | 'Humanoid' | 'Undead' | 'Demon' | 'Construct' | 'Eldritch' | string;

export type Poe2SpectreSkillElement = 'Physical' | 'Fire' | 'Cold' | 'Lightning' | 'Chaos';

export interface Poe2SpectreSpellDamageRoll {
  readonly minRoll?: number;
  readonly maxRoll?: number;
  readonly staticMin?: number;
  readonly staticMax?: number;
}

export interface Poe2SpectreSkillLevelTier {
  readonly req: number;
  readonly bm?: number;
  readonly cc?: number;
  readonly cd?: number;
  readonly aspd?: number;
}

export interface Poe2SpectreCombatMod {
  readonly n: string;
  readonly t: 'BASE' | 'INC' | 'MORE';
  readonly v: number;
  readonly f?: number;
}

/** Compact monster skill definition extracted from upstream PoB2 `Data/Skills/{spectre,minion}.lua`. */
export interface Poe2SpectreSkillData {
  readonly id: string;
  readonly name: string;
  readonly nameZh?: string;
  readonly nameZhTw?: string;
  readonly castTime: number;
  readonly isSpell?: boolean;
  readonly isAttack?: boolean;
  readonly isMelee?: boolean;
  readonly isProjectile?: boolean;
  readonly isArea?: boolean;
  readonly isAura?: boolean;
  readonly critChance?: number;
  readonly damageEffectiveness?: number;
  readonly baseMultiplier?: number;
  readonly attackSpeedMultiplier?: number;
  readonly damageMorePct?: number;
  readonly speedMorePct?: number;
  readonly speedIncPct?: number;
  readonly dpsMultiplier?: number;
  readonly spellBaseEffectiveness?: number;
  readonly spellIncrementalEffectiveness?: number;
  readonly spellLinearEffectiveness?: number;
  readonly spellDamageIncrementalEffectiveness?: number;
  readonly spellMinRoll?: number;
  readonly spellMaxRoll?: number;
  readonly spellStaticMin?: number;
  readonly spellStaticMax?: number;
  readonly spellElement?: Poe2SpectreSkillElement;
  readonly spellDamages?: Readonly<Partial<Record<DamageType, Poe2SpectreSpellDamageRoll>>>;
  readonly levels?: ReadonlyArray<Poe2SpectreSkillLevelTier>;
  readonly dealsNoDamage?: boolean;
  readonly conversions?: Readonly<Partial<Record<string, number>>>;
  readonly gainAs?: Readonly<Partial<Record<string, number>>>;
  readonly skillTypes: readonly string[];
  readonly modFlags: number;
  readonly keywordFlags: number;
  readonly cooldown?: number;
  /** Seconds between repeated hits when a skill's hit rate differs from its use rate. */
  readonly hitTimeOverride?: number;
  readonly stats?: readonly string[];
}

/** Compact PoE 2 Spectre / Tameable Beast record extracted from upstream PoB2 `Data/Spectres.lua`. */
export interface Poe2SpectreMonsterData {
  /** Canonical upstream PoB2 ID (`Metadata/Monsters/...`). */
  readonly id: string;
  readonly en: string;
  readonly zh: string;
  readonly zhTw?: string;
  readonly cat: Poe2MonsterCategory;
  readonly tags?: readonly string[];
  /** Flat Spirit reservation when raised via `Bind Spectre` / `Summon Spectre`. */
  readonly sRes: number;
  /** Percentage Spirit reservation when tamed via `Tame Beast` / `Tamed Companion`. */
  readonly cRes: number;
  /** Upstream PoB2 `extraFlags.recommendedSpectre`. */
  readonly recS?: boolean;
  /** Upstream PoB2 `extraFlags.recommendedBeast`. */
  readonly recB?: boolean;
  /** Base stat multipliers (`m.life`, `m.damage`, `m.attackTime`, etc.). */
  readonly life: number;
  readonly dmg: number;
  readonly dmgSpread?: number;
  readonly atkTime: number;
  readonly atkRange?: number;
  readonly acc?: number;
  readonly crit: number;
  readonly ms?: number;
  readonly armour?: number;
  readonly evasion?: number;
  readonly es?: number;
  /** Spectre base resistances `[fire, cold, lightning, chaos]`. */
  readonly res: readonly [number, number, number, number];
  /** Companion base resistances `[fire, cold, lightning, chaos]`. */
  readonly cResists?: readonly [number, number, number, number];
  readonly w1?: string;
  readonly w2?: string;
  /** Ordered PoB2 skill IDs resolving into `payload.skills` (1-based `skillMinionSkill` index). */
  readonly skills: readonly string[];
  /** Localized capture / spawn areas (`WorldAreas`). */
  readonly locs?: readonly string[];
  readonly locsZh?: readonly string[];
  readonly locsZhTw?: readonly string[];
  readonly role?: 'damage' | 'aura';
  readonly grantsPlayerBuff?: boolean;
  readonly mods?: readonly string[];
  /** `true` only when upstream `Spectres.lua` does NOT set `baseDamageIgnoresAttackSpeed = true`. */
  readonly atkSpdDmg?: boolean;
  /** Offensive combat mods parsed from upstream `Spectres.lua` `modList`. */
  readonly mMods?: ReadonlyArray<Poe2SpectreCombatMod>;
}

export interface Poe2SpectresPayload {
  readonly game: 'poe2';
  readonly version: string;
  readonly count: number;
  readonly monsters: readonly Poe2SpectreMonsterData[];
  readonly skills: Readonly<Record<string, Poe2SpectreSkillData>>;
}

let officialPayload: Poe2SpectresPayload | null = null;
let monsterByIdLower = new Map<string, Poe2SpectreMonsterData>();
let monsterByTailLower = new Map<string, Poe2SpectreMonsterData>();
let loadPromise: Promise<number> | undefined;

function isValidMonster(m: unknown): m is Poe2SpectreMonsterData {
  if (!m || typeof m !== 'object') return false;
  const r = m as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    r.id.length > 0 &&
    typeof r.en === 'string' &&
    r.en.length > 0 &&
    typeof r.zh === 'string' &&
    typeof r.cat === 'string' &&
    typeof r.sRes === 'number' &&
    typeof r.cRes === 'number' &&
    typeof r.life === 'number' &&
    typeof r.dmg === 'number' &&
    typeof r.atkTime === 'number' &&
    typeof r.crit === 'number' &&
    Array.isArray(r.res) &&
    r.res.length === 4 &&
    Array.isArray(r.skills)
  );
}

function isValidSkill(s: unknown, expectedId: string): s is Poe2SpectreSkillData {
  if (!s || typeof s !== 'object') return false;
  const r = s as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    r.id === expectedId &&
    typeof r.name === 'string' &&
    typeof r.castTime === 'number' &&
    Number.isFinite(r.castTime) &&
    (r.hitTimeOverride === undefined ||
      (typeof r.hitTimeOverride === 'number' && Number.isFinite(r.hitTimeOverride) && r.hitTimeOverride > 0)) &&
    Array.isArray(r.skillTypes)
  );
}

export function registerPoe2SpectresData(payload: Poe2SpectresPayload): number {
  if (
    !payload ||
    payload.game !== 'poe2' ||
    typeof payload.version !== 'string' ||
    !Array.isArray(payload.monsters) ||
    !payload.skills ||
    typeof payload.skills !== 'object'
  ) {
    throw new Error('Invalid PoE 2 spectres payload');
  }
  const validMonsters = payload.monsters.filter(isValidMonster);
  if (validMonsters.length === 0) {
    throw new Error('PoE 2 spectres payload contains no valid monster entries');
  }
  if (typeof payload.count !== 'number' || payload.count !== validMonsters.length) {
    throw new Error(`PoE 2 spectres payload count mismatch: expected ${payload.count}, got ${validMonsters.length}`);
  }
  if (Object.keys(payload.skills).length === 0) {
    throw new Error('PoE 2 spectres payload contains no skill definitions');
  }
  const missingSkillIds: string[] = [];
  for (const m of validMonsters) {
    for (const sid of m.skills) {
      if (
        !Object.prototype.hasOwnProperty.call(payload.skills, sid) ||
        !isValidSkill(payload.skills[sid], sid)
      ) {
        missingSkillIds.push(sid);
        if (missingSkillIds.length >= 5) break;
      }
    }
    if (missingSkillIds.length >= 5) break;
  }
  if (missingSkillIds.length > 0) {
    throw new Error(
      `PoE 2 spectres payload references missing skill definitions: ${missingSkillIds.join(', ')}`,
    );
  }
  const normalized: Poe2SpectresPayload = {
    game: 'poe2',
    version: payload.version,
    count: validMonsters.length,
    monsters: validMonsters,
    skills: payload.skills,
  };
  const byId = new Map<string, Poe2SpectreMonsterData>();
  const byTail = new Map<string, Poe2SpectreMonsterData>();
  for (const m of validMonsters) {
    byId.set(m.id.toLowerCase(), m);
    const tail = m.id.split('/').pop()?.toLowerCase();
    if (tail && !byTail.has(tail)) byTail.set(tail, m);
  }
  officialPayload = normalized;
  monsterByIdLower = byId;
  monsterByTailLower = byTail;
  return validMonsters.length;
}

export function clearOfficialPoe2SpectresForTest(): void {
  officialPayload = null;
  monsterByIdLower = new Map();
  monsterByTailLower = new Map();
  loadPromise = undefined;
}

export function hasOfficialPoe2SpectresLoaded(): boolean {
  return officialPayload !== null;
}

export function getOfficialPoe2SpectresPayload(): Poe2SpectresPayload | null {
  return officialPayload;
}

export function getPoe2MonsterSkillById(skillId: string | null | undefined): Poe2SpectreSkillData | undefined {
  if (!skillId || !officialPayload) return undefined;
  return officialPayload.skills[skillId];
}

export function getPoe2SpectreMonsterData(idOrTail: string | null | undefined): Poe2SpectreMonsterData | undefined {
  if (!idOrTail || !officialPayload) return undefined;
  const trimmed = idOrTail.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('metadata/monsters/')) {
    return monsterByIdLower.get(trimmed);
  }
  return monsterByIdLower.get(trimmed) ?? monsterByTailLower.get(trimmed.split('/').pop() ?? trimmed);
}

/**
 * Lazy-loads the versioned PoE 2 Spectre & Beast Companion catalog (`poe2-spectres.json`)
 * using manifest `?v=<hash>` Cache-First URLs, deduplicating concurrent calls and permitting
 * retry after failure.
 */
export async function loadOfficialPoe2Spectres(basePath = '/data'): Promise<number> {
  if (officialPayload) return officialPayload.count;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const manifest = await loadDataManifest(basePath);
      const file = manifest?.games?.poe2?.spectres || 'poe2-spectres.json';
      const payload = await fetchVersionedDataJson<Poe2SpectresPayload>(basePath, file, manifest);
      return registerPoe2SpectresData(payload);
    } catch {
      return 0;
    }
  })().finally(() => {
    loadPromise = undefined;
  });
  return loadPromise;
}
