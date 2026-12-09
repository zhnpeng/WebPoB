import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLuaTable } from './luaParser.js';

export type GameId = 'poe1' | 'poe2';

export const POE1_CLASS_IDS = [
  'Marauder',
  'Duelist',
  'Ranger',
  'Shadow',
  'Witch',
  'Templar',
  'Scion',
] as const;

export const POE2_CLASS_IDS = [
  'Sorceress',
  'Witch',
  'Druid',
  'Warrior',
  'Monk',
  'Ranger',
  'Mercenary',
  'Huntress',
] as const;

export interface GemArchetypeInput {
  id?: string;
  game: GameId;
  en: string;
  cat: 'active' | 'support';
  color: 'red' | 'green' | 'blue' | 'white';
  tags: string[];
  attr?: [number, number, number];
  tier?: number;
  gtype?: string;
  wreq?: string;
  iconFile?: string;
}

export function classifyPoe1GemClasses(input: GemArchetypeInput): string[] {
  const [rawStr, rawDex, rawInt] = input.attr ?? [0, 0, 0];
  let str = rawStr;
  let dex = rawDex;
  let int = rawInt;
  const tagSet = new Set(input.tags.map((t) => t.toLowerCase()));

  if (str === 0 && dex === 0 && int === 0) {
    if (tagSet.has('strength') || input.color === 'red') str = 100;
    if (tagSet.has('dexterity') || input.color === 'green') dex = 100;
    if (tagSet.has('intelligence') || input.color === 'blue') int = 100;
  }

  // Unattributed white active skills (e.g. Abberath's Fury, Aspect of the Cat, item procs)
  // belong only to All / Scion so they never pollute class tabs alphabetically.
  if (str === 0 && dex === 0 && int === 0) {
    return input.cat === 'support' ? [...POE1_CLASS_IDS] : ['Scion'];
  }

  // Tri-attribute real gems (e.g. Portal, Elemental Hit 33/33/34, Awakened/Exceptional 250/250/250)
  if (str > 0 && dex > 0 && int > 0) {
    return [...POE1_CLASS_IDS];
  }

  const out = new Set<string>();
  if (str >= 60) out.add('Marauder');
  if ((str > 0 && dex > 0) || str >= 75 || dex >= 75) out.add('Duelist');
  if (dex >= 60) out.add('Ranger');
  if ((dex > 0 && int > 0) || dex >= 75 || int >= 75) out.add('Shadow');
  if (int >= 60) out.add('Witch');
  if ((str > 0 && int > 0) || str >= 75 || int >= 75) out.add('Templar');
  out.add('Scion');

  return POE1_CLASS_IDS.filter((id) => out.has(id));
}

export function hasAffirmativeTalismanRequirement(weaponReq: string): boolean {
  return /(?:^|[\s,])talisman\b/i.test(weaponReq);
}

export function classifyPoe2GemClasses(input: GemArchetypeInput): string[] {
  const [str, dex, int] = input.attr ?? [0, 0, 0];
  const hasAttr = str > 0 || dex > 0 || int > 0;
  const isCuttable = (input.tier ?? 0) > 0;
  const tagSet = new Set(input.tags.map((t) => t.toLowerCase()));
  const wreq = (input.wreq ?? '').toLowerCase();
  const gtype = (input.gtype ?? '').toLowerCase();
  const enTrim = input.en.trim();
  const idLower = (input.id ?? '').toLowerCase();
  const icon = (input.iconFile ?? '').trim();

  const ordered = (set: Set<string>): string[] => POE2_CLASS_IDS.filter((id) => set.has(id));

  // Ascendancy-specific overrides before weapon/unarmed fallback
  if (idLower.includes('concoction') || /\bConcoction$/i.test(enTrim)) return ['Ranger'];
  if (/^Archon of Chayula$|^Into the Breach$/i.test(enTrim) || idLower.includes('chayula')) return ['Monk'];
  if (/^Ancestral Spirits$/i.test(enTrim)) return ['Warrior'];
  if (/^Apocalypse$/i.test(enTrim)) return ['Druid'];

  // Weapon / explicit family match (applies to cuttable gems, attributed gems, or non-white gems)
  if (isCuttable || hasAttr || input.cat === 'support' || input.color !== 'white') {
    const weaponMatched = new Set<string>();
    if (hasAffirmativeTalismanRequirement(wreq) || gtype === 'shapeshift' || tagSet.has('talisman') || tagSet.has('shapeshift')) {
      weaponMatched.add('Druid');
    }
    if (wreq.includes('mace') || wreq.includes('shield')) {
      weaponMatched.add('Warrior');
    }
    if (wreq.includes('quarterstaff') || (wreq === 'unarmed' && (isCuttable || hasAttr)) || tagSet.has('quarterstaff')) {
      weaponMatched.add('Monk');
    }
    if (/\bbow\b/.test(wreq) || tagSet.has('bow')) {
      weaponMatched.add('Ranger');
    }
    if (
      wreq.includes('crossbow') ||
      gtype === 'banner' ||
      tagSet.has('crossbow') ||
      tagSet.has('ammunition') ||
      tagSet.has('grenade')
    ) {
      weaponMatched.add('Mercenary');
    }
    if (wreq.includes('spear') || tagSet.has('spear')) {
      weaponMatched.add('Huntress');
    }
    if (weaponMatched.size > 0) {
      return ordered(weaponMatched);
    }
  }

  if (input.cat === 'support') {
    const sup = new Set<string>();
    const hasStr = str > 0 || tagSet.has('strength') || (!hasAttr && input.color === 'red');
    const hasDex = dex > 0 || tagSet.has('dexterity') || (!hasAttr && input.color === 'green');
    const hasInt = int > 0 || tagSet.has('intelligence') || (!hasAttr && input.color === 'blue');
    if (hasStr) {
      sup.add('Warrior');
      sup.add('Mercenary');
      sup.add('Druid');
    }
    if (hasDex) {
      sup.add('Ranger');
      sup.add('Huntress');
      sup.add('Mercenary');
      sup.add('Monk');
    }
    if (hasInt) {
      sup.add('Sorceress');
      sup.add('Witch');
      sup.add('Monk');
      sup.add('Druid');
    }
    if (sup.size === 0) {
      return [...POE2_CLASS_IDS];
    }
    return ordered(sup);
  }

  // Unattributed Tier-0 white active skills are item/monster/internal procs (e.g. Basic Bolt, Animus Splinters):
  // keep them only in "All" unless their official GGG SkillIcon explicitly prefixes a class name.
  if (!isCuttable && !hasAttr && input.color === 'white') {
    if (/^Sorceress/i.test(icon)) return ['Sorceress'];
    if (/^Witch/i.test(icon)) return ['Witch'];
    if (/^Druid/i.test(icon)) return ['Druid'];
    if (/^Warrior/i.test(icon)) return ['Warrior'];
    if (/^Monk/i.test(icon)) return ['Monk'];
    if (/^Ranger/i.test(icon)) return ['Ranger'];
    if (/^Mercenary/i.test(icon)) return ['Mercenary'];
    if (/^Huntress/i.test(icon)) return ['Huntress'];
    return [];
  }

  // Official GGG SkillIcons class prefixes (excluding Firestorm which reuses PoE 1 WitchFirestorm.dds)
  if (/^Firestorm$/i.test(enTrim)) return ['Sorceress'];
  if (/^Sorceress/i.test(icon)) return ['Sorceress'];
  if (/^Witch/i.test(icon)) return ['Witch'];
  if (/^Druid/i.test(icon)) return ['Druid'];
  if (/^Warrior/i.test(icon)) return ['Warrior'];
  if (/^Monk/i.test(icon)) return ['Monk'];
  if (/^Ranger/i.test(icon)) return ['Ranger'];
  if (/^Mercenary/i.test(icon)) return ['Mercenary'];
  if (/^Huntress/i.test(icon)) return ['Huntress'];

  // Attribute ratio & mechanic classification for active / spirit skills
  if ((str > 0 && dex === 0 && int === 0) || gtype === 'warcry') return ['Warrior'];
  if (str > 0 && dex > 0 && int === 0) return ['Mercenary'];
  if (str === 0 && dex > 0 && int > 0) return ['Monk'];
  if (str > 0 && dex === 0 && int > 0) {
    if (str > int) return ['Warrior', 'Druid'];
    if (int > str) return ['Sorceress', 'Witch'];
    return ['Druid'];
  }
  if (str === 0 && dex > 0 && int === 0) {
    if (/^Bloodhound's Mark$/i.test(enTrim) || (tagSet.has('companion') && !/^Rhoa Mount$/i.test(enTrim))) {
      return ['Huntress'];
    }
    if (/^(?:Sniper's Mark|Voltaic Mark|Rhoa Mount|Alchemist's Boon)$/i.test(enTrim)) {
      return ['Ranger'];
    }
    return ['Ranger', 'Huntress'];
  }
  if (str === 0 && dex === 0 && int > 0) {
    const hasEle = tagSet.has('fire') || tagSet.has('cold') || tagSet.has('lightning');
    if (
      gtype === 'minion' ||
      tagSet.has('minion') ||
      tagSet.has('chaos') ||
      (tagSet.has('physical') && !hasEle) ||
      /^(?:Temporal Chains|Enfeeble|Blasphemy|Vulnerability)$/i.test(enTrim)
    ) {
      return ['Witch'];
    }
    if (hasEle) return ['Sorceress'];
    return ['Sorceress', 'Witch'];
  }

  // Colored fallback when attr is absent (e.g. offline/curated active gems)
  if (input.color === 'red') return ['Warrior'];
  if (input.color === 'green') {
    return tagSet.has('spear') || tagSet.has('melee') ? ['Huntress'] : ['Ranger', 'Huntress'];
  }
  if (input.color === 'blue') {
    const hasEle = tagSet.has('fire') || tagSet.has('cold') || tagSet.has('lightning');
    if (tagSet.has('minion') || tagSet.has('chaos')) return ['Witch'];
    if (hasEle) return ['Sorceress'];
    return ['Sorceress', 'Witch'];
  }
  return [];
}

export function classifyGemClasses(input: GemArchetypeInput): string[] {
  return input.game === 'poe2' ? classifyPoe2GemClasses(input) : classifyPoe1GemClasses(input);
}

interface RawLuaGem {
  name?: string;
  variantId?: string;
  grantedEffectId?: string;
  reqStr?: number;
  reqDex?: number;
  reqInt?: number;
  Tier?: number;
  gemType?: string;
  weaponRequirements?: string;
  tags?: Record<string, boolean>;
}

function normalizeGemKey(name: string): string {
  return name.toLowerCase().trim().replace(/\s+support$/i, '');
}

export function extractSkillIconsFromLua(txt: string): Map<string, string> {
  const icons = new Map<string, string>();
  const blockRe = /^skills\["([^"]+)"\]\s*=\s*\{([\s\S]*?)^\}/gm;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(txt)) !== null) {
    const skillId = m[1]!;
    const body = m[2] ?? '';
    const iconMatch = /^\ticon\s*=\s*"([^"]*)"/m.exec(body);
    const iconBase = (iconMatch?.[1] ?? '').split('/').pop() ?? '';
    if (iconBase) icons.set(skillId, iconBase);
  }
  return icons;
}

function loadPoe2SkillIcons(pob2Dir: string): Map<string, string> {
  const icons = new Map<string, string>();
  const skillsDir = path.join(pob2Dir, 'src/Data/Skills');
  if (!fs.existsSync(skillsDir)) return icons;
  for (const file of ['act_int.lua', 'act_dex.lua', 'act_str.lua', 'minion.lua', 'other.lua']) {
    const full = path.join(skillsDir, file);
    if (!fs.existsSync(full)) continue;
    for (const [skillId, iconBase] of extractSkillIconsFromLua(fs.readFileSync(full, 'utf8'))) {
      icons.set(skillId, iconBase);
    }
  }
  return icons;
}

export function enrichGemsFileFromUpstream(params: {
  game: GameId;
  gemsJsonPath: string;
  upstreamPobDir: string;
}): { total: number; matchedLua: number; fallbackClassified: number } {
  const { game, gemsJsonPath, upstreamPobDir } = params;
  const gemsLuaPath = path.join(upstreamPobDir, 'src/Data/Gems.lua');
  const rawTable = parseLuaTable(fs.readFileSync(gemsLuaPath, 'utf8')) as Record<string, RawLuaGem>;
  const icons = game === 'poe2' ? loadPoe2SkillIcons(upstreamPobDir) : new Map<string, string>();

  const byKey = new Map<string, RawLuaGem>();
  const byNameAnyCat = new Map<string, RawLuaGem>();
  const byVariant = new Map<string, RawLuaGem>();
  for (const [luaId, entry] of Object.entries(rawTable)) {
    if (!entry || typeof entry !== 'object') continue;
    const en = String(entry.name ?? '').trim();
    const isSup = Boolean(entry.tags?.support || /support$/i.test(en));
    if (en) {
      const norm = normalizeGemKey(en);
      const catKey = `${isSup ? 'support' : 'active'}:${norm}`;
      if (!byKey.has(catKey)) byKey.set(catKey, entry);
      if (!byNameAnyCat.has(norm)) byNameAnyCat.set(norm, entry);
    }
    for (const alt of [luaId, entry.variantId, entry.grantedEffectId]) {
      if (alt) {
        const clean = alt.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!byVariant.has(clean)) byVariant.set(clean, entry);
      }
    }
  }

  const payload = JSON.parse(fs.readFileSync(gemsJsonPath, 'utf8')) as {
    game: GameId;
    count: number;
    gems: Array<Record<string, unknown>>;
  };

  let matchedLua = 0;
  let fallbackClassified = 0;

  for (const gem of payload.gems) {
    const id = String(gem.id ?? '');
    const en = String(gem.en ?? '');
    const cat = (gem.cat === 'support' ? 'support' : 'active') as 'active' | 'support';
    const color = (gem.color as 'red' | 'green' | 'blue' | 'white') ?? 'white';
    const tags = Array.isArray(gem.tags) ? (gem.tags as string[]) : [];
    const strippedId = id.replace(/^poe[12]_/i, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const altIds = Array.isArray(gem.altIds) ? (gem.altIds as string[]) : [];
    const normName = normalizeGemKey(en);

    let lua =
      byKey.get(`${cat}:${normName}`) ??
      byVariant.get(strippedId) ??
      (cat === 'active' ? byNameAnyCat.get(normName) : undefined);
    if (!lua) {
      for (const alt of altIds) {
        const hit = byVariant.get(alt.toLowerCase().replace(/[^a-z0-9]/g, ''));
        if (hit) {
          lua = hit;
          break;
        }
      }
    }

    let attr: [number, number, number] | undefined;
    let tier: number | undefined;
    let gtype: string | undefined;
    let wreq: string | undefined;
    let iconFile: string | undefined;

    if (lua) {
      matchedLua++;
      const s = Number(lua.reqStr ?? 0);
      const d = Number(lua.reqDex ?? 0);
      const i = Number(lua.reqInt ?? 0);
      if (s > 0 || d > 0 || i > 0) attr = [s, d, i];
      if (game === 'poe2') {
        const t = Number(lua.Tier ?? 0);
        if (t > 0) tier = t;
        if (typeof lua.gemType === 'string' && lua.gemType.trim()) gtype = lua.gemType.trim();
        if (typeof lua.weaponRequirements === 'string' && lua.weaponRequirements.trim()) {
          wreq = lua.weaponRequirements.trim();
        }
        if (lua.grantedEffectId) iconFile = icons.get(lua.grantedEffectId);
      }
    } else {
      fallbackClassified++;
    }

    const cls = classifyGemClasses({
      id,
      game,
      en,
      cat,
      color,
      tags,
      attr,
      tier,
      gtype,
      wreq,
      iconFile,
    });

    if (attr) gem.attr = attr;
    else delete gem.attr;
    if (tier !== undefined && tier > 0) gem.tier = tier;
    else delete gem.tier;
    if (gtype) gem.gtype = gtype;
    else delete gem.gtype;
    if (wreq) gem.wreq = wreq;
    else delete gem.wreq;
    gem.cls = cls;
  }

  fs.writeFileSync(gemsJsonPath, JSON.stringify(payload), 'utf8');
  return { total: payload.gems.length, matchedLua, fallbackClassified };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(__dirname, '../../..');
  const dataDir = path.join(repoRoot, 'apps/web/public/data');
  const cacheDir = path.join(repoRoot, '.cache');

  const r1 = enrichGemsFileFromUpstream({
    game: 'poe1',
    gemsJsonPath: path.join(dataDir, 'poe1-gems.json'),
    upstreamPobDir: path.join(cacheDir, 'upstream-pob'),
  });
  console.log('PoE 1 gems enriched:', r1);

  const r2 = enrichGemsFileFromUpstream({
    game: 'poe2',
    gemsJsonPath: path.join(dataDir, 'poe2-gems.json'),
    upstreamPobDir: path.join(cacheDir, 'upstream-pob2'),
  });
  console.log('PoE 2 gems enriched:', r2);
}
