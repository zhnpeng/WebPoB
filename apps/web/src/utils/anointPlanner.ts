import { getAllWeaponSetNodeIds, stripItemModTags } from '@webpob/core';
import type { Build, EquipmentSlotId, GameId, Item, ItemModLine, Locale, PassiveNode, PassiveTreeData } from '@webpob/core';
import type { CraftedCoreItem } from '@webpob/craft';
import { fetchVersionedDataJson, loadDataManifest } from '@webpob/data';
import { localizeStatLine, localizeText } from '@webpob/i18n';
import { calculateBatchInWorker } from '../workers/calcWorkerClient';

export type AnointRecipes = Record<string, [string, string, string]>;
export interface ReagentLabel { en: string; 'zh-CN': string; 'zh-TW': string; color: string }
const reagent = (en: string, cn: string, tw: string, color: string): ReagentLabel => ({ en, 'zh-CN': cn, 'zh-TW': tw, color });
export const anointReagents: Record<string, ReagentLabel> = {
  ClearOil: reagent('Clear Oil', '清透油', '清透油', '#cbd5e1'),
  SepiaOil: reagent('Sepia Oil', '深褐油', '深褐油', '#b99975'),
  AmberOil: reagent('Amber Oil', '琥珀油', '琥珀油', '#f5b84b'),
  VerdantOil: reagent('Verdant Oil', '翠绿油', '翠綠油', '#86c66b'),
  TealOil: reagent('Teal Oil', '青绿油', '青綠油', '#5eead4'),
  AzureOil: reagent('Azure Oil', '碧蓝油', '碧藍油', '#60a5fa'),
  IndigoOil: reagent('Indigo Oil', '靛青油', '靛青油', '#818cf8'),
  VioletOil: reagent('Violet Oil', '紫罗兰油', '紫羅蘭油', '#c084fc'),
  CrimsonOil: reagent('Crimson Oil', '绯红油', '緋紅油', '#fb7185'),
  BlackOil: reagent('Black Oil', '黑色油', '黑色油', '#a1a1aa'),
  OpalescentOil: reagent('Opalescent Oil', '乳白油', '乳白油', '#e9d5ff'),
  SilverOil: reagent('Silver Oil', '银色油', '銀色油', '#e2e8f0'),
  GoldenOil: reagent('Golden Oil', '金色油', '金色油', '#facc15'),
  TaintedOil: reagent('Tainted Oil', '污染油', '污染油', '#c08497'),
  ReflectiveOil: reagent('Reflective Oil', '反射油', '反射油', '#a5f3fc'),
  PrismaticOil: reagent('Prismatic Oil', '棱彩油', '稜彩油', '#f0abfc'),
};
const emotions = [
  ['Ire', '愤怒', '憤怒', '#ef4444'], ['Guilt', '罪恶', '罪惡', '#a78bfa'],
  ['Greed', '贪婪', '貪婪', '#facc15'], ['Paranoia', '多疑', '多疑', '#60a5fa'],
  ['Envy', '嫉妒', '嫉妒', '#4ade80'], ['Disgust', '厌恶', '厭惡', '#a3e635'],
  ['Despair', '绝望', '絕望', '#94a3b8'], ['Fear', '恐惧', '恐懼', '#c084fc'],
  ['Suffering', '苦难', '苦難', '#fb923c'], ['Isolation', '孤独', '孤獨', '#67e8f9'],
  ['Contempt', '蔑视', '蔑視', '#e879f9'], ['Ferocity', '凶猛', '兇猛', '#f87171'],
  ['Melancholy', '忧郁', '憂鬱', '#818cf8'],
] as const;
for (const [name, cn, tw, color] of emotions) {
  for (const [prefix, enPrefix, cnPrefix, twPrefix] of [
    ['', 'Distilled', '蒸馏的', '蒸餾的'], ['Diluted', 'Diluted', '稀释的', '稀釋的'],
    ['Concentrated', 'Concentrated', '浓缩的', '濃縮的'], ['Potent', 'Potent', '强效的', '強效的'],
  ]) {
    anointReagents[`${prefix}Liquid${name}`] = reagent(`${enPrefix} ${name}`, `${cnPrefix}${cn}`, `${twPrefix}${tw}`, color);
  }
}

const recipeCache = new Map<GameId, Promise<AnointRecipes>>();
export function loadAnointRecipes(game: GameId): Promise<AnointRecipes> {
  let pending = recipeCache.get(game);
  if (!pending) {
    pending = loadDataManifest('/data')
      .then((manifest) =>
        fetchVersionedDataJson<AnointRecipes>('/data', `${game}-anoint-recipes.json`, manifest),
      )
      .catch((error) => {
        recipeCache.delete(game);
        throw error;
      });
    recipeCache.set(game, pending);
  }
  return pending;
}

const ANOINT_LINE_RE = /^(?:\{[^}]+\})*Allocates\s+(.+)$/i;
const VOICES_SOCKET_ALLOC_RE = /^Allocates\s+\d+\s+.*jewel\s+sockets?$/i;

const POE1_BLIGHT_ANOINTABLE_UNIQUES = new Set([
  'stranglegasp',
  'the stampede',
  'sporeguard',
  'breathstealer',
  'cowl of the ceraunophile',
  'cowl of the cryophile',
  'cowl of the thermophile',
  'blightwell',
]);

function extractAnointNotableFromLine(line: string): string | null {
  const trimmed = line.trim();
  const clean = stripItemModTags(trimmed);
  if (VOICES_SOCKET_ALLOC_RE.test(clean)) return null;
  const match = trimmed.match(ANOINT_LINE_RE);
  return match?.[1]?.trim() || null;
}

export function isItemAnointable(
  item: Item | undefined,
  slot: EquipmentSlotId,
  game: GameId,
): boolean {
  if (slot === 'Amulet') return true;
  if (game !== 'poe1' || !item) return false;
  if (POE1_BLIGHT_ANOINTABLE_UNIQUES.has(item.name.trim().toLowerCase())) return true;
  return [...item.implicits, ...item.explicits].some((raw) => {
    const clean = stripItemModTags(raw);
    return (
      /This item can be anointed by Cassia/i.test(clean) ||
      /Can have .* Anointed/i.test(clean) ||
      /\bCan be Anointed\b/i.test(clean) ||
      /\bBlighted?\b/i.test(clean) ||
      extractAnointNotableFromLine(raw) !== null
    );
  });
}

export function getMaxAnointCount(item?: Item): number {
  if (!item) return 1;
  let cap = item.name.trim().toLowerCase() === 'stranglegasp' ? 4 : 1;
  for (const raw of [...item.implicits, ...item.explicits]) {
    const clean = stripItemModTags(raw);
    const additional = clean.match(/Can have (\d+) additional Enchantment/i);
    if (additional) cap = Math.max(cap, 1 + Number(additional[1]));
    if (/Can have (?:a second|an additional) Enchantment/i.test(clean)) cap = Math.max(cap, 2);
    const anointCap = clean.match(/Can have (\d+) (?:additional )?Anoint/i);
    if (anointCap) cap = Math.max(cap, Number(anointCap[1]));
  }
  const existing = getCurrentAnointNotableNames(item).length;
  return Math.max(1, Math.min(4, Math.max(cap, existing)));
}

export function getCurrentAnointNotableNames(item?: Item): string[] {
  if (!item) return [];
  return item.implicits
    .map((line) => extractAnointNotableFromLine(line))
    .filter((name): name is string => Boolean(name));
}

export function getCurrentAnointNotableName(item?: Item): string | null {
  return getCurrentAnointNotableNames(item)[0] ?? null;
}

function patchAnointInStructuredRawText(
  rawText: string | undefined,
  nextAnoints: readonly string[],
  nextImplicitCount: number,
): string | undefined {
  if (!rawText || !/^\s*(?:Rarity|Implicits)\s*:/im.test(rawText)) return undefined;
  const lines = rawText.replace(/\r\n?/g, '\n').split('\n');
  const impIdx = lines.findIndex((line) => /^\s*Implicits\s*:\s*\d+/i.test(line));
  if (impIdx < 0) return undefined;
  const oldCount = Number(lines[impIdx]!.match(/Implicits\s*:\s*(\d+)/i)?.[1] ?? 0);
  const headerLines = lines.slice(0, impIdx);
  const oldImplicitLines = lines.slice(impIdx + 1, impIdx + 1 + oldCount);
  const tailLines = lines.slice(impIdx + 1 + oldCount);
  const keptImplicits = oldImplicitLines.filter((line) => extractAnointNotableFromLine(line) === null);
  const anointRawLines = nextAnoints.map((name) => `{enchant}Allocates ${name}`);
  const mergedImplicits = [...keptImplicits, ...anointRawLines];
  const updatedCount = Math.max(nextImplicitCount, mergedImplicits.length);
  return [
    ...headerLines,
    `Implicits: ${updatedCount}`,
    ...mergedImplicits,
    ...tailLines,
  ].join('\n');
}

function syncAnointModLines(
  item: Item,
  nonAnointImplicits: readonly string[],
  nextAnoints: readonly string[],
): ItemModLine[] {
  const existing = item.modLines ?? [];
  const existingImplicitMeta = existing.filter(
    (ml) => ml.bucket !== 'explicit' && ml.bucket !== 'classRequirement' && extractAnointNotableFromLine(ml.line) === null,
  );
  const existingExplicitMeta = existing.filter(
    (ml) => ml.bucket === 'explicit' || ml.bucket === 'classRequirement',
  );

  const impQueue = [...existingImplicitMeta];
  const syncedImplicits: ItemModLine[] = nonAnointImplicits.map((raw) => {
    const clean = stripItemModTags(raw);
    const matchIdx = impQueue.findIndex((ml) => stripItemModTags(ml.line) === clean);
    if (matchIdx >= 0) return impQueue.splice(matchIdx, 1)[0]!;
    const bucket = /\{rune\}/i.test(raw)
      ? ('rune' as const)
      : /\{enchant\}/i.test(raw)
        ? ('enchant' as const)
        : ('implicit' as const);
    return { line: clean, bucket };
  });

  const anointModLines: ItemModLine[] = nextAnoints.map((name) => ({
    line: `Allocates ${name}`,
    bucket: 'enchant' as const,
  }));

  const expQueue = [...existingExplicitMeta];
  const syncedExplicits: ItemModLine[] = item.explicits.map((raw) => {
    const clean = stripItemModTags(raw);
    const matchIdx = expQueue.findIndex((ml) => stripItemModTags(ml.line) === clean);
    if (matchIdx >= 0) return expQueue.splice(matchIdx, 1)[0]!;
    return {
      line: clean,
      bucket: /^Requires Class\b/i.test(clean) ? ('classRequirement' as const) : ('explicit' as const),
      ...(/\{crafted\}/i.test(raw) ? { crafted: true } : {}),
      ...(/\{fractured\}/i.test(raw) ? { fractured: true } : {}),
      ...(/\{desecrated\}/i.test(raw) ? { desecrated: true } : {}),
      ...(/\{mutated\}/i.test(raw) ? { mutated: true } : {}),
      ...(/\{unscalable\}/i.test(raw) ? { unscalable: true } : {}),
    };
  });

  return [...syncedImplicits, ...anointModLines, ...syncedExplicits];
}

export interface ApplyAnointOptions {
  /** Optional 0-based anoint slot to replace or clear on multi-anoint items (e.g. Stranglegasp). */
  slotIndex?: number;
  /** Optional explicit cap (defaults to getMaxAnointCount(item), clamped to 1..4). */
  maxAnoints?: number;
}

export function applyAnointToItem(
  item: Item,
  notableEnName: string | null,
  options?: ApplyAnointOptions,
): CraftedCoreItem {
  const nonAnointImplicits = item.implicits.filter((line) => extractAnointNotableFromLine(line) === null);
  const existingAnoints = getCurrentAnointNotableNames(item);
  const maxAnoints = Math.max(1, Math.min(4, options?.maxAnoints ?? getMaxAnointCount(item)));
  const trimmed = notableEnName?.trim() || null;

  let nextAnoints: string[];
  if (trimmed === null) {
    if (
      options?.slotIndex !== undefined &&
      Number.isInteger(options.slotIndex) &&
      options.slotIndex >= 0 &&
      options.slotIndex < existingAnoints.length
    ) {
      nextAnoints = existingAnoints.filter((_, idx) => idx !== options.slotIndex);
    } else {
      nextAnoints = [];
    }
  } else if (options?.slotIndex !== undefined && Number.isInteger(options.slotIndex) && options.slotIndex >= 0) {
    nextAnoints = [...existingAnoints];
    if (options.slotIndex < nextAnoints.length) {
      nextAnoints[options.slotIndex] = trimmed;
    } else if (nextAnoints.length < maxAnoints) {
      if (!nextAnoints.some((a) => a.toLowerCase() === trimmed.toLowerCase())) {
        nextAnoints.push(trimmed);
      }
    } else {
      nextAnoints[maxAnoints - 1] = trimmed;
    }
  } else if (maxAnoints <= 1) {
    nextAnoints = [trimmed];
  } else if (existingAnoints.some((a) => a.toLowerCase() === trimmed.toLowerCase())) {
    nextAnoints = [...existingAnoints];
  } else if (existingAnoints.length < maxAnoints) {
    nextAnoints = [...existingAnoints, trimmed];
  } else {
    nextAnoints = [...existingAnoints.slice(0, maxAnoints - 1), trimmed];
  }

  const nextImplicits = [...nonAnointImplicits, ...nextAnoints.map((name) => `Allocates ${name}`)];
  const nextModLines = syncAnointModLines(item, nonAnointImplicits, nextAnoints);
  const nextRawText = patchAnointInStructuredRawText(item.rawText, nextAnoints, nextImplicits.length);
  const existingCorruptedImplicits = (item as CraftedCoreItem).corruptedImplicits;

  return {
    ...item,
    craftState: undefined,
    ...(existingCorruptedImplicits !== undefined
      ? { corruptedImplicits: [...existingCorruptedImplicits] }
      : {}),
    rawText: nextRawText,
    implicits: nextImplicits,
    modLines: nextModLines,
  };
}

export function withSlotAnoint(
  build: Build,
  slot: EquipmentSlotId,
  name: string | null,
  options?: ApplyAnointOptions,
): Build {
  const equipped = build.equipped[slot];
  let item = equipped ? build.items[equipped] : undefined;
  if (!item) {
    if (slot !== 'Amulet') return build;
    let newId = 'anoint-amulet';
    for (let suffix = 1; build.items[newId]; suffix++) newId = `anoint-amulet-${suffix}`;
    item = {
      id: newId, name: 'Amber Amulet', nameZh: '琥珀护身符', nameZhTw: '琥珀護身符',
      baseName: 'Amber Amulet', rarity: 'NORMAL', slotType: 'Amulet', quality: 0, implicits: [], explicits: [],
    } satisfies Item;
  }
  return {
    ...build,
    items: { ...build.items, [item.id]: applyAnointToItem(item, name, options) },
    equipped: { ...build.equipped, [slot]: item.id },
  };
}

export function withAmuletAnoint(
  build: Build,
  name: string | null,
  options?: ApplyAnointOptions,
): Build {
  return withSlotAnoint(build, 'Amulet', name, options);
}

const searchCache = new WeakMap<PassiveNode, { recipe: string; text: string }>();
export function matchesAnointSearch(node: PassiveNode, recipe: string[], query: string): boolean {
  if (!query.trim()) return true;
  const recipeKey = [recipe.join(','), node.name.zh, node.name.zhTw, node.statsZh?.join('|'), node.statsZhTw?.join('|')].join(';');
  let cached = searchCache.get(node);
  if (!cached || cached.recipe !== recipeKey) {
    const text = [node.name.en, node.name.zh, node.name.zhTw, ...node.stats, ...(node.statsZh ?? []), ...(node.statsZhTw ?? []),
    ...(['en', 'zh-CN', 'zh-TW'] as Locale[]).map(locale => localizeText(node.name, locale)),
    ...(['en', 'zh-CN', 'zh-TW'] as Locale[]).flatMap(locale => node.stats.map(stat => localizeStatLine(stat, locale))),
      ...recipe.flatMap(id => Object.values(anointReagents[id] ?? {}))].join(' ').toLocaleLowerCase();
    cached = { recipe: recipeKey, text };
    searchCache.set(node, cached);
  }
  return query.trim().toLocaleLowerCase().split(/\s+/).every(word => cached.text.includes(word));
}

const POE2_V1_ANOINT_IDS = new Set([4423, 27290, 27417, 37688, 46565, 56366, 59263, 62001, 63659]);

/** These recipe IDs referred to unrelated, un-anointable notables before 1.0. */
export function isAnointRecipeAllowedForTree(nodeId: number, tree: PassiveTreeData): boolean {
  const version = tree.version.trim().replace(/^v/i, '').replace(/\./g, '_');
  return !(tree.game === 'poe2' && /^0(?:_|$)/.test(version) && POE2_V1_ANOINT_IDS.has(nodeId));
}

export function anointCandidates(build: Build, tree: PassiveTreeData, recipes: AnointRecipes): PassiveNode[] {
  const allocated = new Set([...build.tree.allocatedNodeIds, ...getAllWeaponSetNodeIds(build.tree)]);
  return Object.values(tree.nodes).filter(node => !node.isClassOptionShadow && node.kind === 'notable' && recipes[node.id] && isAnointRecipeAllowedForTree(node.id, tree) && !allocated.has(node.id));
}

export interface RankedAnoint { nodeId: number; dpsPct: number; ehpPct: number }
/** Evaluate actual amulet replacement, including removal of its previous anoint, in worker batches. */
export async function rankAnointNotables(build: Build, nodes: PassiveNode[], sort: 'dps' | 'ehp', locale: Locale, cancelled = () => false): Promise<RankedAnoint[]> {
  const baseline = (await calculateBatchInWorker([{ key: 'base', build }], locale)).base!;
  const ranked: RankedAnoint[] = [];
  for (let offset = 0; offset < nodes.length && !cancelled(); offset += 16) {
    const batch = nodes.slice(offset, offset + 16);
    const outputs = await calculateBatchInWorker(batch.map(node => ({ key: String(node.id), build: withAmuletAnoint(build, node.name.en) })), locale);
    for (const node of batch) {
      const output = outputs[node.id]!;
      ranked.push({ nodeId: node.id,
        dpsPct: (output.offence.totalDps - baseline.offence.totalDps) / Math.max(1, baseline.offence.totalDps) * 100,
        ehpPct: (output.defence.effectiveHitPool - baseline.defence.effectiveHitPool) / Math.max(1, baseline.defence.effectiveHitPool) * 100 });
    }
  }
  return ranked.sort((a, b) => (sort === 'dps' ? b.dpsPct - a.dpsPct : b.ehpPct - a.ehpPct));
}

export function notableLabel(node: PassiveNode, locale: Locale): string { return localizeText(node.name, locale); }
