import { getAllWeaponSetNodeIds } from '@webpob/core';
import type { Build, GameId, Item, Locale, PassiveNode, PassiveTreeData } from '@webpob/core';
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

export function getCurrentAnointNotableName(item?: Item): string | null {
  return item?.implicits.map(line => line.match(/^Allocates (.+)$/)?.[1]).find(Boolean) ?? null;
}

export function applyAnointToItem(item: Item, notableEnName: string | null): CraftedCoreItem {
  return { ...item, craftState: undefined, corruptedImplicits: undefined, rawText: undefined, implicits: [
    ...item.implicits.filter(line => !/^Allocates\s/.test(line)),
    ...(notableEnName?.trim() ? [`Allocates ${notableEnName.trim()}`] : []),
  ] };
}

export function withAmuletAnoint(build: Build, name: string | null): Build {
  const equipped = build.equipped.Amulet;
  let newId = 'anoint-amulet';
  for (let suffix = 1; build.items[newId]; suffix++) newId = `anoint-amulet-${suffix}`;
  const item = (equipped && build.items[equipped]) || {
    id: newId, name: 'Amber Amulet', nameZh: '琥珀护身符', nameZhTw: '琥珀護身符',
    baseName: 'Amber Amulet', rarity: 'NORMAL', slotType: 'Amulet', quality: 0, implicits: [], explicits: [],
  } satisfies Item;
  return { ...build, items: { ...build.items, [item.id]: applyAnointToItem(item, name) }, equipped: { ...build.equipped, Amulet: item.id } };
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
