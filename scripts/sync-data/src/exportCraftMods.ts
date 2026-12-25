/** Offline, deterministic export of upstream PoB equipment bases and crafting tables. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type { GameId, WeaponBaseStats } from '@webpob/core';
import type { CompactBaseItemsPayload } from '../../../packages/data/src/baseItems.js';
import type { CompactItemModsPayload } from '../../../packages/data/src/itemMods.js';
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
  'Shield', 'Buckler', 'Targe', 'Crest Shield', 'Tower Shield', 'Focus', 'Quiver', 'Wand', 'Staff', 'Quarterstaff', 'Warstaff', 'Bow', 'Crossbow',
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
  if (['TowerShield', 'Targe', 'CrestShield'].includes(type.replaceAll(' ', ''))) return 'shield';
  if (type === 'Trap' || type === 'TrapTool') return 'trap';
  return type.toLowerCase().replace(/ /g, '_');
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
  // Implicits share the character affix ID protocol but are never selectable
  // prefix/suffix families, so keep them in a separate lookup.
  const exclusive = game === 'poe2' ? await readTable(dir, 'ModItemExclusive.lua') : {};
  const implicitMods = Object.fromEntries(Object.entries(exclusive)
    .filter(([id, mod]) => id.includes('Implicit') && templateOf(mod))
    .map(([id, mod]) => [id, { template: templateOf(mod), tags: list(mod.modTags) }]));
  const bloodmarked = game === 'poe2' ? await readTable(dir, 'ModBloodmarked.lua') : {};
  const corrupted = await readTable(dir, 'ModCorrupted.lua');
  const essence = await readTable(dir, 'Essence.lua');
  const master = game === 'poe1' ? await readTable(dir, 'ModMaster.lua') : {};
  const allMods = [...Object.values(explicit), ...Object.values(veiled), ...Object.values(corrupted), ...Object.values(master), ...Object.values(bloodmarked)] as Lua[];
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
    for (const tag of Object.keys(base.tags ?? {}).filter(keepTag)) equipmentTags.add(tag);
    equipmentTags.add(typeTag(base.type));
  }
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
  if (!process.argv.includes('--mods-only')) await fs.writeFile(baseFile, JSON.stringify(payload) + '\n');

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
    // PoB2 v0.26.0 has an unresolved stat-description formatter here.
    // GGG 1.0.0.1 Mods.dat Stat2Value is [8, 15] for this modifier.
    const rawTemplate = templateOf(mod);
    const template = id === 'AbyssModShieldUlamanSuffixLightningTakenAsPhysAndGlancingWhileActiveBlocking'
      ? rawTemplate.replace('{0:+%}%', '(8-15)%') : rawTemplate;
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
    // Staff and wand Alloys can have the same group and wording, but are
    // distinct currency outcomes, never successive tiers of one affix.
    const key = `${pool}:${kind}:${group}:${pool === 'alloy' ? id : signature(template)}`;
    const family = groups.get(key) ?? { pool, kind, group, rows: [] };
    family.rows.push({ tier: { id, tier: 0, ilvl, template, ...(pool === 'bloodmarked' ? { fractured: true } : {}), ...(softWraps.length ? { softWraps } : {}),
      ...(mod.affix ? { affix: mod.affix } : {}) }, wk: sorted(wk), ek: sorted(ek), tags: list(mod.modTags) });
    groups.set(key, family);
  };
  for (const [id, mod] of Object.entries(explicit) as [string, Lua][]) {
    if (!['Prefix', 'Suffix'].includes(mod.type)) continue;
    const inf = weights(mod, 'influence');
    if (game === 'poe1') for (const { wk, ek } of inf) add(id, mod, 'influence', wk, ek);
    if (/^Essence/i.test(id) || (game === 'poe2' && id.startsWith('Alloy')) ||
        (game === 'poe1' && (/delve/i.test(id) || inf.length))) continue;
    for (const { wk, ek } of weights(mod)) add(id, mod, 'base', wk, ek);
  }
  for (const [id, mod] of Object.entries(bloodmarked) as [string, Lua][]) {
    // Puppet Master uses the US spelling in the upstream weight table.
    const weightKey = list(mod.weightKey).map(key => key === 'scepter' ? 'sceptre' : key);
    for (const { wk, ek } of weights({ ...mod, weightKey })) add(id, mod, 'bloodmarked', wk, ek);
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
  for (const [id, tags] of essenceMods) add(id, explicit[id], 'essence', [...tags]);
  const specialIds = new Set<string>();
  if (game === 'poe2') {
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
        add(mod.id, { ...mod.s, group: mod.g, type: 'Prefix', level: mod.lv, affix: mod.a }, 'essence', ['body_armour']);
      }
      if (mod.p !== 'alloy') continue;
      const wk: string[] = [], ek: string[] = [];
      for (const [tag, weight] of mod.wk ?? []) {
        if (tag === 'default') break;
        (weight > 0 ? wk : ek).push(tag);
      }
      if (wk.length) add(mod.id, explicit[mod.id], 'alloy', wk, ek);
    }
  }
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
  // Coin families use synthetic group IDs and slot routing. Preserve them
  // independently of ordinary equipment weights (upstream coins use default=1).
  if (game === 'poe2') {
    const file = path.join(OUTPUT_DIR, 'poe2-craft-mods.json');
    const previous = JSON.parse(await fs.readFile(file, 'utf8')) as { families: CraftModFamily[] };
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
    families.push(...previous.families.filter(f => f.weightKeys.includes('prosperos_coin')));
    families.sort((a, b) => a.id.localeCompare(b.id));
  }
  const finalFamilies = families;
  await fs.writeFile(path.join(OUTPUT_DIR, `${game}-craft-mods.json`), JSON.stringify({ game, version: game === 'poe1' ? '3_30' : '1_0', families: finalFamilies, ...(game === 'poe2' ? { implicitMods } : {}) }) + '\n');
  console.log(game, JSON.stringify(Object.fromEntries(sorted(finalFamilies.map(f => f.pool)).map(pool => [pool, {
    families: finalFamilies.filter(f => f.pool === pool).length,
    tiers: finalFamilies.filter(f => f.pool === pool).reduce((n, f) => n + f.tiers.length, 0),
  }]))));
}

const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(path.resolve(invokedPath)).href) {
  void (async () => {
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
