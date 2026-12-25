import { getGemsForGame } from '@webpob/data';
import { KeywordFlag, ModFlag, type GemDefinition } from '@webpob/core';
import { normalizeStatLineToEn } from '@webpob/i18n';
import type { ModDB } from './modDb.js';

/** Item grants with level progression accept PoE 2 skill levels even without a public gem. */
export function isSingleLevelSkill(def: GemDefinition & { maxLevel?: number }): boolean {
  return (def.maxLevel ?? 1) <= 1 && Object.keys(def.levelScaling ?? {}).length === 0;
}

const KNOWN_GEM_FILTER_TOKENS = new Set([
  'all',
  'active',
  'support',
  'spell',
  'attack',
  'melee',
  'projectile',
  'bow',
  'area',
  'minion',
  'aura',
  'curse',
  'herald',
  'movement',
  'warcry',
  'totem',
  'trap',
  'mine',
  'fire',
  'cold',
  'lightning',
  'physical',
  'chaos',
  'elemental',
  'strength',
  'dexterity',
  'intelligence',
  'vaal',
  'channelling',
  'duration',
  'brand',
  'strike',
  'slam',
  'corrupted',
  'nova',
  'plant',
  'grenade',
  'hazard',
  'shapeshift',
  'crossbow',
  'spear',
  'talisman',
  'quarterstaff',
  'mark',
  'orb',
  'banner',
  'companion',
  'persistent',
  'meta',
  'bear',
  'wolf',
  'wyvern',
  'command',
  'storm',
  'wind',
  'ammunition',
  'detonator',
  'payoff',
  'buff',
  'trigger',
  'invocation',
  'travel',
  'chaining',
  'remnant',
  'golem',
  'guard',
  'link',
  'blessing',
  'blink',
  'stance',
]);

const GEM_FILTER_TOKEN_ALIASES: Record<string, string> = {
  aoe: 'area',
  hex: 'curse',
  warcries: 'warcry',
  totems: 'totem',
  minions: 'minion',
  curses: 'curse',
  auras: 'aura',
  heralds: 'herald',
  brands: 'brand',
  traps: 'trap',
  mines: 'mine',
  golems: 'golem',
  strikes: 'strike',
  slams: 'slam',
  grenades: 'grenade',
  hazards: 'hazard',
  marks: 'mark',
  banners: 'banner',
  companions: 'companion',
  projectiles: 'projectile',
  attacks: 'attack',
  spells: 'spell',
  bows: 'bow',
  spears: 'spear',
  crossbows: 'crossbow',
  talismans: 'talisman',
  channeling: 'channelling',
  channelled: 'channelling',
  channeled: 'channelling',
};

/**
 * Normalizes a qualifier string (e.g. "Lightning Spell", "Physical Spell", "AoE", "Fire", "")
 * into a canonical "+"-delimited filter key (e.g. "lightning+spell", "area", "fire", "all"),
 * or returns `null` if it contains an unsupported/unmatched qualifier (e.g. "Corrupted" or specific skill name).
 */
export function normalizeGemFilterTokens(rawFilter?: string): string | null {
  if (!rawFilter || !rawFilter.trim()) return 'all';
  const tokens = rawFilter
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((tok) => tok !== 'all' && tok !== 'skill' && tok !== 'skills' && tok !== 'gem' && tok !== 'gems')
    .map((tok) => GEM_FILTER_TOKEN_ALIASES[tok] ?? tok);
  if (tokens.length === 0) return 'all';
  for (const tok of tokens) {
    if (!KNOWN_GEM_FILTER_TOKENS.has(tok)) return null;
  }
  return Array.from(new Set(tokens)).sort().join('+');
}

function gemMatchesToken(
  def: GemDefinition,
  token: string,
  opts?: { isCorrupted?: boolean },
): boolean {
  if (token === 'all') return true;
  if (token === 'active') return def.category === 'active';
  if (token === 'support') return def.category === 'support';
  if (token === 'corrupted') return Boolean(opts?.isCorrupted);
  const tagSet = new Set(def.tags.map((t) => t.toLowerCase()));
  if (token === 'strength') return def.color === 'red' || tagSet.has('strength');
  if (token === 'dexterity') return def.color === 'green' || tagSet.has('dexterity');
  if (token === 'intelligence') return def.color === 'blue' || tagSet.has('intelligence');

  if (tagSet.has(token)) return true;
  if (def.skillTypes?.some((st) => {
    const low = st.toLowerCase();
    if (low === token) return true;
    if (token === 'crossbow' && (low === 'crossbowskill' || low === 'crossbowammoskill')) return true;
    if (token === 'channelling' && low === 'channel') return true;
    if (token === 'companion' && low === 'createscompanion') return true;
    return false;
  })) {
    return true;
  }

  switch (token) {
    case 'spell':
      return (def.modFlags & ModFlag.Spell) !== 0 || (def.keywordFlags & KeywordFlag.Spell) !== 0;
    case 'attack':
      return (def.modFlags & ModFlag.Attack) !== 0 || (def.keywordFlags & KeywordFlag.Attack) !== 0;
    case 'melee':
      return (def.modFlags & ModFlag.Melee) !== 0;
    case 'projectile':
      return (def.modFlags & ModFlag.Projectile) !== 0;
    case 'bow':
      return (def.modFlags & ModFlag.Bow) !== 0;
    case 'area':
      return (def.modFlags & ModFlag.Area) !== 0;
    case 'fire':
      return (def.keywordFlags & KeywordFlag.Fire) !== 0;
    case 'cold':
      return (def.keywordFlags & KeywordFlag.Cold) !== 0;
    case 'lightning':
      return (def.keywordFlags & KeywordFlag.Lightning) !== 0;
    case 'physical':
      return (def.keywordFlags & KeywordFlag.Physical) !== 0;
    case 'chaos':
      return (def.keywordFlags & KeywordFlag.Chaos) !== 0;
    case 'elemental':
      return (
        tagSet.has('fire') ||
        tagSet.has('cold') ||
        tagSet.has('lightning') ||
        (def.keywordFlags & (KeywordFlag.Fire | KeywordFlag.Cold | KeywordFlag.Lightning)) !== 0
      );
    case 'minion':
      return (def.keywordFlags & KeywordFlag.Minion) !== 0 || Boolean(def.minionBase);
    case 'aura':
      return (def.keywordFlags & KeywordFlag.Aura) !== 0;
    case 'curse':
      return (def.keywordFlags & KeywordFlag.Curse) !== 0;
    case 'totem':
      return (def.keywordFlags & KeywordFlag.Totem) !== 0;
    case 'trap':
      return (def.keywordFlags & KeywordFlag.Trap) !== 0;
    case 'mine':
      return (def.keywordFlags & KeywordFlag.Mine) !== 0;
    case 'movement':
      return (def.keywordFlags & KeywordFlag.Movement) !== 0;
    case 'warcry':
      return (def.keywordFlags & KeywordFlag.Warcry) !== 0;
    default:
      return false;
  }
}

export function gemMatchesFilterKey(
  def: GemDefinition,
  filterKey: string,
  opts?: { isCorrupted?: boolean },
): boolean {
  if (filterKey === 'all') return true;
  const normalizeName = (value: string) => value.replace(/^name:/, '').replace(/\+/g, ' ').replace(/[’`]/g, "'").trim().toLowerCase();
  const exactTarget = normalizeName(filterKey);
  if ([def.name.en, def.name.zh, def.name.zhTw].some(name => name && normalizeName(name) === exactTarget)) return true;
  if (def.game === 'poe2') {
    if (/^(?:tamed companion|tame beast)$/.test(exactTarget) && /^(?:tame beast|tamed companion|companion:)/i.test(def.name.en)) return true;
    if (/^(?:summon spectre|bind spectre)$/.test(exactTarget) && /^(?:bind spectre|summon spectre|spectre:)/i.test(def.name.en)) return true;
    const namedSkills = new Set(['blink', 'elemental storm', 'quarterstaff strike', 'lightning spear', 'spell totem', 'tamed companion', 'summon spectre']);
    if (namedSkills.has(exactTarget) || (!KNOWN_GEM_FILTER_TOKENS.has(exactTarget) && getGemsForGame('poe2').some(gem => gem.category === 'active' && [gem.name.en, gem.name.zh, gem.name.zhTw].some(name => name && normalizeName(name) === exactTarget)))) return false;
  }
  const tokens = filterKey.split('+');
  if (tokens.every((tok) => KNOWN_GEM_FILTER_TOKENS.has(tok))) {
    for (const tok of tokens) {
      if (!gemMatchesToken(def, tok, opts)) return false;
    }
    return true;
  }
  // Specific skill name filter (e.g. GemLevel:smite, GemLevel:earthshatter, GemLevel:penance+brand)
  const target = filterKey
    .replace(/^name:/, '')
    .replace(/\+/g, ' ')
    .replace(/[’`]/g, "'")
    .trim()
    .toLowerCase();
  if (!target) return false;
  const gemLower = def.name.en
    .replace(/[’`]/g, "'")
    .trim()
    .toLowerCase()
    .replace(/\s+support$/i, '');
  const gemNoVaal = gemLower
    .replace(/^vaal\s+impurity\s+of\s+/i, 'purity of ')
    .replace(/^vaal\s+/i, '');
  const gemBaseTransfigured = def.game !== 'poe2' ? gemNoVaal.replace(/\s+of\s+.+$/i, '') : gemNoVaal;
  return gemLower === target || gemNoVaal === target || gemBaseTransfigured === target;
}

export interface SocketedGemBonusRule {
  kind: 'level' | 'quality';
  filterKey: string;
  activeOnly: boolean;
  supportOnly: boolean;
  value: number;
}

function interpolateSocketedRange(raw: string): string {
  const rangeMatch = raw.match(/\{range:([0-9.]+)\}/i);
  const ratio = rangeMatch ? Math.min(1, Math.max(0, Number(rangeMatch[1]))) : 0.5;
  return raw.replace(
    /([+-])\((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)/g,
    (_, sign: string, minStr: string, maxStr: string) => {
      const min = Number(minStr);
      const max = Number(maxStr);
      const val = Math.round(min + (max - min) * ratio);
      return `${sign}${val}`;
    },
  );
}

/**
 * Extracts `+N to Level of Socketed [...] Gems` and `+N% to Quality of Socketed [...] Gems`
 * from an item's implicit + explicit mod lines (scoped strictly to gems socketed in that slot).
 */
export function parseSocketedGemBonuses(lines: readonly string[]): SocketedGemBonusRule[] {
  const rules: SocketedGemBonusRule[] = [];
  for (const raw of lines) {
    const line = normalizeStatLineToEn(interpolateSocketedRange(raw));
    if (!line) continue;

    // +N / -N to Level of Socketed [Filter] [Active Skill | Skill | Support |] Gems
    let m = line.match(
      /^([+-]\d+) to Level of Socketed (?:([A-Za-z ]+?) )?(Active Skill |Skill |Support )?Gems?$/i,
    );
    if (m) {
      const val = Number(m[1]);
      const rawFilter = (m[2] ?? '').trim();
      const scopeRaw = (m[3] ?? '').trim().toLowerCase();
      const filterKey = normalizeGemFilterTokens(rawFilter);
      if (filterKey && val !== 0) {
        rules.push({
          kind: 'level',
          filterKey,
          activeOnly: scopeRaw === 'active skill' || scopeRaw === 'skill',
          supportOnly: scopeRaw === 'support' || filterKey.split('+').includes('support'),
          value: val,
        });
      }
      continue;
    }

    // +N% / -N% to Quality of Socketed [Filter] [Active Skill | Skill | Support |] Gems
    m = line.match(
      /^([+-]\d+)% to Quality of Socketed (?:([A-Za-z ]+?) )?(Active Skill |Skill |Support )?Gems?$/i,
    );
    if (m) {
      const val = Number(m[1]);
      const rawFilter = (m[2] ?? '').trim();
      const scopeRaw = (m[3] ?? '').trim().toLowerCase();
      const filterKey = normalizeGemFilterTokens(rawFilter);
      if (filterKey && val !== 0) {
        rules.push({
          kind: 'quality',
          filterKey,
          activeOnly: scopeRaw === 'active skill' || scopeRaw === 'skill',
          supportOnly: scopeRaw === 'support' || filterKey.split('+').includes('support'),
          value: val,
        });
      }
    }
  }
  return rules;
}

/**
 * Evaluates total global + socketed gem level & quality bonuses for a specific gem.
 */
export function resolveGemBonuses(
  def: GemDefinition,
  globalDb: ModDB,
  socketedRules: readonly SocketedGemBonusRule[],
  opts?: { isCorrupted?: boolean; excludedLevelSource?: string },
): { levelBonus: number; qualityBonus: number } {
  let levelBonus = 0;
  let qualityBonus = 0;

  // 1. Global bonuses (`+N to Level of all ... Skill Gems / Skills`, `+N% to Quality of all Skill Gems`)
  // Global "Skill Gems / Skills" mods apply to active skill gems (including auras/curses/heralds),
  // unless specifically scoped to Support Gems (`GemLevelSup:`).
  if (def.category === 'active') {
    for (const [key, mods] of globalDb.entriesByPrefix('GemLevel:')) {
      const filterKey = key.slice('GemLevel:'.length);
      if (!gemMatchesFilterKey(def, filterKey, opts)) continue;
      for (const m of mods) {
        if (opts?.excludedLevelSource &&
          (m.source.includes(opts.excludedLevelSource) || m.source.startsWith('Quiver Effect ('))) continue;
        if (m.type === 'BASE' && typeof m.value === 'number') {
          levelBonus += m.value;
        }
      }
    }
    for (const [key, mods] of globalDb.entriesByPrefix('GemQuality:')) {
      const filterKey = key.slice('GemQuality:'.length);
      if (!gemMatchesFilterKey(def, filterKey, opts)) continue;
      for (const m of mods) {
        if (m.type === 'BASE' && typeof m.value === 'number') {
          qualityBonus += m.value;
        }
      }
    }
  } else if (def.category === 'support') {
    for (const [key, mods] of globalDb.entriesByPrefix('GemLevelSup:')) {
      const filterKey = key.slice('GemLevelSup:'.length);
      if (!gemMatchesFilterKey(def, filterKey, opts)) continue;
      for (const m of mods) {
        if (m.type === 'BASE' && typeof m.value === 'number') {
          levelBonus += m.value;
        }
      }
    }
  }

  // 2. Socketed item bonuses (`+N to Level of Socketed ... Gems`)
  for (const rule of socketedRules) {
    if (rule.activeOnly && def.category !== 'active') continue;
    if (rule.supportOnly && def.category !== 'support') continue;
    if (!gemMatchesFilterKey(def, rule.filterKey, opts)) continue;
    if (rule.kind === 'level') {
      levelBonus += rule.value;
    } else {
      qualityBonus += rule.value;
    }
  }

  return { levelBonus, qualityBonus };
}

/**
 * Resolves the gem level and quality bonus granted by a linked support gem
 * (e.g. PoE 2 `Cold/Fire/Lightning/Chaos/Physical/Minion Mastery`, `Esh's Prowess`,
 * `Uhtred's Omen` / `Uhtred's Augury` / `Uhtred's Exodus`, `Dialla's Desire`,
 * or PoE 1 `Empower` / `Enhance`) to a specific supported target gem.
 * Works uniformly for direct active skills as well as Meta / Spell Totem / Triggered skills.
 */
export function resolveSupportGemLevelBonus(
  supportDef: GemDefinition,
  targetDef: GemDefinition,
  supportLevel = 1,
  opts?: { isCorrupted?: boolean },
): { levelBonus: number; qualityBonus: number } {
  // 0. Classic PoE 1 Empower / Enhance level-scaled support bonuses MUST run before static
  // `compiledMods` (which store a single reference-level snapshot such as Empower L3=+2,
  // Awakened Empower L20=+19, Enhance L3=+16%, Awakened Enhance L20=+152%). Strictly applies
  // to active skill gems only.
  if (supportDef.game === 'poe1') {
    const supName = supportDef.name.en.trim().toLowerCase();
    if (/^(?:awakened\s+)?empower(?:\s+support)?$/i.test(supName)) {
      return {
        levelBonus: targetDef.category === 'active' ? Math.max(0, supportLevel - 1) : 0,
        qualityBonus: 0,
      };
    }
    if (/^(?:awakened\s+)?enhance(?:\s+support)?$/i.test(supName)) {
      return {
        levelBonus: 0,
        qualityBonus: targetDef.category === 'active' ? Math.max(0, supportLevel - 1) * 8 : 0,
      };
    }
  }

  let levelBonus = 0;
  let qualityBonus = 0;

  let matchedCompiledLevel = false;
  let matchedCompiledQuality = false;

  // 1. Structured compiledMods (`SupportedGemLevel`, `SupportedGemLevel:<Tag>`, `SupportedGemQuality`)
  for (const mod of supportDef.compiledMods ?? []) {
    if (mod.type !== 'BASE' || typeof mod.value !== 'number' || mod.value === 0) continue;
    if (mod.name === 'SupportedGemLevel') {
      levelBonus += mod.value;
      matchedCompiledLevel = true;
    } else if (mod.name.startsWith('SupportedGemLevel:')) {
      const rawTag = mod.name.slice('SupportedGemLevel:'.length);
      const filterKey = normalizeGemFilterTokens(rawTag) ?? rawTag.trim().toLowerCase();
      if (filterKey && gemMatchesFilterKey(targetDef, filterKey, opts)) {
        levelBonus += mod.value;
        matchedCompiledLevel = true;
      }
    } else if (mod.name === 'SupportedGemQuality') {
      qualityBonus += mod.value;
      matchedCompiledQuality = true;
    } else if (mod.name.startsWith('SupportedGemQuality:')) {
      const rawTag = mod.name.slice('SupportedGemQuality:'.length);
      const filterKey = normalizeGemFilterTokens(rawTag) ?? rawTag.trim().toLowerCase();
      if (filterKey && gemMatchesFilterKey(targetDef, filterKey, opts)) {
        qualityBonus += mod.value;
        matchedCompiledQuality = true;
      }
    }
  }

  // 2. Fallback to stat text lines (`+N to Level of Supported [Tag] Skills/Gems`, `+N% to Quality of Supported ...`)
  if (!matchedCompiledLevel || !matchedCompiledQuality) {
    for (const raw of supportDef.stats ?? []) {
      const line = normalizeStatLineToEn(raw);
      if (!line) continue;
      if (!matchedCompiledLevel) {
        const mLv = line.match(
          /^\+(\d+) to Level of Supported (?:([A-Za-z ]+?) )?(?:Active )?(?:Skill )?(?:Gems?|Skills?)$/i,
        );
        if (mLv) {
          const filterKey = normalizeGemFilterTokens(mLv[2]);
          if (filterKey && gemMatchesFilterKey(targetDef, filterKey, opts)) {
            levelBonus += Number(mLv[1]);
          }
          continue;
        }
      }
      if (!matchedCompiledQuality) {
        const mQual = line.match(
          /^\+(\d+)% to Quality of Supported (?:([A-Za-z ]+?) )?(?:Active )?(?:Skill )?(?:Gems?|Skills?)$/i,
        );
        if (mQual) {
          const filterKey = normalizeGemFilterTokens(mQual[2]);
          if (filterKey && gemMatchesFilterKey(targetDef, filterKey, opts)) {
            qualityBonus += Number(mQual[1]);
          }
        }
      }
    }
  }

  return { levelBonus, qualityBonus };
}
