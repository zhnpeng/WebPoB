import { isHistoricTimelessJewel } from '@webpob/calc';
import { parseItemText } from '@webpob/codec';
import {
  stripPoe2ClientKeyMarkup,
  type Build, type GameId, type Item, type Locale, type PassiveNode, type PassiveTreeData,
} from '@webpob/core';
import { toSimplifiedZh, toTraditionalZh, uiText } from '@webpob/i18n';
import {
  computeJewelSocketPointCost, isPoe1InvalidHistoricJewelSocket, poe2LimitedJewelKey, resolveReusableSocketJewelId,
} from './itemBuildTransition';
import { resolveLocalizedItemDisplay } from './itemDisplayName';
import {
  canFitJewelInDiscoverableSocket, findJewelSocketNearestLandmark, formatJewelSocketLandmarkLabel,
} from './jewelSocketDiscovery';
import { isJewelItem } from './jewelSockets';
import { matchesCompiledPassiveSearch, type CompiledPassiveSearch } from './passiveTreeSearch';
import { isClusterJewelItem } from './poe1/clusterSubgraphLayout';
import { isPoe2BasicOnlyJewelSocket, isPoe2SinisterJewelSocketId } from './poe2/poe2JewelSockets';

type JewelPreset = Pick<Item, 'name' | 'baseName' | 'explicits'> & {
  nameZh: string;
  nameZhTw: string;
  rarity: 'RARE' | 'MAGIC';
};

export const TREE_JEWEL_PRESETS: Record<GameId, readonly JewelPreset[]> = {
  poe1: [
    {
      name: 'Cobalt Spell Jewel', nameZh: '钴蓝法术珠宝', nameZhTw: '鈷藍法術珠寶', baseName: 'Cobalt Jewel',
      rarity: 'RARE', explicits: ['7% increased maximum Life', '14% increased Spell Damage', '+15% to Global Critical Strike Multiplier'],
    },
    {
      name: 'Crimson Melee Jewel', nameZh: '赤红近战珠宝', nameZhTw: '赤紅近戰珠寶', baseName: 'Crimson Jewel',
      rarity: 'RARE', explicits: ['7% increased maximum Life', '14% increased Melee Physical Damage', '6% increased Attack Speed'],
    },
    {
      name: 'Viridian Crit ES Jewel', nameZh: '翠绿护盾暴击珠宝', nameZhTw: '翠綠護盾暴擊珠寶', baseName: 'Viridian Jewel',
      rarity: 'RARE', explicits: ['8% increased maximum Energy Shield', '14% increased Elemental Damage', '+15% to Global Critical Strike Multiplier'],
    },
  ],
  poe2: [
    {
      name: 'Ruby', nameZh: '红玉', nameZhTw: '紅玉', baseName: 'Ruby',
      rarity: 'MAGIC', explicits: ['10% increased Attack Damage', '10% increased Stun Threshold'],
    },
    {
      name: 'Emerald', nameZh: '翡翠', nameZhTw: '翠綠', baseName: 'Emerald',
      rarity: 'MAGIC', explicits: ['10% increased Attack Damage', '3% increased Attack Speed'],
    },
    {
      name: 'Storm Star', nameZh: '风暴之星 · 蓝玉', nameZhTw: '風暴之星 · 藍玉', baseName: 'Sapphire',
      rarity: 'RARE', explicits: ['10% increased Spell Damage', '10% increased Elemental Damage', '3% increased Cast Speed'],
    },
    {
      name: 'Flame Spark', nameZh: '焰火 · 宝钻', nameZhTw: '焰火 · 寶鑽', baseName: 'Diamond',
      rarity: 'RARE', explicits: ['10% increased Elemental Damage', '10% increased Attack Damage', '3% increased Attack Speed'],
    },
  ],
};

export function socketItem(build: Build, nodeId: number) {
  const id = build.tree.socketedJewels?.[nodeId];
  return id ? build.items[id] : undefined;
}

export function canOpenPoe1TimelessForSocket(nodeId: number): boolean {
  return !isPoe1InvalidHistoricJewelSocket(nodeId);
}

export function canOpenPoe1EndgameForSocket(build: Build, nodeId: number): boolean {
  return !isClusterJewelItem(socketItem(build, nodeId));
}

export function jewelTitle(item: Item, game: GameId, locale: Locale) {
  const display = resolveLocalizedItemDisplay(item, locale, game);
  const title = stripPoe2ClientKeyMarkup(display.listTitle || display.displayBase);
  return locale === 'zh-TW' ? toTraditionalZh(title) : title;
}

function fitsTreeSocket(build: Build, tree: PassiveTreeData, nodeId: number, item: Item) {
  if (!isJewelItem(item, build.game)) return false;
  // The generic PoE 2 classifier also accepts explicit "Jewel" bases from pasted PoE 1 items.
  if (build.game === 'poe2' && /(?:Crimson|Cobalt|Viridian|Prismatic|Cluster|Eye) Jewel$/i.test(item.baseName.trim())) return false;
  return canFitJewelInDiscoverableSocket(build, tree, nodeId, item);
}

export function treeStashJewels(build: Build, tree: PassiveTreeData, nodeId: number) {
  const used = new Set([...Object.values(build.equipped), ...Object.values(build.tree.socketedJewels ?? {})]);
  return Object.values(build.items).filter(item => !used.has(item.id) && fitsTreeSocket(build, tree, nodeId, item));
}

export function parseTreeJewelEdit(build: Build, tree: PassiveTreeData, nodeId: number, raw: string): Item | null {
  const item = parseItemText(raw, `tree-jewel-${crypto.randomUUID()}`, build.game);
  if (!item || !['RARE', 'MAGIC', 'NORMAL'].includes(item.rarity) || !fitsTreeSocket(build, tree, nodeId, item)) return null;
  const current = socketItem(build, nodeId);
  if (current && current.rarity === item.rarity
    && current.baseName.trim().toLowerCase() === item.baseName.trim().toLowerCase()
    && current.name.trim().toLowerCase() === item.name.trim().toLowerCase()) {
    return { ...item, id: resolveReusableSocketJewelId(build, nodeId, 'tree-jewel') };
  }
  return item;
}

export function allowsUniqueJewels(build: Build, tree: PassiveTreeData, nodeId: number) {
  return build.game === 'poe1' || (!isPoe2SinisterJewelSocketId(nodeId) && !isPoe2BasicOnlyJewelSocket(nodeId, tree));
}

export function treeJewelEditor(build: Build, tree: PassiveTreeData, nodeId: number) {
  const item = socketItem(build, nodeId);
  if (build.game === 'poe1') {
    if (item && canOpenPoe1TimelessForSocket(nodeId) && isHistoricTimelessJewel(item, build.game)) return 'timeless';
    if (item?.rarity === 'UNIQUE' && canOpenPoe1EndgameForSocket(build, nodeId) && [item.name, item.nameZh, item.nameZhTw].some(name =>
      /^(?:Watcher['’]s Eye|Forbidden (?:Flesh|Flame)|守望之眼|看守之眼|禁[断斷](?:之)?(?:火|肉|血肉|烈焰|火焰))$/i.test(name?.trim() ?? ''))) return 'endgame';
    return 'picker';
  }
  if (!allowsUniqueJewels(build, tree, nodeId)) return 'picker';
  if (!item) return treeStashJewels(build, tree, nodeId).length ? 'picker' : 'workshop';
  const workshopJewel = poe2LimitedJewelKey(item) || isHistoricTimelessJewel(item, 'poe2') ||
    /^(?:Time-Lost|失落的|时迭|時迭)/i.test(item.baseName);
  return workshopJewel ? 'workshop' : 'picker';
}

export function treeJewelRow(build: Build, tree: PassiveTreeData, node: PassiveNode, allocated: boolean, locale: Locale) {
  const item = socketItem(build, node.id);
  const points = allocated ? 0 : computeJewelSocketPointCost(build, node.id, tree).points;
  const landmark = findJewelSocketNearestLandmark(tree, node.id, locale);
  const label = formatJewelSocketLandmarkLabel(
    uiText(locale, '珠宝插槽', 'Jewel Socket', '珠寶插槽') + ' #' + node.id, landmark, locale);
  const name = item && jewelTitle(item, build.game, locale);
  const status = name
    ? uiText(locale, `已镶嵌：${name}`, `Socketed: ${name}`, `已鑲嵌：${name}`)
    : allocated ? uiText(locale, '已点亮 · 空槽', 'Allocated · Empty', '已點亮 · 空槽')
    : points ? uiText(locale, `+${points} 点可点亮`, `+${points} pts`, `+${points} 點可點亮`)
    : uiText(locale, '无法点亮', 'Unreachable', '無法點亮');
  const raw = [label, status, item?.name, item?.nameZh, item?.nameZhTw, item?.baseName].join(' ').toLowerCase();
  return { node, label, status, allocated, occupied: Boolean(item), points, raw, simp: toSimplifiedZh(raw) };
}

type JewelRow = ReturnType<typeof treeJewelRow>;

export function compareTreeJewelRows(a: JewelRow, b: JewelRow) {
  const rank = (row: JewelRow) => row.allocated ? Number(row.occupied) : row.points ? 2 : 3;
  return rank(a) - rank(b) || (a.points ?? 0) - (b.points ?? 0) || a.node.id - b.node.id;
}

export function matchesTreeJewelRow(row: JewelRow, query: CompiledPassiveSearch) {
  return query.mode === 'empty' || matchesCompiledPassiveSearch(row, query);
}

export function treeJewelHint(locale: Locale, occupied: boolean, points: number | null) {
  if (occupied) return uiText(locale, '点击调整此珠宝参数或更换珠宝', 'Click to edit jewel parameters or replace', '點擊調整此珠寶參數或更換珠寶');
  if (points === 0) return uiText(locale, '点击镶嵌或制作珠宝', 'Click to socket or craft a jewel', '點擊鑲嵌或製作珠寶');
  if (points === null) return uiText(locale, '无法点亮此插槽', 'Socket unreachable', '無法點亮此插槽');
  return uiText(locale, `点击点亮路径（+${points} 点），点亮后可镶嵌珠宝`,
    `Click to allocate (+${points} pts) to unlock jewel socket`, `點擊點亮路徑（+${points} 點），點亮後可鑲嵌珠寶`);
}
