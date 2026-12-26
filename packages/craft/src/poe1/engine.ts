import type { Item, ItemModLine } from '@webpob/core';
import {
  evaluateModSpawnTag, getBaseItemStats, getCraftMetaForGame, getEssencesForGame,
  getItemModsForGame, listBaseItemsForGame, modBelongsToPool,
  type CompactItemModEntry as Mod, type ItemModPoolId,
} from '@webpob/data';
import { localizeStatLine } from '@webpob/i18n';
import { applyRollsToTemplateLines, makeAffixUid } from '../rolls.js';
import type { CraftRng, MotherAffixGroup, PoolProbabilityReport } from '../types.js';
import { POE1_CONQUEROR_EXALT_DEFS, POE1_CURRENCY_DEFS, POE1_ELDRITCH_CURRENCY_DEFS, POE1_FOSSIL_DEFS } from './constants.js';
import type {
  Poe1BlankItemOptions, Poe1CraftActionPayload as Action, Poe1CraftAffix as Affix,
  Poe1CraftDataContext as Context, Poe1CraftExecutionResult, Poe1CraftingItemState as State,
  Poe1CraftValidationResult as Validation, Poe1EldritchImplicit as Implicit, Poe1EldritchTier,
  Poe1InfluenceType as Influence, Poe1PoolQueryOptions as Query,
} from './types.js';

type Side = 'P' | 'S';
const factions: Record<Influence, string> = {
  shaper: 'shaper', elder: 'elder', crusader: 'crusader', warlord: 'adjudicator', hunter: 'basilisk', redeemer: 'eyrie',
};
const influenceList = Object.keys(factions) as Influence[];
const influencePool = new Set<ItemModPoolId>(['influence']);
function modRequiredInfluences(mod: Mod | undefined): Influence[] {
  if (!mod || !modBelongsToPool(mod, influencePool)) return [];
  return influenceList.filter(i => mod.wk?.some(([k, w]) => w > 0 && k.endsWith('_' + factions[i])));
}
function affixInfluences(a: Affix, ctx: Context): Influence[] {
  const fromMod = modRequiredInfluences(ctx.modById.get(a.modId));
  if (fromMod.length) return fromMod;
  return a.isInfluence ? [a.isInfluence] : [];
}
const fossils = new Map(POE1_FOSSIL_DEFS.map(f => [f.id, f]));
const all = (s: State) => [...s.prefixes, ...s.suffixes];
const sideMods = (s: State, side: Side) => side === 'P' ? s.prefixes : s.suffixes;
const isMagicOnlyClass = (itemClass: string) => itemClass === 'Flask' || itemClass === 'Tincture';
const capacity = (s: State) => s.rarity === 'MAGIC' || isMagicOnlyClass(s.itemClass)
  ? 1 : s.itemClass.includes('Jewel') ? 2 : 3;
const hasSpace = (s: State, side: Side) => sideMods(s, side).length < capacity(s);
const hasEldritch = (s: State) => !!(s.exarchImplicit || s.eaterImplicit);
const baseTags = (s: State, ctx: Context) => {
  const base = ctx.bases[s.baseName];
  return new Set(['default', s.itemClass, ...base?.craftTags ?? [], ...base?.tags ?? []]);
};
function influenceSlot(s: State, ctx: Context) {
  return [...baseTags(s, ctx)].find(tag => tag.startsWith('inf_'))?.slice(4);
}
function activeTags(s: State, ctx: Context) {
  const tags = baseTags(s, ctx);
  for (const a of all(s)) for (const tag of a.addsTags ?? []) tags.add(tag);
  const slot = influenceSlot(s, ctx);
  if (slot) for (const inf of s.influences) tags.add(slot + '_' + factions[inf]);
  return tags;
}
function naturalPool(s: State, tags: Set<string>): ItemModPoolId {
  if (tags.has('abyss_jewel')) return 'abyss_jewel';
  if ([...tags].some(t => t.startsWith('expansion_jewel_'))) return 'cluster_jewel';
  if (s.itemClass === 'Jewel') return 'jewel';
  if (s.itemClass === 'Flask') return 'flask';
  if (s.itemClass === 'Tincture') return 'tincture';
  return 'item';
}

export function buildPoe1CraftDataContext(): Context | null {
  const meta = getCraftMetaForGame('poe1'), mods = getItemModsForGame('poe1');
  const bases = Object.fromEntries(listBaseItemsForGame('poe1').map(({ name, entry }) => [name, entry]));
  const essences = getEssencesForGame('poe1');
  if (!meta || !mods.length || !Object.values(bases).some(b => b.itemType)) return null;
  return {
    meta, bases, mods, essences,
    modById: new Map(mods.map(m => [m.id, m])),
    essenceById: new Map(essences.map(e => [e.id, e])),
  };
}

const range = /\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g;
function roll(lines: string[], rng: CraftRng) {
  return lines.flatMap(line => [...line.matchAll(range)].map(([, a, b]) => {
    const factor = 10 ** Math.max(...[a!, b!].map(n => n.split('.')[1]?.length ?? 0));
    const low = Math.round(Math.min(+a!, +b!) * factor), high = Math.round(Math.max(+a!, +b!) * factor);
    return (low + Math.floor(rng() * (high - low + 1))) / factor;
  }));
}

function render(mod: Mod, rolls: number[]) {
  const enLines = applyRollsToTemplateLines(mod.s, rolls);
  return {
    rolls, enLines,
    zhLines: mod.sz ? applyRollsToTemplateLines(mod.sz, rolls) : enLines.map(l => localizeStatLine(l, 'zh-CN', 'poe1')),
    zhTwLines: mod.stw ? applyRollsToTemplateLines(mod.stw, rolls) : enLines.map(l => localizeStatLine(l, 'zh-TW', 'poe1')),
  };
}
function affix(s: State, mod: Mod, rng: CraftRng, tierRank?: number, rolls = roll(mod.s, rng)): Affix {
  const modInfs = modRequiredInfluences(mod);
  return {
    uid: makeAffixUid(mod.id), modId: mod.id, pool: mod.p, side: mod.t === 'P' ? 'P' : 'S',
    group: mod.g, level: mod.lv, tierRank, affixName: mod.a, addsTags: mod.at, modTags: mod.tags,
    isInfluence: s.influences.find(i => modInfs.includes(i)) ?? modInfs[0],
    isCrafted: mod.p === 'crafted', isVeiled: mod.p === 'veiled', ...render(mod, rolls),
  };
}

export function createBlankPoe1CraftingItem(baseName: string, ctx: Context, opts: Poe1BlankItemOptions = {}): State {
  const base = ctx.bases[baseName];
  if (!base) throw new Error('Unknown PoE 1 base: ' + baseName);
  const itemClass = base.itemClass ?? base.itemType ?? 'Any';
  const slots: Record<string, State['slotType']> = {
    Ring: 'Ring 1', Belt: 'Belt', Amulet: 'Amulet', Shield: 'Weapon 2', Quiver: 'Weapon 2',
    Helmet: 'Helmet', 'Body Armour': 'Body Armour', Gloves: 'Gloves', Boots: 'Boots',
    Flask: 'Flask 1', Tincture: 'Flask 1',
  };
  const lines = base.implicit?.split('\n') ?? [];
  const requestedRarity = opts.rarity ?? 'NORMAL';
  const rarity = isMagicOnlyClass(itemClass) && requestedRarity === 'RARE' ? 'MAGIC' : requestedRarity;
  const s: State = {
    id: makeAffixUid('poe1_craft'), name: 'Crafted ' + baseName, baseName, itemClass, subType: base.subType,
    slotType: opts.slotType ?? slots[itemClass] ?? (base.weapon ? 'Weapon 1' : 'Any'),
    itemLevel: opts.itemLevel ?? 86, rarity, quality: 0,
    influences: [], implicits: applyRollsToTemplateLines(lines, roll(lines, () => 0.5)), prefixes: [], suffixes: [],
  };
  if (opts.influences?.length) {
    const check = validatePoe1CraftAction(s, { kind: 'set_influences', influences: opts.influences }, ctx);
    if (!check.valid) throw new Error(check.reasonEn);
    s.influences = [...opts.influences];
  }
  return s;
}

// Keep the canonical stat lines clean for calc. Structured provenance carries
// crafted/fractured/veiled/eldritch flags and item influences.
type BridgeItem = Item & { poe1CraftState?: State };
type ImportedState = State & { originalItem?: Item; originalOrder?: string[] };

export function exportPoe1CraftingItemToCore(state: State): Item {
  const { originalItem: original, originalOrder } = state as ImportedState;
  const ordered = all(state);
  if (originalOrder) {
    const position = new Map(originalOrder.map((uid, i) => [uid, i]));
    ordered.sort((a, b) => (position.get(a.uid) ?? Infinity) - (position.get(b.uid) ?? Infinity));
  }
  const base = getBaseItemStats(state.baseName, 0, 'poe1');
  const implicitModLines: ItemModLine[] = [
    ...state.implicits.map((line) => ({ line, bucket: 'implicit' as const })),
    ...(state.exarchImplicit
      ? state.exarchImplicit.enLines.map((line) => ({
          line,
          bucket: 'implicit' as const,
          eldritch: 'exarch' as const,
          ...(state.exarchImplicit!.tierAmbiguous
            ? {}
            : { eldritchTier: state.exarchImplicit!.tier, eldritchModId: state.exarchImplicit!.modId }),
        }))
      : []),
    ...(state.eaterImplicit
      ? state.eaterImplicit.enLines.map((line) => ({
          line,
          bucket: 'implicit' as const,
          eldritch: 'eater' as const,
          ...(state.eaterImplicit!.tierAmbiguous
            ? {}
            : { eldritchTier: state.eaterImplicit!.tier, eldritchModId: state.eaterImplicit!.modId }),
        }))
      : []),
    ...(state.corruptedImplicits ?? []).map((line) => ({ line, bucket: 'implicit' as const })),
  ];
  const implicits = implicitModLines.map((m) => m.line);
  const explicitLines: ItemModLine[] = ordered.flatMap(a => a.enLines.map(line => ({
    line, bucket: 'explicit' as const, crafted: a.isCrafted, fractured: a.isFractured,
    veiled: a.isVeiled, modTags: a.modTags,
  })));
  const cleanOriginal = original
    ? {
        ...original,
        weaponStats: undefined,
        armourStats: undefined,
        rawText: undefined,
        localStatsPrecomputed: false,
      }
    : undefined;
  const item: BridgeItem = {
    ...cleanOriginal,
    id: state.id,
    name: state.name,
    baseName: state.baseName,
    rarity: state.rarity,
    slotType: state.slotType,
    itemLevel: state.itemLevel,
    quality: state.quality,
    // Always invalidate precomputed panel stats on crafted items so `@webpob/calc`
    // and `formatItemToPobText` recompute live local ES/Armour/Evasion/Weapon DPS.
    weaponStats: base?.weapon,
    armourStats: base?.armour,
    localStatsPrecomputed: false,
    rawText: undefined,
    implicits,
    explicits: explicitLines.map(l => l.line),
    corrupted: state.corrupted,
    ...(state.mirrored ? { mirrored: true } : { mirrored: undefined }),
    ...(state.synthesised ? { synthesised: true } : { synthesised: undefined }),
    ...(state.fracturedItem ? { fractured: true } : { fractured: undefined }),
    ...(state.exarchImplicit ? { searingExarch: true } : { searingExarch: undefined }),
    ...(state.eaterImplicit ? { eaterOfWorlds: true } : { eaterOfWorlds: undefined }),
    modLines: [
      ...original?.modLines?.filter(l => l.bucket !== 'explicit' && l.bucket !== 'implicit') ?? [],
      ...implicitModLines,
      ...explicitLines,
    ],
    ...(state.influences.length ? { influences: [...state.influences] } : { influences: undefined }),
    poe1CraftState: structuredClone(state),
  };
  return item;
}

function matchRolls(lines: string[], mod: Mod): number[] | undefined {
  const values: number[] = [];
  for (const [i, template] of mod.s.entries()) {
    let line = lines[i];
    if (!line) return;
    let pos = 0;
    for (const m of template.matchAll(range)) {
      const part = template.slice(pos, m.index);
      if (!line.startsWith(part)) return;
      const v = line.slice(part.length).match(/^-?\d+(?:\.\d+)?/);
      if (!v || +v[0] < Math.min(+m[1]!, +m[2]!) || +v[0] > Math.max(+m[1]!, +m[2]!)) return;
      values.push(+v[0]);
      pos = m.index! + m[0].length;
      line = line.slice(part.length + v[0].length);
    }
    if (template.slice(pos) !== line) return;
  }
  return values;
}

export function importCoreItemToPoe1Crafting(item: Item, ctx: Context): State {
  const { poe1CraftState, influences, ...original } = item as BridgeItem;
  if (poe1CraftState) {
    // Editors can spread a previous export and change its lines or provenance.
    const snapshot = exportPoe1CraftingItemToCore(poe1CraftState) as BridgeItem;
    const keys: (keyof BridgeItem)[] = ['baseName', 'rarity', 'implicits', 'explicits', 'modLines', 'influences'];
    if (keys.every(k => JSON.stringify(snapshot[k]) === JSON.stringify((item as BridgeItem)[k]))) {
      const restored: ImportedState = structuredClone(poe1CraftState);
      restored.id = item.id;
      restored.name = item.name;
      restored.quality = item.quality;
      restored.itemLevel = item.itemLevel ?? restored.itemLevel;
      restored.corrupted = item.corrupted;
      restored.mirrored = item.mirrored;
      restored.synthesised = item.synthesised;
      restored.fracturedItem = item.fractured;
      restored.slotType = item.slotType;
      if (item.sockets !== snapshot.sockets || item.socketCount !== snapshot.socketCount) restored.originalItem = original;
      return restored;
    }
  }
  const recoveredInfluences: Influence[] = [];
  const validInf = (value: string): value is Influence => Object.hasOwn(factions, value);
  for (const inf of influences ?? []) {
    const lower = inf.toLowerCase();
    if (validInf(lower) && !recoveredInfluences.includes(lower)) recoveredInfluences.push(lower);
  }
  if (!recoveredInfluences.length && item.rawText) {
    const headerToInf: ReadonlyArray<[RegExp, Influence]> = [
      [/^\s*Shaper Item\s*$/im, 'shaper'],
      [/^\s*Elder Item\s*$/im, 'elder'],
      [/^\s*Crusader Item\s*$/im, 'crusader'],
      [/^\s*Hunter Item\s*$/im, 'hunter'],
      [/^\s*Redeemer Item\s*$/im, 'redeemer'],
      [/^\s*Warlord Item\s*$/im, 'warlord'],
    ];
    for (const [re, inf] of headerToInf) {
      if (re.test(item.rawText) && !recoveredInfluences.includes(inf)) recoveredInfluences.push(inf);
    }
  }
  const mirrored = Boolean(item.mirrored || /^\s*Mirrored\s*$/im.test(item.rawText ?? ''));
  const synthesised = Boolean(item.synthesised || /^\s*Synthesised Item\s*$/im.test(item.rawText ?? ''));
  const fracturedItem = Boolean(item.fractured || /^\s*Fractured Item\s*$/im.test(item.rawText ?? ''));
  const s: ImportedState = createBlankPoe1CraftingItem(item.baseName, ctx, {
    itemLevel: item.itemLevel, slotType: item.slotType,
    influences: synthesised || fracturedItem ? [] : recoveredInfluences,
    rarity: item.rarity === 'MAGIC' || item.rarity === 'NORMAL' ? item.rarity : 'RARE',
  });
  Object.assign(s, {
    originalItem: original, id: item.id, name: item.name, quality: item.quality,
    corrupted: item.corrupted,
    ...(mirrored ? { mirrored: true } : {}),
    ...(synthesised ? { synthesised: true } : {}),
    ...(fracturedItem ? { fracturedItem: true } : {}),
  });
  const strip = (l: string) => l.replace(/^(?:\{[^}]+\}\s*)+/, '');
  s.implicits = [];
  const tags = activeTags(s, ctx);
  const implicitModLines = item.modLines?.filter((l) => l.bucket === 'implicit');
  const hasExarchHeader = Boolean(
    item.searingExarch ||
    (item.rawText && /^\s*(?:Searing Exarch Item|炙阳物品|炙陽物品|炽阳物品|熾陽物品|焚界者物品|焚界物品|炙灼主教物品)\s*$/im.test(item.rawText)),
  );
  const hasEaterHeader = Boolean(
    item.eaterOfWorlds ||
    (item.rawText && /^\s*(?:Eater of Worlds Item|灭界物品|滅界物品|吞噬天地物品|灭世物品|滅世物品|吞噬者物品)\s*$/im.test(item.rawText)),
  );
  // Recover Eldritch polarity, exact ModId and tier ONLY when explicit Eldritch
  // evidence exists (structured modLines, inline tags, or EN/ZH Eldritch item headers).
  // Explicit Eldritch headers take precedence over native base implicits (Eldritch
  // implicits replace native implicits in PoE 1), while headerless bases stay native.
  for (let i = 0; i < item.implicits.length;) {
    const raw = item.implicits[i]!;
    const cleanLine = strip(raw);
    const metaLine = implicitModLines?.[i]?.line === cleanLine ? implicitModLines[i] : undefined;
    const kind = metaLine?.eldritch ?? (raw.includes('{exarch}') ? 'exarch' : raw.includes('{eater}') ? 'eater' : undefined);
    const hintedTier = metaLine?.eldritchTier ?? Number(raw.match(/\{eldritch_tier:([1-6])\}/i)?.[1] ?? 0);
    const hintedModId = metaLine?.eldritchModId ?? raw.match(/\{eldritch_mod:([^}\s]+)\}/i)?.[1];
    const hasPerLineEvidence = Boolean(kind || hintedTier || hintedModId);
    const hasHeaderEvidence = hasExarchHeader || hasEaterHeader;
    const remaining = item.implicits.slice(i).map(strip);
    let match: Mod | undefined;
    let candidateTiers: Poe1EldritchTier[] | undefined;
    const allowEldritch = !s.influences.length && !s.synthesised && (hasPerLineEvidence || hasHeaderEvidence);
    if (allowEldritch && hintedModId) {
      const exact = ctx.modById.get(hintedModId);
      if (
        exact &&
        (exact.p === 'eldritch_eater' || exact.p === 'eldritch_exarch') &&
        (!kind || exact.p === 'eldritch_' + kind) &&
        eldritchTier(exact) &&
        matchRolls(remaining, exact)
      ) {
        match = exact;
      }
    }
    if (!match && allowEldritch) {
      const allowedKind = kind ?? (hasExarchHeader && !hasEaterHeader ? 'exarch' : hasEaterHeader && !hasExarchHeader ? 'eater' : undefined);
      const poolMatches = ctx.mods.filter((m) => {
        if (m.p !== 'eldritch_eater' && m.p !== 'eldritch_exarch') return false;
        if (m.p === 'eldritch_exarch' && s.exarchImplicit) return false;
        if (m.p === 'eldritch_eater' && s.eaterImplicit) return false;
        if (allowedKind && m.p !== 'eldritch_' + allowedKind) return false;
        const tier = eldritchTier(m);
        if (!tier) return false;
        if (hintedTier && tier !== hintedTier) return false;
        return evaluateModSpawnTag(m, tags).canSpawn && Boolean(matchRolls(remaining, m));
      });
      match = poolMatches[0];
      if (match && !hintedTier) {
        const polarity = match.p;
        const samePolarity = poolMatches.filter((m) => m.p === polarity);
        const distinctTiers = [...new Set(samePolarity.map((m) => eldritchTier(m) as Poe1EldritchTier))].sort((a, b) => a - b);
        if (distinctTiers.length > 1) candidateTiers = distinctTiers;
      }
    }
    if (match) {
      const polarity = match.p === 'eldritch_exarch' ? 'exarch' : 'eater';
      const field = polarity === 'exarch' ? 'exarchImplicit' : 'eaterImplicit';
      if (!s[field]) {
        s[field] = {
          kind: polarity,
          tier: eldritchTier(match) as Poe1EldritchTier,
          ...(candidateTiers ? { tierAmbiguous: true, candidateTiers } : {}),
          group: match.g,
          modId: match.id,
          ...render(match, matchRolls(remaining, match)!),
        };
        i += match.s.length;
        continue;
      }
    }
    s.implicits.push(cleanLine);
    i++;
  }
  s.originalOrder = [];
  const provenance = item.modLines?.filter(l => l.bucket === 'explicit');
  const lines = item.explicits.map(strip);
  const candidates = ctx.mods.filter(m => m.t === 'P' || m.t === 'S').sort((a, b) => b.s.length - a.s.length);
  for (let i = 0; i < lines.length;) {
    const raw = item.explicits[i]!, line = lines[i]!;
    const info = provenance?.[i]?.line === line ? provenance[i] : undefined;
    const crafted = !!info?.crafted || raw.includes('{crafted}');
    const veiled = !!info?.veiled || raw.includes('{veiled}');
    let a: Affix | undefined;
    for (const m of candidates) {
      if ((m.p === 'crafted') !== crafted || (m.p === 'veiled') !== veiled) continue;
      if (!evaluateModSpawnTag(m, tags).canSpawn && Object.keys(m.w).length) continue;
      const rolls = matchRolls(lines.slice(i, i + m.s.length), m);
      if (rolls) {
        a = affix(s, m, Math.random, undefined, rolls);
        if (evaluateModSpawnTag(m, tags).canSpawn) break;
      }
    }
    if (!a) {
      const uid = makeAffixUid('import');
      a = {
        uid, modId: uid, pool: 'item', group: uid, side: hasSpace(s, 'P') ? 'P' : 'S', level: 1,
        rolls: [], enLines: [line], zhLines: [localizeStatLine(line, 'zh-CN', 'poe1')],
        zhTwLines: [localizeStatLine(line, 'zh-TW', 'poe1')], modTags: info?.modTags,
        isVeiled: veiled, isCrafted: crafted,
      };
    }
    a.isFractured = !!info?.fractured || raw.includes('{fractured}');
    sideMods(s, a.side).push(a);
    s.originalOrder.push(a.uid);
    i += a.enLines.length;
  }
  return s;
}

function metamods(s: State) {
  const mods = all(s);
  const has = (group: string, line: string) => mods.some(a => a.group === 'ItemGeneration' + group || a.enLines.includes(line));
  return {
    P: has('CannotChangePrefixes', 'Prefixes Cannot Be Changed'),
    S: has('CannotChangeSuffixes', 'Suffixes Cannot Be Changed'),
    attack: has('CannotRollAttackAffixes', 'Cannot roll Attack Modifiers'),
    caster: has('CannotRollCasterAffixes', 'Cannot roll Caster Modifiers'),
    multi: has('CanHaveMultipleCraftedMods', 'Can have up to 3 Crafted Modifiers'),
  };
}
function blocked(m: ReturnType<typeof metamods>, tags?: string[]) {
  return (m.attack && tags?.includes('attack')) || (m.caster && tags?.includes('caster'));
}
function removable(s: State, annul = false, side?: Side) {
  const meta = metamods(s);
  return all(s).filter(a => (!side || a.side === side) && !a.isFractured && !meta[a.side]
    && !(annul && blocked(meta, a.modTags)));
}
function without(s: State, remove: Affix[]): State {
  const keep = (a: Affix) => !remove.includes(a);
  return { ...s, prefixes: s.prefixes.filter(keep), suffixes: s.suffixes.filter(keep) };
}

type Weighted = { mod: Mod; weight: number; baseWeight: number };
type Filter = Query & { boost?: string; tier?: number };
function eldritchTier(mod: Mod) {
  // Upstream rank 6 is the weakest implicit (Lesser).
  const key = mod.wk?.find(([tag]) => /^no_tier_[1-6]_eldritch_implicit$/.test(tag));
  return key ? 7 - Number(key[0][8]) : 0;
}
function candidates(s: State, ctx: Context, opts: Filter = {}): Weighted[] {
  const tags = activeTags(s, ctx);
  const pool = opts.pool ?? naturalPool(s, tags);
  const pools = new Set<ItemModPoolId>([pool]);
  if (pool === 'item' && s.influences.length) pools.add('influence');
  const activeFossils = (opts.fossilIds ?? []).map(id => fossils.get(id)!);
  if (activeFossils.some(f => !f)) return [];
  if (activeFossils.length && (!opts.pool || pool === 'item')) pools.add('delve');
  const taken = new Set(all(s).map(a => a.group)), meta = metamods(s);
  const result: Weighted[] = [];
  for (const mod of ctx.mods) {
    if (mod.lv > s.itemLevel || !modBelongsToPool(mod, pools)) continue;
    if (mod.t === 'P' || mod.t === 'S') {
      if (taken.has(mod.g) || (opts.allowedSides && !opts.allowedSides.includes(mod.t))) continue;
      if (!opts.ignoreSlotCapacity && !hasSpace(s, mod.t)) continue;
      if (opts.respectMetamods !== false && blocked(meta, mod.tags)) continue;
    } else if (pool !== 'corrupted' && !pool.startsWith('eldritch_')) continue;
    if (opts.tier && eldritchTier(mod) !== opts.tier) continue;
    if (opts.requiredTag && !mod.tags?.includes(opts.requiredTag)) continue;
    const { rawWeight } = evaluateModSpawnTag(mod, tags);
    if (rawWeight <= 0) continue;
    // PoE 1 supplies a second ordered table of percentage multipliers for
    // some weapons and cluster jewels, independently of the spawn table.
    const multipliers = (mod as Mod & { wm?: [string, number][] }).wm;
    const percent = multipliers?.find(([k]) => tags.has(k))?.[1] ?? 100;
    let weight = rawWeight * percent / 100;
    for (const f of activeFossils) {
      if (f.noTags.some(t => mod.tags?.includes(t))) { weight = 0; break; }
      for (const t of f.moreTags) if (mod.tags?.includes(t)) weight *= f.moreMultiplier;
    }
    if (opts.boost && mod.tags?.includes(opts.boost)) weight *= 10;
    if (weight > 0) result.push({ mod, weight, baseWeight: rawWeight });
  }
  return result;
}

export function computePoe1PoolProbabilities(s: State, ctx: Context, opts: Query = {}): PoolProbabilityReport {
  const groups = new Map<string, MotherAffixGroup>();
  let prefixWeight = 0, suffixWeight = 0;
  for (const { mod, weight, baseWeight } of candidates(s, ctx, opts)) {
    if (mod.t !== 'P' && mod.t !== 'S') continue;
    const side = mod.t, key = side + mod.g;
    let group = groups.get(key);
    if (!group) {
      group = { group: mod.g, side, totalWeight: 0, motherProbability: 0, confidence: 'ggg_exact', tiers: [] };
      groups.set(key, group);
    }
    if (side === 'P') prefixWeight += weight;
    else suffixWeight += weight;
    group.totalWeight += weight;
    group.tiers.push({
      mod, side, baseWeight, effectiveWeight: weight, tierRank: 0, probability: 0, subProbability: 0, confidence: 'ggg_exact',
    });
  }
  const totalWeight = prefixWeight + suffixWeight;
  const prefixGroups: MotherAffixGroup[] = [], suffixGroups: MotherAffixGroup[] = [];
  for (const group of groups.values()) {
    group.motherProbability = group.totalWeight / totalWeight;
    group.tiers.sort((a, b) => b.mod.lv - a.mod.lv).forEach((t, i) => {
      t.tierRank = i + 1;
      t.probability = t.effectiveWeight / totalWeight;
      t.subProbability = t.effectiveWeight / group.totalWeight;
    });
    (group.side === 'P' ? prefixGroups : suffixGroups).push(group);
  }
  return {
    pool: opts.pool ?? naturalPool(s, baseTags(s, ctx)), totalWeight, prefixWeight, suffixWeight,
    prefixProbability: totalWeight ? prefixWeight / totalWeight : 0,
    suffixProbability: totalWeight ? suffixWeight / totalWeight : 0,
    prefixGroups, suffixGroups,
  };
}

const UNSUPPORTED_BENCH_GROUPS = new Set([
  'ItemGenerationCannotChangePrefixesCount',
  'ItemGenerationCannotChangeSuffixesCount',
]);

export function listPoe1BenchCrafts(s: State, ctx: Context): Mod[] {
  if (s.corrupted || s.pendingVeiled || isMagicOnlyClass(s.itemClass) || all(s).filter(a => a.isCrafted).length >= (metamods(s).multi ? 3 : 1)) return [];
  return candidates(s, ctx, { pool: 'crafted', respectMetamods: false })
    .map(c => c.mod)
    .filter(m => !UNSUPPORTED_BENCH_GROUPS.has(m.g));
}

function essenceMod(s: State, id: string, ctx: Context) {
  const mods = ctx.essenceById.get(id)?.mods;
  if (!mods) return;
  const key = mods[s.itemClass + ': ' + s.subType] ?? mods[s.subType ?? ''] ?? mods[s.itemClass];
  return key ? ctx.modById.get(key) : undefined;
}
function eldritchTierRange(imp: Implicit | undefined): [number, number] {
  if (!imp) return [0, 0];
  if (imp.tierAmbiguous && imp.candidateTiers?.length) {
    return [imp.candidateTiers[0]!, imp.candidateTiers.at(-1)!];
  }
  return [imp.tier, imp.tier];
}
function dominant(s: State): Side | 'ambiguous' | undefined {
  const [exMin, exMax] = eldritchTierRange(s.exarchImplicit);
  const [eaMin, eaMax] = eldritchTierRange(s.eaterImplicit);
  if (exMin > eaMax) return 'P';
  if (eaMin > exMax) return 'S';
  if (s.exarchImplicit?.tierAmbiguous || s.eaterImplicit?.tierAmbiguous) return 'ambiguous';
  return undefined;
}
function implicitOptions(s: State, ctx: Context, kind: Implicit['kind'], tier: number) {
  return candidates(s, ctx, { pool: kind === 'exarch' ? 'eldritch_exarch' : 'eldritch_eater', tier });
}
function conflictMod(s: State, ctx: Context, implicit: Implicit, change: number) {
  const tier = implicit.tier + change;
  if (tier < 1 || tier > 6) return;
  // Conflict can downgrade into an otherwise unrollable tier (zero spawn
  // weight). Resolve the exact sibling before consulting the spawn pool.
  const sibling = ctx.modById.get(implicit.modId.replace(/\d+(_*)$/, (_, suffix) => tier + suffix));
  if (sibling?.g === implicit.group && eldritchTier(sibling) === tier) return sibling;
  return implicitOptions(s, ctx, implicit.kind, tier).find(c => c.mod.g === implicit.group)?.mod;
}
function veiledOptions(s: State, ctx: Context) {
  const options = candidates(s, ctx, { pool: 'veiled' });
  const sides = (['P', 'S'] as const).filter(side =>
    new Set(options.filter(c => c.mod.t === side).map(c => c.mod.g)).size >= 3);
  return options.filter(c => sides.some(side => side === c.mod.t));
}
function canUnveilAfter(s: State, ctx: Context) {
  return removable(s).filter(a => veiledOptions(without(s, [a]), ctx).length);
}

const valid: Validation = { valid: true };
const invalid = (reasonCode: string, reasonEn: string, reasonZh: string, reasonZhTw: string): Validation =>
  ({ valid: false, reasonCode, reasonEn, reasonZh, reasonZhTw });
const rarityError = invalid('rarity', 'Incompatible item rarity.', '物品稀有度不符。', '物品稀有度不符。');
const noMods = invalid('no_mods', 'No eligible modifiers.', '没有符合条件的词缀。', '沒有符合條件的詞綴。');
const noRemoval = invalid('locked', 'No removable modifiers.', '没有可移除的词缀。', '沒有可移除的詞綴。');
const influenceError = invalid('influences', 'Incompatible influences or fractured item.', '势力不兼容或物品已分裂。', '勢力不相容或物品已分裂。');

export function validatePoe1CraftAction(s: State, action: Action, ctx: Context): Validation {
  const mods = all(s), magic = s.rarity === 'MAGIC', rare = s.rarity === 'RARE';
  const magicOnly = isMagicOnlyClass(s.itemClass);
  const fractured = Boolean(s.fracturedItem) || mods.some(a => a.isFractured);
  const synthesised = Boolean(s.synthesised);
  if (s.pendingVeiled && action.kind !== 'pick_veiled') {
    return invalid('pending', 'Choose a veiled modifier first.', '请先选择隐匿词缀。', '請先選擇隱匿詞綴。');
  }
  if (s.corrupted && !action.kind.startsWith('sandbox_')) {
    return invalid('corrupted', 'Item is corrupted.', '物品已腐化。', '物品已腐化。');
  }
  if (s.mirrored && !action.kind.startsWith('sandbox_')) {
    return invalid('mirrored', 'Item is mirrored.', '物品已复制，无法修改。', '物品已複製，無法修改。');
  }
  switch (action.kind) {
    case 'sandbox_add_mod': {
      const m = ctx.modById.get(action.modId);
      if (!m || m.t !== action.side || !hasSpace(s, action.side) || mods.some(a => a.group === m.g)) return noMods;
      const reqInfs = modRequiredInfluences(m);
      if (reqInfs.length && !reqInfs.some(i => s.influences.includes(i))) return influenceError;
      return valid;
    }
    case 'sandbox_toggle_fracture':
    case 'sandbox_remove_mod': return mods.some(a => a.uid === action.uid) ? valid : noMods;
    case 'pick_veiled': return s.pendingVeiled?.choices[action.choiceIndex] ? valid : noMods;
    case 'conqueror_exalt': {
      if (magicOnly || !rare) return rarityError;
      if (s.influences.length || hasEldritch(s) || fractured || synthesised || !influenceSlot(s, ctx)) return influenceError;
      const preview = { ...s, influences: [action.influence] };
      const tag = influenceSlot(s, ctx)! + '_' + factions[action.influence];
      const pool = candidates(preview, ctx, { pool: 'influence' }).filter(c => c.mod.wk?.some(([k, w]) => w > 0 && k === tag));
      return pool.length ? valid : noMods;
    }
    case 'set_influences': {
      const inf = action.influences;
      if (mods.some(a => {
        const req = affixInfluences(a, ctx);
        return req.length > 0 && !req.some(i => inf.includes(i));
      })) {
        return invalid('influence_mod_present',
          'Remove influenced modifiers before clearing their influence.',
          '请先移除对应势力词缀，再取消该势力。',
          '請先移除對應勢力詞綴，再取消該勢力。');
      }
      return !inf.length || (inf.length <= 2 && new Set(inf).size === inf.length &&
        inf.every(i => Object.hasOwn(factions, i)) && influenceSlot(s, ctx) && !hasEldritch(s) && !fractured && !synthesised)
        ? valid : influenceError;
    }
    case 'bench_craft': return listPoe1BenchCrafts(s, ctx).some(m => m.id === action.modId) ? valid : noMods;
    case 'remove_crafted': return mods.some(a => a.isCrafted && !a.isFractured) ? valid : noRemoval;
    case 'essence': {
      if (magicOnly || magic) return rarityError;
      const essence = ctx.essenceById.get(action.id);
      // PoE 1 tiers 1–4 (Whispering/Muttering/Weeping/Wailing) only upgrade Normal items to Rare;
      // Screaming (5), Shrieking (6), Deafening (7), and Corrupted (8) can also reforge Rare items.
      if (rare && (!essence || essence.lv <= 4)) {
        return invalid('essence_tier',
          'Only Screaming, Shrieking, Deafening, or Corrupted Essences can reforge Rare items.',
          '仅咆哮、尖啸、破空及腐化精华可重铸稀有物品，低阶精华只能作用于普通物品。',
          '僅咆哮、尖嘯、破空及汙染精髓可重鑄稀有物品，低階精髓只能作用於普通物品。');
      }
      const m = essenceMod(s, action.id, ctx);
      return m && !mods.some(a => a.isFractured && a.group === m.g) ? valid : noMods;
    }
    case 'fossil': {
      if (magicOnly || magic) return rarityError;
      const ids = action.fossilIds;
      if (!ids.length || ids.length > 4 || new Set(ids).size !== ids.length || !ids.every(id => fossils.has(id))) {
        return invalid('fossils', 'Select 1–4 distinct fossils.', '请选择 1–4 种不同的化石。', '請選擇 1–4 種不同的化石。');
      }
      return candidates(without(s, mods.filter(a => !a.isFractured)), ctx, { fossilIds: ids }).length ? valid : noMods;
    }
    case 'harvest': {
      if (magicOnly || !rare) return rarityError;
      const augment = action.mode === 'augment';
      if (augment && s.influences.length) return influenceError;
      if (augment && !removable(s).length) return noRemoval;
      return candidates(augment ? s : without(s, removable(s)), ctx, { requiredTag: action.tag }).length ? valid : noMods;
    }
    case 'eldritch_implicit':
      if (s.influences.length || synthesised || mods.some(a => affixInfluences(a, ctx).length > 0) || !['Helmet', 'Body Armour', 'Gloves', 'Boots'].includes(s.itemClass)) return influenceError;
      return implicitOptions(s, ctx, action.kindType, action.tier).length ? valid : noMods;
    case 'eldritch_currency': {
      if (action.id === 'orb_of_conflict') {
        if (s.exarchImplicit?.tierAmbiguous || s.eaterImplicit?.tierAmbiguous) {
          return invalid('ambiguous_eldritch_tier',
            'Eldritch implicit tier is ambiguous from imported text; re-roll with an Ichor/Ember to establish exact tiers first.',
            '导入文本无法唯一确定古灵基底阶位，请先使用灵液或余烬确定阶位后再使用冲突宝珠。',
            '匯入文字無法唯一確定古靈基底階級，請先使用靈液或餘燼確定階級後再使用衝突寶珠。');
        }
        return s.exarchImplicit && s.eaterImplicit && (s.exarchImplicit.tier < 6 || s.eaterImplicit.tier < 6) ? valid :
          invalid('both', 'Requires both implicits and an upgradeable tier.', '需要两种古灵基底且至少一方可升级。', '需要兩種古靈基底且至少一方可升級。');
      }
      const side = dominant(s);
      if (side === 'ambiguous') {
        return invalid('ambiguous_eldritch_tier',
          'Eldritch implicit dominance is ambiguous from imported text; re-roll with an Ichor/Ember to establish exact tiers first.',
          '导入文本无法唯一确定古灵主导势力，请先使用灵液或余烬确定阶位后再使用古灵通货。',
          '匯入文字無法唯一確定古靈主導勢力，請先使用靈液或餘燼確定階級後再使用古靈通貨。');
      }
      if (!side) return invalid('dominance', 'One Eldritch implicit must have a higher tier.',
        '两种古灵基底阶级相同，无法确定主导势力。', '兩種古靈基底階級相同，無法確定主導勢力。');
      if (!rare) return rarityError;
      if (action.id === 'eldritch_exalt') return candidates(s, ctx, { allowedSides: [side] }).length ? valid : noMods;
      if (action.id === 'eldritch_annul') return removable(s, true, side).length ? valid : noRemoval;
      return removable(s, false, side).length || hasSpace(s, side) ? valid : noRemoval;
    }
    case 'currency': {
      switch (action.id) {
        case 'transmute': return !magic && !rare ? valid : rarityError;
        case 'alchemy': return !magicOnly && !magic && !rare ? valid : rarityError;
        case 'augment': return magic && mods.length === 1 ? (candidates(s, ctx).length ? valid : noMods) : rarityError;
        case 'alteration': return magic ? valid : rarityError;
        case 'regal': return !magicOnly && magic ? (candidates({ ...s, rarity: 'RARE' }, ctx).length ? valid : noMods) : rarityError;
        case 'chaos': return !magicOnly && rare ? valid : rarityError;
        case 'exalt': return magicOnly || !rare ? rarityError : candidates(s, ctx).length ? valid : noMods;
        case 'annul': return removable(s, true).length ? valid : noRemoval;
        case 'divine': return removable(s).some(a => a.rolls.length) ? valid : noMods;
        case 'scour': return magic || rare ? valid : rarityError;
        case 'blessed': return s.implicits.length || hasEldritch(s) ? valid : noMods;
        case 'fracture': return magicOnly || !rare ? rarityError : fractured || synthesised || s.influences.length ? influenceError :
          mods.length >= 4 ? valid : invalid('four', 'Requires at least four modifiers.', '至少需要四条词缀。', '至少需要四條詞綴。');
        case 'veiled_orb':
          if (magicOnly || !rare) return rarityError;
          if (mods.some(a => a.isVeiled)) {
            return invalid('already_veiled', 'Item already has a veiled modifier.', '物品已包含隐匿词缀。', '物品已包含隱匿詞綴。');
          }
          return canUnveilAfter(s, ctx).length ? valid : noMods;
        case 'vaal': return valid;
      }
    }
  }
}

function pick<T>(values: T[], rng: CraftRng): T {
  return values[Math.floor(rng() * values.length)]!;
}
function draw(options: Weighted[], rng: CraftRng) {
  if (!options.length) return;
  let target = rng() * options.reduce((sum, c) => sum + c.weight, 0);
  return options.find(c => (target -= c.weight) < 0)?.mod ?? options.at(-1)!.mod;
}
function implicitFrom(mod: Mod, kind: Implicit['kind'], tier: number, rng: CraftRng): Implicit {
  return { modId: mod.id, kind, tier: tier as Poe1EldritchTier, group: mod.g, ...render(mod, roll(mod.s, rng)) };
}

export function applyPoe1CraftAction(
  state: State, action: Action, ctx: Context, rng: CraftRng = Math.random,
): Poe1CraftExecutionResult {
  const validation = validatePoe1CraftAction(state, action, ctx);
  const failure = (v: Validation): Poe1CraftExecutionResult => ({
    ok: false, validation: v, nextState: state, logEn: v.reasonEn!, logZh: v.reasonZh!, logZhTw: v.reasonZhTw!,
    addedAffixes: [], removedAffixes: [], consumedMaterials: {},
  });
  if (!validation.valid) return failure(validation);

  // Work on a private copy. If the pool is exhausted partway through a
  // guaranteed operation, return the untouched item and consume nothing.
  let s = structuredClone(state);
  const consumedMaterials: Record<string, number> = {};
  const add = (a: Affix) => {
    sideMods(s, a.side).push(a);
    if (s.rarity === 'NORMAL') s.rarity = 'MAGIC';
    if (!isMagicOnlyClass(s.itemClass) && (s.prefixes.length > 1 || s.suffixes.length > 1)) s.rarity = 'RARE';
  };
  function rollOne(opts: Filter = {}) {
    const options = candidates(s, ctx, opts);
    const mod = draw(options, rng);
    if (!mod) return false;
    const rank = 1 + options.filter(c => c.mod.g === mod.g && c.mod.t === mod.t && c.mod.lv > mod.lv).length;
    add(affix(s, mod, rng, rank));
    return true;
  }
  function reset(ignoreLocks = false) {
    s = without(s, ignoreLocks ? all(s).filter(a => !a.isFractured) : removable(s));
    s.rarity = 'RARE';
  }
  function fill(opts: Filter = {}) {
    const max = 2 * capacity(s);
    const target = Math.min(max, 4 + Math.floor(rng() * 3));
    while (all(s).length < target) if (!rollOne(opts)) return all(s).length >= Math.min(4, max);
    return true;
  }
  switch (action.kind) {
    case 'set_influences': s.influences = [...action.influences]; break;
    case 'conqueror_exalt': {
      s.influences = [action.influence];
      const tag = influenceSlot(s, ctx)! + '_' + factions[action.influence];
      const options = candidates(s, ctx, { pool: 'influence' }).filter(c => c.mod.wk?.some(([k, w]) => w > 0 && k === tag));
      const mod = draw(options, rng);
      if (!mod) return failure(noMods);
      const rank = 1 + options.filter(c => c.mod.g === mod.g && c.mod.t === mod.t && c.mod.lv > mod.lv).length;
      add({ ...affix(s, mod, rng, rank), isInfluence: action.influence });
      consumedMaterials[action.influence + '_exalt'] = 1;
      break;
    }
    case 'sandbox_add_mod': add(affix(s, ctx.modById.get(action.modId)!, rng, action.tierRank)); break;
    case 'sandbox_remove_mod': s = without(s, all(s).filter(a => a.uid === action.uid)); break;
    case 'sandbox_toggle_fracture': {
      const a = all(s).find(a => a.uid === action.uid)!;
      a.isFractured = !a.isFractured;
      break;
    }
    case 'bench_craft':
      add(affix(s, ctx.modById.get(action.modId)!, rng));
      consumedMaterials[action.modId] = 1;
      break;
    case 'remove_crafted': s = without(s, all(s).filter(a => a.isCrafted && !a.isFractured)); break;
    case 'pick_veiled':
      add(s.pendingVeiled!.choices[action.choiceIndex]!);
      delete s.pendingVeiled;
      break;
    case 'essence':
      reset(true);
      add({ ...affix(s, essenceMod(s, action.id, ctx)!, rng), isEssence: true });
      if (!fill({ respectMetamods: false })) return failure(noMods);
      consumedMaterials[action.id] = 1;
      break;
    case 'fossil':
      reset(true);
      if (!fill({ fossilIds: action.fossilIds, respectMetamods: false })) return failure(noMods);
      for (const id of action.fossilIds) consumedMaterials[id] = 1;
      consumedMaterials['resonator_' + action.fossilIds.length] = 1;
      break;
    case 'harvest': {
      const augment = action.mode === 'augment';
      const remove = removable(s);
      if (!augment) reset();
      if (!rollOne({ requiredTag: action.tag })) return failure(noMods);
      if (augment) s = without(s, [pick(remove, rng)]);
      else if (!fill({ boost: action.mode === 'reforge_more_likely' ? action.tag : undefined })) return failure(noMods);
      consumedMaterials['harvest_' + action.mode + '_' + action.tag] = 1;
      break;
    }
    case 'eldritch_implicit': {
      const { kindType: kind, tier } = action;
      const mod = draw(implicitOptions(s, ctx, kind, tier), rng)!;
      s.implicits = [];
      s[kind === 'exarch' ? 'exarchImplicit' : 'eaterImplicit'] = implicitFrom(mod, kind, tier, rng);
      consumedMaterials[kind + '_' + tier] = 1;
      break;
    }
    case 'eldritch_currency': {
      const side = dominant(s) as Side;
      switch (action.id) {
        case 'eldritch_exalt': if (!rollOne({ allowedSides: [side] })) return failure(noMods); break;
        case 'eldritch_annul': s = without(s, [pick(removable(s, true, side), rng)]); break;
        case 'eldritch_chaos': {
          s = without(s, removable(s, false, side));
          const target = 1 + Math.floor(rng() * capacity(s));
          while (sideMods(s, side).length < target) if (!rollOne({ allowedSides: [side] })) return failure(noMods);
          break;
        }
        case 'orb_of_conflict': {
          const x = s.exarchImplicit!, y = s.eaterImplicit!;
          // Inverse tier weighting favours the lower tier. At the ceiling only
          // the opposite implicit can be upgraded.
          const raiseExarch = y.tier === 6 || (x.tier < 6 && rng() < y.tier / (x.tier + y.tier));
          for (const implicit of [x, y]) {
            const delta = (implicit === x) === raiseExarch ? 1 : -1;
            const tier = implicit.tier + delta;
            const field = implicit.kind === 'exarch' ? 'exarchImplicit' : 'eaterImplicit';
            if (tier === 0) delete s[field];
            else {
              const mod = conflictMod(s, ctx, implicit, delta);
              if (!mod) return failure(noMods);
              s[field] = implicitFrom(mod, implicit.kind, tier, rng);
            }
          }
          break;
        }
      }
      consumedMaterials[action.id] = 1;
      break;
    }
    case 'currency': {
      switch (action.id) {
        case 'transmute': case 'alteration': {
          s = without(s, all(s).filter(a => !a.isFractured));
          s.rarity = 'MAGIC';
          const target = 1 + Math.floor(rng() * 2);
          while (all(s).length < target) if (!rollOne()) return failure(noMods);
          break;
        }
        case 'augment': case 'regal': case 'exalt':
          if (action.id === 'regal') s.rarity = 'RARE';
          if (!rollOne()) return failure(noMods);
          break;
        case 'alchemy': case 'chaos':
          reset();
          if (!fill()) return failure(noMods);
          break;
        case 'scour':
          s = without(s, removable(s));
          s.rarity = !all(s).length ? 'NORMAL' : s.prefixes.length > 1 || s.suffixes.length > 1 ? 'RARE' : 'MAGIC';
          break;
        case 'annul': s = without(s, [pick(removable(s, true), rng)]); break;
        case 'divine':
          for (const a of removable(s)) {
            const mod = ctx.modById.get(a.modId);
            if (mod) Object.assign(a, render(mod, roll(mod.s, rng)));
          }
          break;
        case 'blessed': {
          const lines = ctx.bases[s.baseName]?.implicit?.split('\n');
          if (s.implicits.length && lines) s.implicits = applyRollsToTemplateLines(lines, roll(lines, rng));
          for (const implicit of [s.exarchImplicit, s.eaterImplicit]) {
            if (implicit) {
              const m = ctx.modById.get(implicit.modId)!;
              Object.assign(implicit, render(m, roll(m.s, rng)));
            }
          }
          break;
        }
        case 'fracture': pick(all(s), rng).isFractured = true; break;
        case 'veiled_orb': {
          s = without(s, [pick(canUnveilAfter(s, ctx), rng)]);
          let options = veiledOptions(s, ctx);
          const choices: Affix[] = [];
          for (let i = 0; i < 3; i++) {
            const mod = draw(options, rng)!;
            choices.push(affix(s, mod, rng));
            options = options.filter(c => c.mod.t === mod.t && c.mod.g !== mod.g);
          }
          s.pendingVeiled = { side: choices[0]!.side, choices };
          break;
        }
        case 'vaal': {
          const outcome = Math.floor(rng() * 4);
          if (outcome === 1) {
            const mod = draw(candidates(s, ctx, { pool: 'corrupted' }), rng);
            if (mod) {
              s.implicits = [];
              delete s.exarchImplicit;
              delete s.eaterImplicit;
              s.corruptedImplicits = render(mod, roll(mod.s, rng)).enLines;
            }
          } else if (outcome === 2) {
            if (isMagicOnlyClass(s.itemClass)) {
              s = without(s, all(s).filter(a => !a.isFractured));
              s.rarity = 'MAGIC';
              const target = 1 + Math.floor(rng() * 2);
              while (all(s).length < target) if (!rollOne()) return failure(noMods);
            } else {
              reset(true);
              if (!fill()) return failure(noMods);
            }
          } else if (outcome === 3) s.quality += 1;
          s.corrupted = true;
          break;
        }
      }
      consumedMaterials[action.id] = 1;
      break;
    }
  }
  const label = action.kind === 'currency' || action.kind === 'eldritch_currency'
    ? [...POE1_CURRENCY_DEFS, ...POE1_ELDRITCH_CURRENCY_DEFS].find(c => c.id === action.id)
    : action.kind === 'conqueror_exalt'
      ? POE1_CONQUEROR_EXALT_DEFS.find(c => c.influence === action.influence)
      : action.kind === 'essence' ? ctx.essenceById.get(action.id) : undefined;
  const before = all(state), after = all(s);
  return {
    ok: true, nextState: s, validation, consumedMaterials,
    addedAffixes: after.filter(a => !before.some(b => b.uid === a.uid)),
    removedAffixes: before.filter(a => !after.some(b => b.uid === a.uid)),
    logEn: label?.en ?? 'Craft applied.', logZh: label?.zh ?? '操作成功。', logZhTw: label?.zhTw ?? '操作成功。',
  };
}
