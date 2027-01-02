import {
  getWeaponSlotsForSet,
  getPoe2SquireBaseSlot,
  hasPoe2SquireUiState,
  isPoe2SquireSlot,
  POE2_SQUIRE_SLOTS,
  type Poe2SquireSlotId,
  isMainHandWeaponSlot,
  isSlotActiveForWeaponSet,
  POE2_WEAPON_SET_3_SLOTS,
  hasThirdWeaponSetState,
  isOffHandWeaponSlot,
  POE2_PROSPERO_COIN_SLOTS,
  hasProsperosCoinsUiState,
  hasProsperosBladeUnlock,
  isProsperoCoinSlot,
  stripPoe2ClientKeyMarkup,
  POE2_EXTRA_RING_SLOT,
  hasExtraRingSlotUiState,
  hasPoe2ExtraRingSlotUnlock,
} from '@webpob/core';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PlannerDialog, plannerText } from './PlannerDialog';
import { AnointRecipeChips } from './AnointRecipeChips';
import {
  anointCandidates,
  getCurrentAnointNotableNames,
  getMaxAnointCount,
  isItemAnointable,
  loadAnointRecipes,
  matchesAnointSearch,
  notableLabel,
  withSlotAnoint,
  type AnointRecipes,
} from '../utils/anointPlanner';
import { getLoadedTreeNodeSprites, loadTreeNodeSprites, type TreeNodeSpriteManifest } from '../utils/treeNodeSprites';
import { ChevronDown, ChevronRight, ClipboardPaste, Copy, Diamond, ExternalLink, FlaskConical, Gem, GitCompareArrows, Hammer, Layers, Power, PowerOff, Search, Shield, Sparkles, Sprout, Star, Swords, Trash2, TrendingUp, X } from 'lucide-react';
import { getDisplayItemModEntries, type Build, type GameId, type Locale, type PassiveTreeData, type EquipmentSlotId, type Item } from '@webpob/core';
import {
  getGemsForGame,
  getRuleset,
  getTreeForGame,
  getUniquesForGame,
  instantiateUniqueItem,
  listBaseItemsForGame,
  type CompactUniqueEntry,
} from '@webpob/data';
import { formatItemToPobText, parseItemText } from '@webpob/codec';
import type { Poe2TimelessFinderJewelId, RankedUniqueUpgrade } from '@webpob/calc';
import {
  POE2_SPLIT_PERSONALITY_VARIANTS,
  createPoe2SplitPersonalityItem,
  isHistoricTimelessJewel,
  isPoe2SplitPersonalityJewel,
  type Poe2SplitPersonalityClassId,
} from '@webpob/calc';
import { resolveItemEffectiveStats } from '@webpob/calc/localItem';
import { getSlotLabel, isPoe2AffinityGrantLine, localizePoe2AffinityGrantLine, localizeStatLine, lookupPoe2Affinity, t, toTraditionalZh, uiText } from '@webpob/i18n';
import { useWebPobStore, weaponComparisonSlot } from '../store/useWebPobStore';
import { formatItemSetTitle } from '../utils/buildDisplayLabels';
import {
  buildItemTradeSearchUrl,
  isMeaningfulTraditionalName,
  localizedVariantCaption,
  resolveLocalizedItemDisplay,
  resolveLocalizedBaseName,
  type TradeRealm,
} from '../utils/itemDisplayName';
import {
  canWieldTwoHandedMartialInOneHand,
  canWieldWeaponInOneHand,
  canOfferUniqueOffHand,
  fitsSquireSlot,
  getDisabledPoe2OffHands,
  inferCompatibleSquireSlot,
  isSquireOffhandDisabled,
  isPoe2Sceptre,
  resolveSceptreEquipSlot,
  selectedWeaponPair,
  hasCantUseBodyArmour,
  matchesUniqueLibrarySearch,
  validatePoe2OffHandSlot,
} from '../utils/itemSlotRules';
import { getDisabledPoe2Flasks, naturalPoe2FlaskSlot, resolvePoe2FlaskSlot } from '../utils/poe2/poe2FlaskSlots';
import { detectParentItemSubSockets, type ItemSubSocketInfo } from '../utils/itemSubSockets';
import {
  getEquipmentSlotGroupLabel,
  groupEquipmentSlots,
  isCraftableEquipmentSlot,
  type EquipmentSlotGroupId,
} from '../utils/itemSlotGroups';
import {
  isClusterJewelItem,
  parseClusterJewelVisualMeta,
} from '../utils/poe1/clusterSubgraphLayout';
import { isJewelItem, listBuildJewelSocketEntries, type BuildJewelSocketEntry } from '../utils/jewelSockets';
import { allocateAndSocketJewelInBuild, allocateJewelSocketInBuild, isPoe1InvalidHistoricJewelSocket } from '../utils/itemBuildTransition';
import {
  canFitJewelInDiscoverableSocket,
  describeJewelEvictionConflict,
  findJewelSocketNearestLandmark,
  formatJewelSocketLandmarkLabel,
  listDiscoverableJewelSockets,
  type DiscoverableJewelSocketOption,
} from '../utils/jewelSocketDiscovery';
import { buildCraftedRareItem, formatCatalystBadgeText, formatItemCatalystQualityLine } from '../utils/rareWorkbench';
import {
  applyBaseImplicitVariantToItem,
  applyUniqueVariantToItem,
  getBaseImplicitVariantState,
  getUniqueVariantOptions,
} from '../utils/poe2/itemVariantSwitch';
import {
  calculateBuildInWorker,
  checkItemPasteInWorker,
  rankUniqueUpgradesInWorker,
} from '../workers/calcWorkerClient';
import { ItemCompareModal } from './ItemCompareModal';
import { ItemIcon } from './ItemIcon';
import { EquipmentPaperdoll, POE1_WICKERMAN_SLOTS, isPoe1WickermanActive } from './EquipmentPaperdoll';
import { GearSummaryDrawer } from './GearSummaryDrawer';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { Poe2RuneEditorPanel } from './poe2/Poe2RuneEditorPanel';
import { ItemSubSocketInspector } from './ItemSubSocketInspector';
import { AnointButton, ItemStatusBadges, ModBadges, UniqueWorkbenchPanel } from './poe2/UniqueWorkbenchPanel';
import { Poe1UniqueWorkbenchPanel } from './poe1/Poe1UniqueWorkbenchPanel';
import { applyPoe1UniqueVariant, getPoe1UniqueVariantState } from '../utils/poe1/poe1UniqueWorkbench';
import { itemDisplayRows, saveUnique, uniqueRolls } from '../utils/poe2/uniqueWorkbench';
import { countEquippedPoe2AffinityTagItems, getPoe2AffinityTierRows } from '../utils/poe2/poe2JewelWorkshopHydration';
import { RareWorkbenchPanel, type LoadEquippedRequest } from './RareWorkbenchPanel';
import { getJewelTransparencyHint } from '../utils/jewelHints';
import {
  buildRareItemTradeQuery,
  extractItemTradeAffixes,
  type TradeSlotOverride,
} from '../utils/itemTradeAffixQuery';

const TradeWeightedSumModal = lazyWithRetry(() =>
  import('./TradeWeightedSumModal').then(m => ({ default: m.TradeWeightedSumModal })),
);
const RareItemTradeModal = lazyWithRetry(() =>
  import('./RareItemTradeModal').then(m => ({ default: m.RareItemTradeModal })),
);
const AnointSelectorModal = lazyWithRetry(() => import('./AnointSelectorModal'));
const Poe2JewelWorkshopModal = lazyWithRetry(() => import('./poe2/Poe2JewelWorkshopModal').then(m => ({ default: m.Poe2JewelWorkshopModal })));
const Poe2TimelessJewelFinderModal = lazyWithRetry(() =>
  import('./poe2/Poe2TimelessJewelFinderModal').then(m => ({ default: m.Poe2TimelessJewelFinderModal })),
);
const TimelessJewelFinderModal = lazyWithRetry(() =>
  import('./poe1/TimelessJewelFinderModal').then(m => ({ default: m.TimelessJewelFinderModal })),
);
const EndgameJewelBuilderModal = lazyWithRetry(() =>
  import('./EndgameJewelBuilderModal').then(m => ({ default: m.EndgameJewelBuilderModal })),
);

const EXAMPLE_EN_ITEM = `Item Class: Body Armours
Rarity: Rare
Storm Shroud
Vaal Regalia
--------
Quality: +20% (augmented)
Energy Shield: 620 (augmented)
--------
+95 to maximum Life
+44% to Fire Resistance
+42% to Lightning Resistance
32% increased Spell Damage`;

const EXAMPLE_ZH_ITEM = `物品类别: 胸甲
稀有度: 稀有
风暴帷幕
瓦尔法衣
--------
品质: +20%（已增强）
能量护盾: 620（已增强）
--------
最大生命 +95
火焰抗性 +44%
闪电抗性 +42%
法术伤害提高 32%`;

const RARITY_COLOR: Record<Item['rarity'], string> = {
  NORMAL: 'text-zinc-200 border-zinc-600/50',
  MAGIC: 'text-blue-300 border-blue-500/40',
  RARE: 'text-yellow-200 border-yellow-500/40',
  UNIQUE: 'text-orange-400 border-orange-500/50',
};

const UNIQUE_SLOT_FILTERS = [
  'ALL',
  'Weapon 1',
  'Weapon 2',
  'Body Armour',
  'Helmet',
  'Gloves',
  'Boots',
  'Amulet',
  'Ring 1',
  'Belt',
  'Flask 1',
  'Charm 1',
  'Jewel',
] as const;

const SLOT_GROUP_ICONS = {
  weapons: Swords,
  armour: Shield,
  accessories: Gem,
  flasks: FlaskConical,
  charms: Star,
  grafts: Sprout,
  squire: Shield,
} satisfies Record<EquipmentSlotGroupId, typeof Swords>;

export function isRingEquipmentSlot(slot: string): slot is 'Ring 1' | 'Ring 2' | 'Ring 3' {
  return slot === 'Ring 1' || slot === 'Ring 2' || slot === 'Ring 3';
}

export function resolveRingTargetEquipSlot(
  build: Pick<Build, 'game' | 'activeWeaponSet' | 'equipped' | 'tree' | 'config'>,
  preferredSlot: EquipmentSlotId,
): EquipmentSlotId {
  if (isRingEquipmentSlot(preferredSlot)) {
    return preferredSlot;
  }
  const unlockedRingSlots: EquipmentSlotId[] = [
    'Ring 1',
    'Ring 2',
    ...(hasPoe2ExtraRingSlotUnlock(build) ? [POE2_EXTRA_RING_SLOT] : []),
  ];
  return unlockedRingSlots.find((slot) => !build.equipped[slot]) ?? 'Ring 1';
}

export function matchesUniqueSlotFilter(
  entrySlot: string,
  slotFilter: string,
  allowWeaponInOffhand = false,
): boolean {
  if (slotFilter === 'ALL') return true;
  if (entrySlot === slotFilter) return true;
  if (isRingEquipmentSlot(slotFilter) && isRingEquipmentSlot(entrySlot)) return true;
  if (slotFilter.startsWith('Flask ') && entrySlot.startsWith('Flask ')) return true;
  if (slotFilter.startsWith('Charm ') && entrySlot.startsWith('Charm ')) return true;
  if (slotFilter === 'Weapon 2' && entrySlot === 'Weapon 1' && allowWeaponInOffhand) return true;
  return false;
}

export function resolveCraftingItem(socket: Pick<BuildJewelSocketEntry, 'item'> | null, equipped?: Item | null) {
  return socket?.item ?? equipped ?? null;
}

export function createItemModFormatter(tree: PassiveTreeData, game: GameId, locale: Locale) {
  // Most items have no allocation. Only build the version-specific index on demand.
  let names: Map<string, string> | undefined;
  return (line: string) => {
    const match = locale !== 'en' && /^(?:Allocates|配置|設定)\s+([A-Za-z].*)$/i.exec(line.trim());
    if (match) {
      if (!names) {
        names = new Map();
        for (const { name } of Object.values(tree.nodes)) {
          const label = locale === 'zh-TW' ? name.zhTw || toTraditionalZh(name.zh) : name.zh;
          if (label && /[\u3400-\u9fff]/.test(label)) names.set(name.en.trim().toLowerCase(), label);
        }
      }
      const name = names.get(match[1]!.trim().toLowerCase());
      if (name) return (locale === 'zh-TW' ? '設定 ' : '配置 ') + name;
      return localizeStatLine('Allocates ' + match[1], locale, game);
    }
    return game === 'poe2'
      ? localizePoe2AffinityGrantLine(line, locale) ?? localizeStatLine(line, locale, 'poe2')
      : localizeStatLine(line, locale, game);
  };
}

export function getBuildStashItems(build: Build) {
  const bound = new Set([...Object.values(build.equipped), ...Object.values(build.tree.socketedJewels ?? {})]);
  const showSquire = hasPoe2SquireUiState(build);
  return Object.values(build.items).filter(item => !bound.has(item.id)).map(item => ({
    item,
    target: showSquire ? inferCompatibleSquireSlot(item, build.equipped, build.items) : undefined,
  }));
}

// Gear in an inactive loadout may be equipped here, but deleting it would
// leave a dangling reference when switching back to that loadout.
function canRemoveItem(build: Build, id: string, slot?: Poe2SquireSlotId) {
  return (!slot || build.equipped[slot] === id) &&
    !Object.entries(build.equipped).some(([key, value]) => key !== slot && value === id) &&
    !Object.values(build.tree.socketedJewels ?? {}).includes(id) &&
    !build.itemSets?.some((set, index) => index !== (build.activeItemSetIndex ?? 0) && Object.values(set.equipped).includes(id)) &&
    !build.treeSpecs?.some(spec => Object.values(spec.socketedJewels ?? {}).includes(id));
}

export function removeBuildItem(build: Build, id: string, slot?: Poe2SquireSlotId): Build {
  if (!canRemoveItem(build, id, slot)) return build;
  const items = { ...build.items };
  const equipped = { ...build.equipped };
  delete items[id];
  if (slot) delete equipped[slot];
  return { ...build, items, equipped };
}

// The player workbench writes to the slot it uses for base filtering. Keep
// the item's ordinary base slot separate from its Squire destination here.
function SquireWorkbench({ slot, bases, item, locale, disabled, onEquip }: {
  slot: Poe2SquireSlotId;
  bases: ReturnType<typeof listBaseItemsForGame>;
  item?: Item;
  locale: Locale;
  disabled: boolean;
  onEquip: (item: Item) => void;
}) {
  const options = useMemo(() => bases.filter(({ name }) => fitsSquireSlot({ baseName: name }, slot)), [bases, slot]);
  const [baseName, setBaseName] = useState('');
  const [quality, setQuality] = useState(20);
  const [mods, setMods] = useState('');
  const base = options.find(option => option.name === baseName) ?? options[0];
  const loadable = item && options.some(option => option.name === item.baseName);
  return <fieldset disabled={disabled} className="pob-panel min-w-0 space-y-3 rounded-lg p-3 text-xs disabled:opacity-50">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold text-amber-200">{uiText(locale, '稀有装备制作台', 'Rare Workbench', '稀有裝備製作台')}</h3>
      {item && loadable && <button type="button" data-testid="load-equipped-to-workbench-btn" className="rounded bg-amber-500/15 px-2 py-1 text-amber-200"
        onClick={() => { setBaseName(item.baseName); setQuality(item.quality); setMods(item.explicits.join('\n')); }}>
        {uiText(locale, '载入制作台', 'Edit in Bench', '載入製作台')}
      </button>}
    </div>
    <label className="block">{getSlotLabel(locale, slot)}
      <select className="pob-input mt-1 block w-full min-w-0 truncate rounded p-2" value={base?.name ?? ''} onChange={event => setBaseName(event.target.value)}>
        {options.map(({ name }) => <option key={name} value={name}>{resolveLocalizedBaseName(name, locale, 'poe2')}</option>)}
      </select>
    </label>
    <label className="block">{uiText(locale, '品质', 'Quality', '品質')} %
      <input className="pob-input ml-2 w-16 rounded p-1" type="number" min={0} max={30} value={quality} onChange={event => setQuality(Number(event.target.value))} />
    </label>
    <label className="block">{uiText(locale, '自定义词缀（每行一条）', 'Custom modifiers (one per line)', '自訂詞綴（每行一條）')}
      <textarea className="pob-input mt-1 block w-full rounded p-2" rows={5} value={mods} onChange={event => setMods(event.target.value)} />
    </label>
    <button type="button" data-testid="workbench-equip-btn" disabled={!base} className="rounded bg-yellow-500/20 px-3 py-1.5 text-yellow-200 disabled:opacity-40"
      onClick={() => {
        if (!base) return;
        const weapon = fitsSquireSlot({ baseName: base.name }, 'Squire Weapon 1');
        onEquip(buildCraftedRareItem({ baseName: base.name, baseEntry: base.entry,
          slot: weapon ? 'Weapon 1' : getPoe2SquireBaseSlot(slot)!, quality, affixes: [],
          preservedCustomExplicits: mods.split(/\r?\n/).map(line => line.trim()).filter(Boolean) }));
      }}>
      {uiText(locale, '制作并装备', 'Craft & Equip', '製作並裝備')}
    </button>
  </fieldset>;
}

function MultiSlotAnointModal({ slot, onClose }: { slot: EquipmentSlotId; onClose: () => void }) {
  const { build, locale, treeRevision, transformBuild } = useWebPobStore();
  const text = (en: string, cn: string, tw: string) => plannerText(locale, en, cn, tw);
  const [recipes, setRecipes] = useState<AnointRecipes>({});
  const [sprites, setSprites] = useState<TreeNodeSpriteManifest | null>(() => getLoadedTreeNodeSprites(build.game));
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [activeSlotIdx, setActiveSlotIdx] = useState<number | undefined>(undefined);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const tree = useMemo(() => getTreeForGame(build.game, build.tree.treeVersion), [build.game, build.tree.treeVersion, treeRevision]);
  const targetItem = build.items[build.equipped[slot] ?? ''];
  const currentAnoints = getCurrentAnointNotableNames(targetItem);
  const maxAnoints = getMaxAnointCount(targetItem);
  const candidates = useMemo(() => anointCandidates(build, tree, recipes), [build, tree, recipes, treeRevision, locale]);
  const rows = useMemo(
    () => candidates.filter((node) => matchesAnointSearch(node, recipes[node.id]!, query)),
    [candidates, recipes, query, treeRevision, locale],
  );
  useEffect(() => {
    let active = true;
    loadAnointRecipes(build.game)
      .then((data) => { if (active) { setRecipes(data); setLoaded(true); } })
      .catch(() => { if (active) setError(true); });
    setSprites(getLoadedTreeNodeSprites(build.game));
    void loadTreeNodeSprites(build.game).then((data) => { if (active && data) setSprites(data); });
    return () => { active = false; };
  }, [build.game]);
  const chosen = selected !== null ? tree.nodes[selected] : null;
  const resolveNotable = (enName: string) => {
    const node = Object.values(tree.nodes).find((n) => n.name.en.toLowerCase() === enName.toLowerCase());
    return node ? notableLabel(node, locale) : enName;
  };
  return (
    <PlannerDialog
      testId="anoint-selector-modal"
      title={`${getSlotLabel(locale, slot)} · ${text('Anoint Planner', '涂油规划', '塗油規劃')}`}
      onClose={onClose}
    >
      <div className="mb-3 space-y-1.5 break-words text-sm text-zinc-300">
        <p>{targetItem ? resolveLocalizedItemDisplay(targetItem, locale, build.game).listTitle : getSlotLabel(locale, slot)}</p>
        <div data-testid="current-anoint" className="flex flex-wrap items-center gap-1.5 text-xs">
          <span>
            {text('Current anoints', '当前涂油', '目前塗油')} ({currentAnoints.length}/{maxAnoints}):
          </span>
          {currentAnoints.length === 0 && <span className="text-zinc-500">{text('None', '无', '無')}</span>}
          {currentAnoints.map((anointName, idx) => (
            <span
              key={`${idx}-${anointName}`}
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 ${
                activeSlotIdx === idx
                  ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-100'
              }`}
            >
              <button
                type="button"
                className="cursor-pointer"
                onClick={() => setActiveSlotIdx((cur) => (cur === idx ? undefined : idx))}
                title={text('Click to replace this anoint slot', '点击替换此涂油槽位', '點擊替換此塗油槽位')}
              >
                #{idx + 1} {resolveNotable(anointName)}
              </button>
              <button
                type="button"
                data-testid={`anoint-remove-slot-${idx}`}
                aria-label={text('Remove anoint', '移除涂油', '移除塗油')}
                className="text-rose-300 hover:text-rose-200 cursor-pointer"
                onClick={() => transformBuild((cur) => withSlotAnoint(cur, slot, null, { slotIndex: idx, maxAnoints }))}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          {currentAnoints.length > 0 && (
            <button
              type="button"
              data-testid="anoint-remove-btn"
              className="text-rose-300 underline cursor-pointer"
              onClick={() => transformBuild((cur) => withSlotAnoint(cur, slot, null, { maxAnoints }))}
            >
              {text('Clear all', '清空全部', '清空全部')}
            </button>
          )}
        </div>
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        <input
          data-testid="anoint-search-input"
          aria-label={text('Search notable, stat or reagent', '搜索天赋、属性或油料', '搜尋天賦、屬性或油料')}
          placeholder={text('Search notable, stat or reagent', '搜索天赋、属性或油料', '搜尋天賦、屬性或油料')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="pob-input min-w-0 flex-1 rounded p-2 text-sm"
        />
      </div>
      {error && (
        <p role="alert" className="text-rose-300">
          {text('Unable to load recipes. Reopen to retry.', '配方加载失败，请重新打开重试。', '配方載入失敗，請重新開啟重試。')}
        </p>
      )}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-1">
        {!loaded && !error && <p role="status">{text('Loading recipes…', '正在加载配方…', '正在載入配方…')}</p>}
        {loaded && rows.length === 0 && <p>{text('No matching unallocated notables', '没有匹配的未分配核心天赋', '沒有符合的未配置核心天賦')}</p>}
        {rows.map((node) => (
          <button
            type="button"
            data-testid="anoint-notable-row"
            aria-pressed={selected === node.id}
            key={node.id}
            onClick={() => setSelected(node.id)}
            className={`block w-full min-w-0 rounded border p-3 text-left cursor-pointer ${
              selected === node.id ? 'border-amber-400 bg-amber-400/10' : 'border-zinc-700 hover:bg-white/5'
            }`}
          >
            <div className="flex flex-wrap justify-between gap-1 text-sm font-semibold">
              <span>{notableLabel(node, locale)}</span>
            </div>
            <div className="my-2">
              <AnointRecipeChips recipe={recipes[node.id]!} locale={locale} sprites={sprites} iconSize={18} />
            </div>
            {((locale === 'zh-TW' ? node.statsZhTw ?? node.statsZh : locale === 'zh-CN' ? node.statsZh : undefined) ?? node.stats).map((stat, index) => (
              <p key={index} className="break-words text-xs text-zinc-400">
                {localizeStatLine(stat, locale, build.game)}
              </p>
            ))}
          </button>
        ))}
      </div>
      <button
        type="button"
        data-testid="anoint-apply-btn"
        disabled={!chosen}
        onClick={() => {
          if (!chosen) return;
          transformBuild((cur) =>
            withSlotAnoint(cur, slot, chosen.name.en, {
              slotIndex: activeSlotIdx,
              maxAnoints,
            }),
          );
          setActiveSlotIdx(undefined);
          if (maxAnoints <= 1) onClose();
        }}
        className="mt-3 shrink-0 rounded bg-amber-500 px-4 py-2 font-semibold text-black disabled:opacity-40 cursor-pointer"
      >
        {activeSlotIdx !== undefined
          ? text(`Replace anoint #${activeSlotIdx + 1}`, `替换第 ${activeSlotIdx + 1} 个涂油`, `替換第 ${activeSlotIdx + 1} 個塗油`)
          : maxAnoints > 1 && currentAnoints.length < maxAnoints
            ? text('Add anoint', '添加涂油', '新增塗油')
            : text('Apply anoint', '应用涂油', '套用塗油')}
        {chosen ? ` · ${notableLabel(chosen, locale)}` : ''}
      </button>
    </PlannerDialog>
  );
}

function restrictedSocket(entry: BuildJewelSocketEntry) {
  return ('sinisterOnlyNonUnique' in entry && Boolean(entry.sinisterOnlyNonUnique)) ||
    ('basicJewelOnly' in entry && Boolean(entry.basicJewelOnly));
}

function nestedJewelSocket(entry: BuildJewelSocketEntry) {
  return entry.depth > 0 || isPoe1InvalidHistoricJewelSocket(entry.nodeId);
}

function pointCost(points: number, locale: Locale) {
  return uiText(locale, `+${points} 点`, `+${points} pts`, `+${points} 點`);
}

function StashJewelPicker({ build, tree, locale, item, sockets, selectedNodeId, onSocket }: {
  build: Build;
  tree: PassiveTreeData;
  locale: Locale;
  item: Item;
  sockets: DiscoverableJewelSocketOption[];
  selectedNodeId: number | null;
  onSocket: (nodeId: number) => void;
}) {
  const [chosenId, setChosenId] = useState(selectedNodeId);
  // Discovery orders compatible targets by empty, occupied, then shortest path.
  const target = sockets.find(socket => socket.nodeId === chosenId) ?? sockets[0];
  const conflict = target && describeJewelEvictionConflict(build, tree, target.nodeId, item, locale);
  const cost = target?.pointsToAllocate ? pointCost(target.pointsToAllocate, locale) : null;
  return <>
    {target && (
      <select data-testid={`stash-jewel-target-select-${item.id}`}
        aria-label={uiText(locale, '目标珠宝插槽', 'Target jewel socket', '目標珠寶插槽')}
        className="pob-input min-w-0 max-w-full flex-1 basis-48 rounded px-1 py-1 text-[11px]"
        value={target.nodeId} onChange={event => setChosenId(Number(event.target.value))}>
        {sockets.map(socket => {
          const occupant = socket.item && resolveLocalizedItemDisplay(socket.item, locale, build.game).listTitle;
          const name = occupant && (locale === 'en' || /[\u3400-\u9fff]/.test(occupant)) ? ` · ${occupant}` : '';
          const label = socket.allocated && socket.occupied
            ? `${socket.label} · ${uiText(locale, '已镶嵌', 'Occupied', '已鑲嵌')}${name}`
            : socket.optionLabel;
          return <option key={socket.nodeId} value={socket.nodeId}>{stripPoe2ClientKeyMarkup(label)}</option>;
        })}
      </select>
    )}
    <button type="button" data-testid={`stash-socket-jewel-btn-${item.id}`} disabled={!target}
      className="rounded bg-sky-500/15 px-2 py-1 text-sky-200 disabled:opacity-40"
      onClick={() => target && onSocket(target.nodeId)}>
      {cost
        ? uiText(locale, `点亮并插入 (${cost})`, `Allocate & Socket (${cost})`, `點亮並插入 (${cost})`)
        : target?.occupied
          ? uiText(locale, '替换到插槽', 'Replace Jewel', '替換到插槽')
          : uiText(locale, '插入珠宝', 'Socket Jewel', '插入珠寶')}
    </button>
    {(target?.occupied || conflict) && (
      <p role="status" data-testid={`stash-jewel-eviction-hint-${item.id}`}
        className="order-last w-full text-[11px] text-amber-300 [overflow-wrap:anywhere]">
        {target?.occupied && uiText(locale, `将替换插槽 #${target.nodeId} 中的珠宝。`, `Replaces the jewel in #${target.nodeId}. `, `將替換插槽 #${target.nodeId} 中的珠寶。`)}
        {conflict?.message}
      </p>
    )}
  </>;
}

export function ItemsTab() {
  const [anointOpen, setAnointOpen] = useState(false);
  const [anointSlot, setAnointSlot] = useState<EquipmentSlotId>('Amulet');
  const anointSource = useRef<Item | undefined>(undefined);
  const openAnoint = (targetSlot: EquipmentSlotId = 'Amulet') => {
    setAnointSlot(targetSlot);
    anointSource.current = build.items[build.equipped[targetSlot] ?? ''];
    setAnointOpen(true);
  };
  const closeAnoint = useCallback(() => {
    setAnointOpen(false);
    const { build, updateItem } = useWebPobStore.getState();
    const amulet = build.items[build.equipped.Amulet ?? ''];
    const previous = anointSource.current;
    if (build.game === 'poe2' && amulet?.rarity === 'UNIQUE' && !amulet.sanctified &&
        previous?.id === amulet.id && amulet.implicits !== previous.implicits) {
      const allocated = amulet.implicits.find(line => /^Allocates /.test(line));
      const next = { ...amulet, rawText: amulet.rawText ?? previous.rawText,
        implicits: amulet.implicits.filter(line => !allocated || !line.startsWith('{enchant}Allocates ')) };
      updateItem(saveUnique(next, uniqueRolls(next)));
    }
  }, []);
  const {
    locale,
    build,
    calc,
    treeRevision,
    buildSessionEpoch,
    addItem,
    transformBuild,
    updateItem,
    equipItem,
    unequipSlot,
    socketJewel,
    focusPassiveNode,
    toggleFlaskActive,
    setBuildMeta,
    switchItemSet,
    addItemSet,
    deleteItemSet,
    openCraftingBench,
  } = useWebPobStore();
  const [pasteText, setPasteText] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<EquipmentSlotId>(() =>
    build.game === 'poe2' ? getWeaponSlotsForSet(build.activeWeaponSet).main : 'Weapon 1');
  useEffect(() => {
    if (build.game !== 'poe2') return;
    const slots = getWeaponSlotsForSet(build.activeWeaponSet);
    setSelectedSlot(slot => isOffHandWeaponSlot(slot) ? slots.off : isMainHandWeaponSlot(slot) ? slots.main : slot);
    setCompareSlot(null);
  }, [build.game, build.activeWeaponSet, build.activeItemSetIndex]);
  const [equipmentView, setEquipmentView] = useState<'visual' | 'list'>('visual');
  const [collapsedGroups, setCollapsedGroups] = useState<Partial<Record<EquipmentSlotGroupId | 'wickerman', boolean>>>({});
  const [loadWorkbenchRequest, setLoadWorkbenchRequest] = useState<LoadEquippedRequest | null>(null);
  const loadWorkbenchRequestId = useRef(0);
  const [selectedJewelSocketId, setSelectedJewelSocketId] = useState<number | null>(null);
  const [tradeWeightedOpen, setTradeWeightedOpen] = useState(false);
  const closeTradeWeighted = useCallback(() => setTradeWeightedOpen(false), []);
  const [selectedSubSocketKey, setSelectedSubSocketKey] = useState<string | null>(null);
  const [jewelTool, setJewelTool] = useState<'workshop' | 'timeless' | 'endgame' | null>(null);
  const [poe2FinderInit, setPoe2FinderInit] = useState<{
    socketNodeId: number;
    jewelKey: Poe2TimelessFinderJewelId;
    conqueror: string;
    seed?: number;
    desecratedOverrides?: string[];
    desecratedPassiveGrants?: string[];
  } | null>(null);
  const closeJewelTool = useCallback(() => {
    setPoe2FinderInit(null);
    setJewelTool(null);
  }, []);
  const [compareSlot, setCompareSlot] = useState<EquipmentSlotId | null>(null);
  const [compareJewelSocket, setCompareJewelSocket] = useState<{ nodeId: number; label: string } | null>(null);
  const [gearSummaryOpen, setGearSummaryOpen] = useState(false);
  const jewelSectionRef = useRef<HTMLDivElement | null>(null);
  const openJewelSection = () => jewelSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const selectJewelSocket = (nodeId: number) => {
    setSelectedJewelSocketId(nodeId);
    setSelectedSubSocketKey(null);
  };
  const [uniqueSearch, setUniqueSearch] = useState('');
  const [uniqueSlotFilter, setUniqueSlotFilter] = useState<(typeof UNIQUE_SLOT_FILTERS)[number]>('ALL');
  const [advisorOpen, setAdvisorOpen] = useState(false);
  const [advisorSort, setAdvisorSort] = useState<'dps' | 'ehp'>('dps');
  const [tradeRealm, setTradeRealm] = useState<TradeRealm>(() =>
    locale === 'zh-CN' ? 'tencent' : 'intl',
  );
  const [rareTradeTarget, setRareTradeTarget] = useState<{
    item: Item;
    slot?: TradeSlotOverride;
  } | null>(null);
  const closeRareTrade = useCallback(() => setRareTradeTarget(null), []);

  useEffect(() => {
    setLoadWorkbenchRequest(null);
  }, [selectedSlot, selectedJewelSocketId, selectedSubSocketKey, build.id]);

  const handleWorkbenchLoad = useCallback((id: number) => {
    setLoadWorkbenchRequest((current) => current?.id === id ? null : current);
  }, []);

  useEffect(() => {
    setTradeRealm(locale === 'zh-CN' ? 'tencent' : 'intl');
  }, [locale]);

  useEffect(() => {
    setSelectedSubSocketKey(null);
    setSelectedJewelSocketId(null);
    setPoe2FinderInit(null);
    setJewelTool(null);
  }, [build.game, buildSessionEpoch]);

  const ruleset = getRuleset(build.game);
  const showSquire = hasPoe2SquireUiState(build);
  const squireSlot = showSquire && isPoe2SquireSlot(selectedSlot) && selectedJewelSocketId === null
    ? selectedSlot : undefined;
  const blockedOffhand = showSquire && isSquireOffhandDisabled(build.equipped, build.items);
  const equipmentSlots = useMemo(() => {
    // These imported slots are optional and are absent from the default rulesets.
    const optionalSlots: EquipmentSlotId[] = [
      'Ring 3',
      'Graft 1',
      'Graft 2',
      ...(build.game === 'poe2' ? (['Arm 1', 'Arm 2', 'Leg 1', 'Leg 2', 'Arm', 'Leg'] as const) : []),
    ];
    return [...new Set([
      ...ruleset.equipmentSlots.filter(slot => !POE2_WEAPON_SET_3_SLOTS.includes(slot) || hasThirdWeaponSetState(build)),
      ...(hasThirdWeaponSetState(build) ? POE2_WEAPON_SET_3_SLOTS : []),
      ...(hasExtraRingSlotUiState(build) ? [POE2_EXTRA_RING_SLOT] : []),
      ...(showSquire ? POE2_SQUIRE_SLOTS : []),
      ...(hasProsperosCoinsUiState(build) ? POE2_PROSPERO_COIN_SLOTS : []),
      ...(isPoe1WickermanActive(build) ? POE1_WICKERMAN_SLOTS : []),
      ...optionalSlots.filter((slot) => Boolean(build.equipped[slot])),
    ])];
  }, [ruleset.equipmentSlots, build, showSquire]);
  useEffect(() => {
    setSelectedSlot((slot) => equipmentSlots.includes(slot) ? slot : 'Weapon 1');
  }, [equipmentSlots]);
  const slotGroups = useMemo(() => {
    const wickermanActive = isPoe1WickermanActive(build);
    return [
      ...groupEquipmentSlots(
        wickermanActive ? equipmentSlots.filter(slot => !POE1_WICKERMAN_SLOTS.includes(slot)) : equipmentSlots,
        build,
      ),
      ...(wickermanActive ? [{ id: 'wickerman' as const, slots: [...POE1_WICKERMAN_SLOTS] }] : []),
    ];
  }, [equipmentSlots, build]);

  const officialUniques = useMemo(() => {
    void treeRevision;
    return getUniquesForGame(build.game);
  }, [build.game, treeRevision, locale]);

  const canWield2HIn1H = useMemo(() => {
    void treeRevision;
    return canWieldTwoHandedMartialInOneHand(build);
  }, [build, treeRevision]);

  const cantUseBodyArmour = useMemo(() => hasCantUseBodyArmour(build), [build]);

  const disabledSlots = useMemo<Partial<Record<EquipmentSlotId, string>>>(() => ({
    ...getDisabledPoe2OffHands(build, locale),
    ...getDisabledPoe2Flasks(build, locale),
    ...(blockedOffhand ? { 'Squire Weapon 2': uiText(locale,
      '侍从正使用双手武器', 'Squire is using a two-handed weapon', '侍從正使用雙手武器') } : {}),
    ...(cantUseBodyArmour ? { 'Body Armour': uiText(locale, '祭礼之雨已禁用', 'Disabled by Bringer of Rain', '祭禮之雨已禁用') } : {}),
    ...(build.game === 'poe2' && equipmentSlots.includes(POE2_EXTRA_RING_SLOT) && !hasPoe2ExtraRingSlotUnlock(build)
      ? {
          [POE2_EXTRA_RING_SLOT]: uiText(
            locale,
            '需分配「伸展的手指」天赋',
            'Requires Unfurled Finger passive',
            '需配置「展露之指」天賦',
          ),
        }
      : {}),
    ...Object.fromEntries(
      equipmentSlots
        .filter((slot) => isProsperoCoinSlot(slot) && !hasProsperosBladeUnlock(build))
        .map((slot) => [
          slot,
          uiText(locale, '需分配「普洛斯彼罗之刃」天赋', "Requires Prospero's Blade passive", '需配置「普洛斯彼羅之刃」天賦'),
        ]),
    ),
  }), [cantUseBodyArmour, build, equipmentSlots, locale, blockedOffhand, treeRevision]);

  const tree = useMemo(() => {
    void treeRevision;
    return getTreeForGame(build.game, build.tree.treeVersion);
  }, [build.game, build.tree.treeVersion, treeRevision]);

  const formatItemMod = useMemo(() => createItemModFormatter(tree, build.game, locale),
    [tree, build.game, locale, treeRevision]);
  const affinityTagCounts = useMemo(() => build.game === 'poe2' ? countEquippedPoe2AffinityTagItems(build) : {}, [build]);
  const renderItemMod = (line: string) => {
    const formatted = formatItemMod(line);
    const affinity = build.game === 'poe2' && isPoe2AffinityGrantLine(line) ? lookupPoe2Affinity(line) : undefined;
    if (!affinity) return formatted;
    return <>
      {formatted}
      <ol className="mb-1 ml-2 border-l border-slate-700 pl-2 text-[11px] [overflow-wrap:anywhere]">
        {getPoe2AffinityTierRows(affinity, locale, affinityTagCounts[affinity.tag] ?? 0).map(({ step, bonus, active }) => (
          <li key={step} value={step} data-active={active} className={active ? 'text-emerald-300' : 'text-slate-500'}>
            {step}. {bonus}{active && <span className="ml-1" aria-label={uiText(locale, '已生效', 'Active', '已生效')}>✓</span>}
          </li>
        ))}
      </ol>
    </>;
  };

  const jewelSocketEntries = useMemo(() => {
    void treeRevision;
    return listBuildJewelSocketEntries(build, tree, locale);
  }, [build, tree, locale, treeRevision]);

  const occupiedJewelCount = useMemo(
    () => jewelSocketEntries.filter((e) => Boolean(e.item)).length,
    [jewelSocketEntries],
  );

  const activeJewelEntry = useMemo<BuildJewelSocketEntry | null>(
    () =>
      selectedJewelSocketId !== null
        ? jewelSocketEntries.find((e) => e.nodeId === selectedJewelSocketId) ?? null
        : null,
    [selectedJewelSocketId, jewelSocketEntries],
  );

  const findCompatibleTargetJewelSocket = useCallback(
    (jewel: Item): BuildJewelSocketEntry | undefined => {
      const canFit = (entry: BuildJewelSocketEntry) =>
        canFitJewelInDiscoverableSocket(build, tree, entry.nodeId, jewel, entry.maxClusterSize);
      if (activeJewelEntry && canFit(activeJewelEntry)) {
        return activeJewelEntry;
      }
      return jewelSocketEntries.find((e) => e.allocated && !e.item && canFit(e));
    },
    [activeJewelEntry, jewelSocketEntries, build, tree],
  );

  const setupSockets = useMemo(
    () => jewelSocketEntries.length ? [] :
      listDiscoverableJewelSockets(build, tree, locale, { includeUnallocated: true, maxUnallocated: 5 }),
    [build, tree, locale, jewelSocketEntries],
  );

  const allocateSocket = (nodeId: number) => {
    transformBuild(cur => allocateJewelSocketInBuild(cur, nodeId, tree));
    selectJewelSocket(nodeId);
  };

  const workshopSetupSocket = useMemo(
    () => setupSockets.find(s => !s.sinisterOnlyNonUnique && !s.basicJewelOnly) ?? setupSockets[0],
    [setupSockets],
  );
  const toolSocketId = activeJewelEntry && !restrictedSocket(activeJewelEntry)
    && !(jewelTool === 'timeless' && nestedJewelSocket(activeJewelEntry))
    ? activeJewelEntry.nodeId
    : workshopSetupSocket?.nodeId;
  const jewelTools = (entry?: BuildJewelSocketEntry) => {
    const open = (tool: NonNullable<typeof jewelTool>, event?: React.MouseEvent) => {
      event?.stopPropagation();
      if (entry) selectJewelSocket(entry.nodeId);
      setJewelTool(tool);
    };
    const buttonClass = entry
      ? 'rounded border px-1.5 py-0.5 text-[10px] font-medium'
      : 'flex-1 rounded border px-2 py-1.5 text-xs font-semibold';
    if (build.game === 'poe2') {
      if (entry && restrictedSocket(entry)) return null;
      return <button type="button"
        data-testid={entry ? `jewel-socket-workshop-btn-${entry.nodeId}` : 'items-open-poe2-workshop-btn'}
        className={`${buttonClass} border-purple-500/50 bg-purple-500/15 text-purple-200 hover:bg-purple-500/25`}
        onClick={(e) => open('workshop', e)}>
        {entry ? uiText(locale, '工坊调参', 'Workshop', '工坊調參') : uiText(locale, '特殊珠宝工坊', 'Jewel Workshop', '特殊珠寶工坊')}
      </button>;
    }
    return <>
      {(!entry || !nestedJewelSocket(entry)) && (
        <button type="button" data-testid={entry ? `jewel-socket-timeless-btn-${entry.nodeId}` : 'items-open-poe1-timeless-btn'}
          className={`${buttonClass} border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20`}
          onClick={(e) => open('timeless', e)}>
          {entry ? uiText(locale, '永恒珠宝', 'Timeless', '永恆珠寶') : uiText(locale, '永恒珠宝查找器', 'Timeless Jewel Finder', '永恆珠寶搜尋器')}
        </button>
      )}
      {!(entry?.item && isClusterJewelItem(entry.item)) && (
        <button type="button" data-testid={entry ? `jewel-socket-endgame-btn-${entry.nodeId}` : 'items-open-poe1-endgame-btn'}
          className={`${buttonClass} border-rose-500/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20`}
          onClick={(e) => open('endgame', e)}>
          {entry ? uiText(locale, '珠宝工坊', 'Builder', '珠寶工坊') : uiText(locale, '毕业珠宝工坊', 'Endgame Jewel Builder', '畢業珠寶工坊')}
        </button>
      )}
    </>;
  };
  const resolveTargetEquipSlot = (
    item: Item,
    preferredSlot: EquipmentSlotId,
  ): EquipmentSlotId => {
    if (isPoe2SquireSlot(preferredSlot)) {
      if (squireSlot) return squireSlot;
      preferredSlot = getWeaponSlotsForSet(build.activeWeaponSet).main;
    }
    const itemSlotType = getPoe2SquireBaseSlot(item.slotType) ?? item.slotType;
    const { weaponStats } = item;
    if (isPoe2Sceptre(build.game, item.baseName)) return resolveSceptreEquipSlot(build, item, preferredSlot);
    if (build.game === 'poe1' && itemSlotType !== 'Any' && POE1_WICKERMAN_SLOTS.includes(itemSlotType)) {
      return itemSlotType;
    }
    if (itemSlotType === 'Any') return preferredSlot;
    if (itemSlotType === "Prospero's Coin 1") {
      return isProsperoCoinSlot(preferredSlot) ? preferredSlot
        : POE2_PROSPERO_COIN_SLOTS.find(slot => !build.equipped[slot]) ?? "Prospero's Coin 1";
    }
    if (itemSlotType === 'Weapon 1') {
      if (
        (isOffHandWeaponSlot(preferredSlot)) &&
        canWieldWeaponInOneHand(weaponStats, canWield2HIn1H)
      ) {
        return preferredSlot;
      }
      if (isMainHandWeaponSlot(preferredSlot)) return preferredSlot;
      if (build.game === 'poe2') return getWeaponSlotsForSet(build.activeWeaponSet).main;
      return 'Weapon 1';
    }
    if (itemSlotType === 'Weapon 2') {
      if (isOffHandWeaponSlot(preferredSlot)) return preferredSlot;
      if (build.game === 'poe2') return getWeaponSlotsForSet(build.activeWeaponSet).off;
      return 'Weapon 2';
    }
    if (itemSlotType === 'Ring 1') {
      return resolveRingTargetEquipSlot(build, preferredSlot);
    }
    if (itemSlotType === 'Flask 1' || itemSlotType === 'Flask 2') {
      if (build.game === 'poe2') {
        return resolvePoe2FlaskSlot(build, naturalPoe2FlaskSlot(item), preferredSlot);
      }
      if (preferredSlot.startsWith('Flask ')) return preferredSlot;
      return itemSlotType;
    }
    if (itemSlotType === 'Charm 1' && preferredSlot.startsWith('Charm ')) {
      return preferredSlot;
    }
    return itemSlotType;
  };

  const rejectInvalidOffHand = (item: Item, slot: EquipmentSlotId): boolean => {
    if (!isOffHandWeaponSlot(slot) && !isPoe2SquireSlot(slot)) return false;
    const result = validatePoe2OffHandSlot(build, item, slot, locale);
    if (result.valid) return false;
    setStatusMsg({ ok: false, text: result.reason! });
    return true;
  };

  const stash = useMemo(() => {
    // Pathfinding is shared by jewels with the same socket requirements.
    const byType = new Map<string, DiscoverableJewelSocketOption[]>();
    return getBuildStashItems(build).map(row => {
      const { item } = row;
      if (!isJewelItem(item, build.game)) return { ...row, sockets: undefined };
      const key = build.game === 'poe2' ? `${item.rarity}:${item.baseName}:${isHistoricTimelessJewel(item, 'poe2')}`
        : isClusterJewelItem(item) ? `cluster:${parseClusterJewelVisualMeta(item).sizeIndex}`
        : isHistoricTimelessJewel(item, 'poe1') ? 'historic' : 'normal';
      let sockets = byType.get(key);
      if (!sockets) {
        sockets = listDiscoverableJewelSockets(build, tree, locale, {
          forItem: item, includeUnallocated: true, maxUnallocated: 6,
        }).filter(socket => socket.allocated || socket.pointsToAllocate !== null);
        byType.set(key, sockets);
      }
      return { ...row, sockets };
    });
  }, [build, tree, locale, treeRevision]);
  const highlightJewels = occupiedJewelCount === 0 && stash.some(row => row.sockets);
  const equipFromStash = (item: Item, slot: EquipmentSlotId) => {
    if (rejectInvalidOffHand(item, slot)) return;
    equipItem(slot, item.id);
    if ((slot.startsWith('Flask ') || slot.startsWith('Charm ')) && !build.activeFlaskSlots?.[slot]) {
      toggleFlaskActive(slot);
    }
    setSelectedSlot(slot);
    setSelectedJewelSocketId(null);
    setSelectedSubSocketKey(null);
  };

  const filteredUniques = useMemo(() => {
    const q = uniqueSearch.trim().toLowerCase().replace(/^(?:暗金|传奇|傳奇)\s*/, '');
    const list: CompactUniqueEntry[] = [];
    for (const u of officialUniques) {
      const allowOff = uniqueSlotFilter === 'Weapon 2' && u.s === 'Weapon 1' &&
        canOfferUniqueOffHand(build.game, u.b, canWield2HIn1H);
      if (squireSlot) {
        if ((squireSlot === 'Squire Weapon 2' && blockedOffhand) ||
            !fitsSquireSlot({ baseName: u.b, slotType: u.s }, squireSlot)) continue;
      } else if (!matchesUniqueSlotFilter(u.s, uniqueSlotFilter, allowOff)) continue;
      if (q) {
        const variants = u.variants ?? (build.game === 'poe2' && u.en === 'Split Personality' ? POE2_SPLIT_PERSONALITY_VARIANTS.map(v => ({ ...v, e: [v.explicit] })) : []);
        if (!matchesUniqueLibrarySearch(u, q, variants)) continue;
      }
      list.push(u);
      if (list.length >= 60) break;
    }
    return list;
  }, [officialUniques, uniqueSearch, uniqueSlotFilter, build.game, canWield2HIn1H, treeRevision, locale, squireSlot, blockedOffhand]);

  const handleParse = (autoEquip: boolean) => {
    const parsed = parseItemText(pasteText, undefined, build.game);
    if (!parsed) {
      setStatusMsg({ ok: false, text: t(locale, 'items.parseError') });
      return;
    }

    const beforeCalc = calc;
    const parsedIsJewel = isJewelItem(parsed, build.game);
    if (autoEquip && parsedIsJewel && squireSlot && rejectInvalidOffHand(parsed, squireSlot)) return;
    let targetSlot: EquipmentSlotId | undefined;
    let targetJewelEntry: BuildJewelSocketEntry | undefined;

    if (parsedIsJewel) {
      if (autoEquip) {
        targetJewelEntry = findCompatibleTargetJewelSocket(parsed);
      }
      if (targetJewelEntry) {
        socketJewel(targetJewelEntry.nodeId, parsed);
        setSelectedJewelSocketId(targetJewelEntry.nodeId);
        setSelectedSubSocketKey(null);
      } else {
        addItem(parsed);
      }
    } else {
      targetSlot = autoEquip
        ? resolveTargetEquipSlot(parsed, selectedSlot)
        : undefined;
      if (targetSlot && rejectInvalidOffHand(parsed, targetSlot)) return;
      addItem(parsed, targetSlot);
      if (targetSlot) {
        setSelectedSlot(targetSlot);
        setSelectedJewelSocketId(null);
      }
    }

    // Count how many item modifiers + base stats actively participate in calculation
    const resolved = resolveItemEffectiveStats(parsed, build.game, { playerLevel: build.level });
    const totalModLines = parsed.implicits.length + parsed.explicits.length;
    const globalLines = [...resolved.globalImplicits, ...resolved.globalExplicits];
    const consumedLocalCount = totalModLines - globalLines.length;
    const didEquipOrSocket = Boolean(targetSlot || targetJewelEntry);
    const destLabel = targetJewelEntry
      ? targetJewelEntry.label
      : targetSlot
        ? getSlotLabel(locale, targetSlot)
        : t(locale, 'items.stash');
    const updatedBuild = useWebPobStore.getState().build;

    const noEmptySocketNote =
      parsedIsJewel && autoEquip && !targetJewelEntry
        ? ` · ${uiText(
            locale,
            '可先在左侧选中一个珠宝槽再粘贴或点击「对比 / 编辑」替换',
            'Select a Jewel Socket on the left or click Compare / Edit to socket it',
            '可先在左側選中一個珠寶槽再貼上或點擊「對比 / 編輯」替換',
          )}`
        : '';

    setStatusMsg({
      ok: true,
      text: `${t(locale, 'items.parseSuccess')} (${displayName(parsed)} → ${destLabel}${noEmptySocketNote})`,
    });
    setPasteText('');

    void checkItemPasteInWorker(updatedBuild, globalLines, locale)
      .then(({ parsedGlobalCount, output: afterCalc }) => {
        const activeModCount = consumedLocalCount + parsedGlobalCount;
        let deltaSummary = '';
        if (didEquipOrSocket) {
          const parts: string[] = [];
          const dDps = Math.round(afterCalc.offence.totalDps - beforeCalc.offence.totalDps);
          const dLife = Math.round(afterCalc.defence.life - beforeCalc.defence.life);
          const dEs = Math.round(afterCalc.defence.energyShield - beforeCalc.defence.energyShield);
          const dArm = Math.round(afterCalc.defence.armour - beforeCalc.defence.armour);
          const dEva = Math.round(afterCalc.defence.evasion - beforeCalc.defence.evasion);
          const dRes =
            (afterCalc.defence.fireResist - beforeCalc.defence.fireResist) +
            (afterCalc.defence.coldResist - beforeCalc.defence.coldResist) +
            (afterCalc.defence.lightningResist - beforeCalc.defence.lightningResist) +
            (afterCalc.defence.chaosResist - beforeCalc.defence.chaosResist);
          if (dDps !== 0) parts.push(`DPS ${dDps > 0 ? '+' : ''}${dDps.toLocaleString()}`);
          if (dLife !== 0) parts.push(`${uiText(locale, '生命', 'Life')} ${dLife > 0 ? '+' : ''}${dLife}`);
          if (dEs !== 0) parts.push(`${uiText(locale, '护盾', 'ES')} ${dEs > 0 ? '+' : ''}${dEs}`);
          if (dArm !== 0) parts.push(`${uiText(locale, '护甲', 'Armour')} ${dArm > 0 ? '+' : ''}${dArm}`);
          if (dEva !== 0) parts.push(`${uiText(locale, '闪避', 'Evasion', '閃避值')} ${dEva > 0 ? '+' : ''}${dEva}`);
          if (dRes !== 0) parts.push(`${uiText(locale, '抗性', 'Res')} ${dRes > 0 ? '+' : ''}${dRes}%`);
          if (parts.length > 0) {
            deltaSummary = ` · ${parts.join(' / ')}`;
          }
        }
        const modCountNote =
          totalModLines > 0
            ? ` · ${uiText(locale, `词缀已生效 ${activeModCount}/${totalModLines}`, `${activeModCount}/${totalModLines} mods active`)}`
            : '';
        setStatusMsg({
          ok: true,
          text: `${t(locale, 'items.parseSuccess')} (${displayName(parsed)} → ${destLabel}${modCountNote}${deltaSummary}${noEmptySocketNote})`,
        });
      })
      .catch(() => {
        // keep initial success banner on worker error
      });
  };

  const sinisterSelected = build.game === 'poe2' && !!activeJewelEntry && restrictedSocket(activeJewelEntry);
  const handleEquipUnique = (entry: CompactUniqueEntry, explicitSlot?: EquipmentSlotId, variantId?: string) => {
    const item = build.game === 'poe2' && entry.en === 'Split Personality' && !entry.variants?.length
      ? createPoe2SplitPersonalityItem((variantId ?? 'Warrior') as Poe2SplitPersonalityClassId)
      : instantiateUniqueItem(build.game, entry, 20, variantId);
    // Resolve catalog ranges before granted-skill discovery (e.g. Level (1-20) Sand Blink).
    if (build.game === 'poe2') {
      const rolled = parseItemText(formatItemToPobText(item, 'poe2'), item.id, 'poe2');
      if (rolled) {
        item.implicits = rolled.implicits;
        item.explicits = rolled.explicits;
      }
    }
    if (entry.s === 'Jewel') {
      const targetJewelSocket = findCompatibleTargetJewelSocket(item);
      if (targetJewelSocket) {
        socketJewel(targetJewelSocket.nodeId, item);
        setSelectedJewelSocketId(targetJewelSocket.nodeId);
        setSelectedSubSocketKey(null);
        setStatusMsg({
          ok: true,
          text: uiText(
            locale,
            `已将传奇珠宝「${entry.zh ?? entry.en}」镶嵌至 ${targetJewelSocket.label}`,
            `Socketed unique jewel "${entry.en}" into ${targetJewelSocket.label}`,
            `已將傳奇珠寶「${isMeaningfulTraditionalName(entry.zhTw, entry.en) ? entry.zhTw : entry.zh ? toTraditionalZh(entry.zh) : entry.en}」鑲嵌至 ${targetJewelSocket.label}`,
          ),
        });
      } else {
        addItem(item);
        setStatusMsg({
          ok: true,
          text: uiText(
            locale,
            `已将传奇珠宝「${entry.zh ?? entry.en}」加入物品栏，可在左侧选中珠宝插槽或前往天赋树镶嵌`,
            `Added unique jewel "${entry.en}" to stash. Select a Jewel Socket on the left or on the Tree to socket it.`,
            `已將傳奇珠寶「${isMeaningfulTraditionalName(entry.zhTw, entry.en) ? entry.zhTw : entry.zh ? toTraditionalZh(entry.zh) : entry.en}」加入物品欄，可在左側選中珠寶插槽或前往天賦樹鑲嵌`,
          ),
        });
      }
      return;
    }
    const charmItem = entry.s === 'Charm 1' || item.slotType.startsWith('Charm ');
    const targetSlot =
      squireSlot ?? explicitSlot ?? (charmItem
        ? ((['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'] as EquipmentSlotId[])
            .find((slot) => !build.equipped[slot]) ?? 'Charm 1')
        : resolveTargetEquipSlot(item, uniqueSlotFilter === 'Weapon 2' && isPoe2Sceptre(build.game, item.baseName)
          ? selectedWeaponPair(build, selectedSlot).off : selectedSlot));
    if (rejectInvalidOffHand(item, targetSlot)) return;
    addItem(item, targetSlot);
    equipItem(targetSlot, item.id);
    // addItem already activates flasks. Only charms need a separate toggle.
    if (targetSlot.startsWith('Charm ') && !build.activeFlaskSlots?.[targetSlot]) {
      toggleFlaskActive(targetSlot);
    }
    setSelectedSlot(targetSlot);
    setSelectedJewelSocketId(null);
  };

  const displayUniqueEntryName = (u: CompactUniqueEntry) =>
    locale === 'zh-TW'
      ? isMeaningfulTraditionalName(u.zhTw, u.en) ? u.zhTw : (u.zh ? toTraditionalZh(u.zh) : u.en)
      : locale === 'zh-CN'
        ? u.zh || u.en
        : u.en;

  const displayInfo = (item: Item) => resolveLocalizedItemDisplay(item, locale, build.game);

  const displayName = (item: Item) => displayInfo(item).displayName;

  const displayBase = (item: Item) => displayInfo(item).displayBase;

  const equippedItem = build.equipped[selectedSlot]
    ? build.items[build.equipped[selectedSlot]!]
    : undefined;

  const benchItem = activeJewelEntry ? activeJewelEntry.item : equippedItem;
  const poe2Unique = build.game === 'poe2' && benchItem?.rarity === 'UNIQUE' ? benchItem : undefined;
  const poe1Unique = build.game === 'poe1' && benchItem?.rarity === 'UNIQUE' ? benchItem : undefined;
  const unique = poe2Unique ?? poe1Unique;
  const canCraftRare = isCraftableEquipmentSlot(selectedSlot) || Boolean(activeJewelEntry);
  const showBench = canCraftRare || Boolean(unique);
  const [rareReplacement, setRareReplacement] = useState(false);
  const benchRef = useRef<HTMLDivElement>(null);
  useEffect(() => setRareReplacement(false), [benchItem?.id, selectedSlot, build.id]);
  const openUnique = () => {
    setRareReplacement(false);
    requestAnimationFrame(() => {
      benchRef.current?.focus({ preventScroll: true });
      benchRef.current?.scrollIntoView({ block: 'nearest' });
    });
  };
  const resolvedEquipped = useMemo(
    () => (equippedItem ? resolveItemEffectiveStats(equippedItem, build.game, { playerLevel: build.level }) : undefined),
    [equippedItem, build.game, build.level],
  );
  const equippedUniqueVariantState = useMemo(
    () =>
      equippedItem
        ? build.game === 'poe1'
          ? getPoe1UniqueVariantState(equippedItem)
          : getUniqueVariantOptions(build.game, equippedItem)
        : null,
    [equippedItem, build.game],
  );
  const equippedImplicitVariantState = useMemo(
    () => equippedItem ? getBaseImplicitVariantState(build.game, equippedItem) : null,
    [equippedItem, build.game],
  );
  const localizeSpiritSkill = (name: string | undefined) => {
    if (!name) return '';
    const gem = getGemsForGame('poe2').find((entry) => entry.name.en.toLowerCase() === name.toLowerCase());
    return locale === 'en'
      ? name
      : locale === 'zh-TW'
        ? (gem?.name.zhTw ?? (gem?.name.zh ? toTraditionalZh(gem.name.zh) : name))
        : (gem?.name.zh ?? name);
  };

  const allBases = useMemo(() => {
    void treeRevision;
    return listBaseItemsForGame(build.game);
  }, [build.game, treeRevision]);

  const subSocketsByParent = useMemo(() => {
    const map = new Map<EquipmentSlotId, ItemSubSocketInfo[]>();
    for (const slot of equipmentSlots) {
      const itemId = build.equipped[slot];
      const item = itemId ? build.items[itemId] : undefined;
      const list = detectParentItemSubSockets(slot, item, build);
      if (list.length > 0) map.set(slot, list);
    }
    return map;
  }, [equipmentSlots, build, treeRevision]);

  const activeSubSocket = useMemo<ItemSubSocketInfo | null>(() => {
    if (!selectedSubSocketKey) return null;
    for (const list of subSocketsByParent.values()) {
      const found = list.find((s) => s.slotKey === selectedSubSocketKey);
      if (found) return found;
    }
    return null;
  }, [selectedSubSocketKey, subSocketsByParent]);

  const selectedSlotSubSockets = subSocketsByParent.get(selectedSlot) ?? [];

  const [rankedUniqueUpgrades, setRankedUniqueUpgrades] = useState<RankedUniqueUpgrade[]>([]);
  useEffect(() => {
    if (!advisorOpen || squireSlot) {
      setRankedUniqueUpgrades([]);
      return;
    }
    let cancelled = false;
    void rankUniqueUpgradesInWorker(build, weaponComparisonSlot(build, selectedSlot), advisorSort, 8, locale)
      .then((items) => {
        if (!cancelled) setRankedUniqueUpgrades(items);
      })
      .catch(() => {
        if (!cancelled) setRankedUniqueUpgrades([]);
      });
    return () => {
      cancelled = true;
    };
  }, [advisorOpen, build, selectedSlot, advisorSort, treeRevision, locale, squireSlot]);

  const itemSets = useMemo(
    () =>
      build.itemSets && build.itemSets.length > 0
        ? build.itemSets
        : [{ id: '1', title: uiText(locale, '默认配装', 'Default Set'), equipped: build.equipped, activeFlaskSlots: build.activeFlaskSlots }],
    [build.itemSets, build.equipped, build.activeFlaskSlots, locale],
  );
  const activeItemSetIdx = Math.max(0, Math.min(itemSets.length - 1, build.activeItemSetIndex ?? 0));

  const [itemSetBaselineDelta, setItemSetBaselineDelta] = useState<{
    dpsPct: number;
    ehpPct: number;
  } | null>(null);

  useEffect(() => {
    if (itemSets.length <= 1 || activeItemSetIdx === 0) {
      setItemSetBaselineDelta(null);
      return;
    }
    let cancelled = false;
    const baseSet = itemSets[0]!;
    void calculateBuildInWorker(
      {
        ...build,
        equipped: baseSet.equipped,
        activeFlaskSlots: baseSet.activeFlaskSlots ?? {},
      },
      locale,
    )
      .then((baseCalc) => {
        if (cancelled) return;
        const baseDps = baseCalc.offence.fullDps ?? baseCalc.offence.totalDps;
        const curDps = calc.offence.fullDps ?? calc.offence.totalDps;
        const baseEhp = Math.max(1, baseCalc.defence.effectiveHitPool);
        setItemSetBaselineDelta({
          dpsPct: baseDps > 0 ? ((curDps - baseDps) / baseDps) * 100 : 0,
          ehpPct: ((calc.defence.effectiveHitPool - baseEhp) / baseEhp) * 100,
        });
      })
      .catch(() => {
        if (!cancelled) setItemSetBaselineDelta(null);
      });
    return () => {
      cancelled = true;
    };
  }, [itemSets, activeItemSetIdx, build, calc, locale]);

  const trackedSlots = equipmentSlots.filter(
    (slot) => build.game !== 'poe2' || isSlotActiveForWeaponSet(slot, build.activeWeaponSet),
  );
  const equippedCount = trackedSlots.filter((slot) => {
    if (slot.startsWith('Flask ') || slot.startsWith('Charm ')) {
      return !disabledSlots[slot] && Boolean(build.equipped[slot]) && Boolean(build.activeFlaskSlots?.[slot]);
    }
    return Boolean(build.equipped[slot]);
  }).length;

  const equippedFlaskSlots = equipmentSlots.filter(
    (slot) => slot.startsWith('Flask ') && Boolean(build.equipped[slot]),
  );
  const allFlasksActive =
    equippedFlaskSlots.length > 0 &&
    equippedFlaskSlots.every((slot) => Boolean(build.activeFlaskSlots?.[slot]));

  const toggleAllFlasks = () => {
    const shouldEnable = !allFlasksActive;
    for (const slot of equippedFlaskSlots) {
      if (Boolean(build.activeFlaskSlots?.[slot]) !== shouldEnable) {
        toggleFlaskActive(slot);
      }
    }
  };

  return (
    <div className="h-full overflow-y-auto p-3 sm:p-4 xl:p-4 grid grid-cols-1 lg:grid-cols-12 xl:grid-cols-[276px_minmax(0,1fr)] 2xl:grid-cols-[316px_minmax(0,1fr)] gap-3.5 sm:gap-4 items-start">
      {anointOpen && (
        anointSlot === 'Amulet' && getMaxAnointCount(build.items[build.equipped.Amulet ?? '']) <= 1
          ? <Suspense fallback={null}><AnointSelectorModal onClose={closeAnoint} /></Suspense>
          : <MultiSlotAnointModal slot={anointSlot} onClose={closeAnoint} />
      )}
      {/* Left: Equipment Slots */}
      <div className="lg:col-span-4 xl:col-span-1 space-y-2.5 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-amber-200">{t(locale, 'items.title')}</h2>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="gear-summary-open"
              onClick={() => setGearSummaryOpen(true)}
              title={uiText(locale, '查看装备汇总与市集搜索', 'View gear stat totals & trade search')}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-200 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Layers className="w-3 h-3 shrink-0" />
              {uiText(locale, '装备汇总', 'Gear Totals')}
              <span className="font-mono text-[10px] text-emerald-300">
                {equippedCount}/{trackedSlots.length}
              </span>
            </button>
            <button
              type="button"
              data-testid="jump-to-jewels-btn"
              onClick={openJewelSection}
              title={uiText(locale, '跳转到天赋盘珠宝槽位', 'Jump to passive tree jewel sockets', '跳轉到天賦盤珠寶槽位')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border cursor-pointer whitespace-nowrap shrink-0 ${highlightJewels
                ? 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-400 text-amber-200 ring-1 ring-amber-400/40'
                : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-200'}`}
            >
              <Diamond className="w-3 h-3 shrink-0" />
              {uiText(locale, '珠宝', 'Jewels', '珠寶')}
              <span className="font-mono text-[10px]">{occupiedJewelCount}/{jewelSocketEntries.length}</span>
            </button>
            <select
              value={activeItemSetIdx}
              onChange={(e) => switchItemSet(Number(e.target.value))}
              className="pob-input rounded px-2 py-1 text-xs max-w-[140px]"
              title={uiText(locale, '切换配装方案', 'Switch Item Set')}
            >
              {itemSets.map((s, idx) => (
                <option key={s.id} value={idx}>
                  {formatItemSetTitle(s.title, locale)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                addItemSet(
                  uiText(locale, `配装方案 ${itemSets.length + 1}`, `Item Set ${itemSets.length + 1}`),
                  true,
                )
              }
              title={uiText(locale, '复制当前配装为新方案', 'Clone current loadout as new Item Set')}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-[#161c2b] hover:bg-[#1e263a] border border-[#2a3147] text-amber-200 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Copy className="w-3 h-3 shrink-0" />
              {uiText(locale, '新方案', 'Clone')}
            </button>
            {itemSets.length > 1 && (
              <button
                type="button"
                onClick={() => deleteItemSet(activeItemSetIdx)}
                title={uiText(locale, '删除当前配装方案', 'Delete active Item Set')}
                className="p-1 rounded text-zinc-400 hover:text-rose-400 border border-[#2a3147] cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
        {itemSetBaselineDelta && (
          <div className="rounded bg-[#111624] border border-sky-500/30 px-2.5 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2 font-mono min-w-0">
            <span className="font-sans text-zinc-400 min-w-0 break-words">
              {(() => {
                const baselineTitle = formatItemSetTitle(itemSets[0]!.title, locale);
                return uiText(locale, `对比「${baselineTitle}」:`, `vs "${baselineTitle}":`, `對比「${baselineTitle}」:`);
              })()}
            </span>
            <span className="flex items-center gap-2">
              <span className={itemSetBaselineDelta.dpsPct >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                DPS {itemSetBaselineDelta.dpsPct >= 0 ? '+' : ''}{itemSetBaselineDelta.dpsPct.toFixed(1)}%
              </span>
              <span className={itemSetBaselineDelta.ehpPct >= 0 ? 'text-sky-300 font-semibold' : 'text-rose-400 font-semibold'}>
                EHP {itemSetBaselineDelta.ehpPct >= 0 ? '+' : ''}{itemSetBaselineDelta.ehpPct.toFixed(1)}%
              </span>
            </span>
          </div>
        )}
        {build.game === 'poe1' && equippedFlaskSlots.length > 0 && (
          <div className="rounded bg-[#111624] border border-[#2a3147] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400 flex items-center gap-1.5">
              <FlaskConical className="w-3.5 h-3.5 text-emerald-300" />
              {uiText(locale, `药剂 (${equippedFlaskSlots.filter((slot) => build.activeFlaskSlots?.[slot]).length}/${equippedFlaskSlots.length} 已启用)`, `Flasks (${equippedFlaskSlots.filter((slot) => build.activeFlaskSlots?.[slot]).length}/${equippedFlaskSlots.length} active)`)}
            </span>
            <button
              type="button"
              onClick={toggleAllFlasks}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer transition ${
                allFlasksActive
                  ? 'bg-rose-500/15 border-rose-500/40 text-rose-200 hover:bg-rose-500/25'
                  : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/25'
              }`}
            >
              {allFlasksActive ? <PowerOff className="w-3 h-3" /> : <Power className="w-3 h-3" />}
              {allFlasksActive
                ? uiText(locale, '全部关闭', 'Disable All')
                : uiText(locale, '全部开启', 'Enable All')}
            </button>
          </div>
        )}
        <div className="flex min-w-0 gap-1" aria-label={uiText(locale, '装备视图', 'Equipment view', '裝備檢視')}>
          {(['visual', 'list'] as const).map(view => <button key={view} type="button" data-testid={`items-view-${view}`} aria-pressed={equipmentView === view}
            onClick={() => setEquipmentView(view)} className={`min-w-0 flex-1 rounded border px-2 py-1 text-xs ${equipmentView === view ? 'border-amber-500/50 text-amber-200' : 'border-[#2a3147] text-zinc-400'}`}>
            {view === 'visual' ? uiText(locale, '图示', 'Visual', '圖示') : uiText(locale, '列表', 'List', '列表')}
          </button>)}
        </div>
        {equipmentView === 'visual' && <EquipmentPaperdoll
          build={build}
          locale={locale}
          tree={tree}
          equipmentSlots={equipmentSlots}
          selectedSlot={selectedSlot}
          selectedJewelSocketId={selectedJewelSocketId}
          selectedSubSocketKey={selectedSubSocketKey}
          disabledSlots={disabledSlots}
          jewelEntries={jewelSocketEntries.map((entry) => ({
            nodeId: entry.nodeId,
            label: entry.label,
            allocated: entry.allocated,
            depth: entry.depth,
            item: entry.item,
          }))}
          onSelectSlot={(slot) => {
            setSelectedSlot(slot);
            setSelectedSubSocketKey(null);
            setSelectedJewelSocketId(null);
          }}
          onSelectJewelSocket={selectJewelSocket}
          onOpenJewelSection={openJewelSection}
          onToggleFlaskActive={toggleFlaskActive}
          onSwitchWeaponSet={(activeWeaponSet) => setBuildMeta({ activeWeaponSet })}
        />}
        {slotGroups.map((group) => {
          const GroupIcon = group.id === 'wickerman' ? Sprout : SLOT_GROUP_ICONS[group.id];
          const collapsed = Boolean(collapsedGroups[group.id]);
          const occupiedCount = group.slots.filter((slot) => Boolean(build.equipped[slot])).length;
          return (
            <section
              key={group.id}
              data-testid={group.id === 'wickerman' ? 'items-list-wickerman-group' : `slot-group-${group.id}`}
              className="rounded-lg border border-[#2a3147] bg-[#101521] p-2 space-y-1.5 min-w-0"
            >
              <button
                type="button"
                data-testid={`slot-group-toggle-${group.id}`}
                aria-expanded={!collapsed}
                onClick={() => setCollapsedGroups((current) => ({ ...current, [group.id]: !current[group.id] }))}
                className="flex w-full items-center gap-1.5 rounded px-1 py-1 text-xs font-bold text-amber-200 hover:bg-[#1a2030] cursor-pointer"
              >
                <GroupIcon className="w-3.5 h-3.5 shrink-0" />
                <span className="min-w-0 flex-1 text-left">{group.id === 'wickerman' ? uiText(locale, '柳条人', 'Wickerman', '柳條人') : getEquipmentSlotGroupLabel(group.id, locale)}</span>
                <span className="font-mono text-[10px] font-normal px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/25 text-amber-200">
                  {occupiedCount}/{group.slots.length}
                </span>
                {collapsed ? <ChevronRight className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
              </button>
              {!collapsed && (
                <div className="space-y-1.5 min-w-0">
          {group.slots.map((slot) => {
            const itemId = build.equipped[slot];
            const item = itemId ? build.items[itemId] : undefined;
            const isSelected = selectedSlot === slot && !selectedSubSocketKey && selectedJewelSocketId === null;
            const subSockets = subSocketsByParent.get(slot) ?? [];
            const disabledReason = disabledSlots[slot];
            return (
              <div key={slot} className="space-y-1">
                <div
                  data-testid={`equipment-slot-${slot}`}
                  aria-disabled={slot === 'Squire Weapon 2' && blockedOffhand && !item}
                  onClick={() => {
                    if (slot === 'Squire Weapon 2' && blockedOffhand && !item) return;
                    setSelectedSlot(slot);
                    setSelectedSubSocketKey(null);
                    setSelectedJewelSocketId(null);
                  }}
                  className={`pob-panel rounded-md px-2 py-2 flex flex-wrap items-center justify-between gap-1.5 min-w-0 cursor-pointer transition ${
                    isSelected ? 'ring-1 ring-amber-500/70 bg-[#191e2c]' : 'hover:bg-[#171b27]'
                  }`}
                >
                  <ItemIcon game={build.game} item={item} slotHint={getPoe2SquireBaseSlot(slot) ?? slot} size="sm" decorative />
                  <div className="min-w-0 flex-1 basis-28">
                    <div className="text-[11px] text-zinc-400 flex items-center gap-1.5 flex-wrap">
                      <span>{getSlotLabel(locale, slot)}</span>
                      {isItemAnointable(item, slot, build.game) && (
                        <button
                          type="button"
                          data-testid={slot === 'Amulet' ? 'open-anoint-modal-btn' : `open-anoint-modal-btn-${slot}`}
                          disabled={item?.sanctified}
                          title={item?.sanctified ? t(locale, 'bench.locked') : undefined}
                          onClick={event => { event.stopPropagation(); openAnoint(slot); }}
                          className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-xs text-amber-200 cursor-pointer"
                        >
                          {plannerText(locale, 'Anoint', '涂油选择', '塗油選擇')}
                        </button>
                      )}
                      {canWield2HIn1H && (isOffHandWeaponSlot(slot)) && (
                        <span className="px-1.5 py-0.2 rounded text-[10px] bg-amber-500/15 border border-amber-500/40 text-amber-200">
                          {uiText(locale, '支持双持双手锤/斧/剑', '2H Martial OK')}
                        </span>
                      )}
                      {disabledReason && (
                        <span
                          data-testid={`equipment-slot-disabled-${slot}`}
                          className="min-w-0 max-w-full [overflow-wrap:anywhere] px-1.5 py-0.2 rounded text-[10px] bg-rose-500/15 border border-rose-500/40 text-rose-300"
                        >
                          {disabledReason}
                        </span>
                      )}
                      {build.game === 'poe2' && item?.runes && item.runes.length > 0 && (
                        <span className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-cyan-500/15 border border-cyan-500/40 text-cyan-200">
                          {uiText(locale, `符文×${item.runes.length}`, `Runes×${item.runes.length}`)}
                        </span>
                      )}
                    </div>
                    {item ? (() => {
                      const info = displayInfo(item);
                      return (
                        <div
                          className={`text-xs font-semibold truncate ${RARITY_COLOR[item.rarity].split(' ')[0]} ${
                            disabledReason ? 'opacity-50 line-through' : ''
                          }`}
                        >
                          {info.listTitle}
                          {info.listSecondary && (
                            <span className="text-zinc-400 font-normal">
                              {item.rarity === 'RARE' && locale !== 'en'
                                ? ` · ${info.listSecondary}`
                                : ` (${info.listSecondary})`}
                            </span>
                          )}
                        </div>
                      );
                    })() : (
                      <div className="text-xs text-zinc-500 italic">{t(locale, 'items.empty')}</div>
                    )}
                  </div>
                  {item && (
                    <div className="flex flex-wrap items-center gap-1 shrink-0 max-w-full">
                      {!isPoe2SquireSlot(slot) && <button
                        type="button"
                        data-testid={`equipment-compare-${slot}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedSlot(slot);
                          setSelectedSubSocketKey(null);
                          setSelectedJewelSocketId(null);
                          setCompareSlot(slot);
                        }}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-500/40 cursor-pointer"
                        title={uiText(locale, '对比 / 编辑该装备', 'Compare / Edit this item')}
                      >
                        <GitCompareArrows className="w-3 h-3" />
                        {uiText(locale, '对比 / 编辑', 'Compare / Edit')}
                      </button>}
                      {slot.startsWith('Flask ') && !disabledReason && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFlaskActive(slot);
                          }}
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer transition ${
                            build.activeFlaskSlots?.[slot]
                              ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300'
                              : 'bg-zinc-900/60 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {build.activeFlaskSlots?.[slot]
                            ? uiText(locale, '已启用', 'Active')
                            : uiText(locale, '未启用', 'Off')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          unequipSlot(slot);
                        }}
                        className="p-1 text-zinc-500 hover:text-rose-400 cursor-pointer"
                        title={t(locale, 'items.unequip')}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Inline Sub-Sockets (Abyssal Sockets / Equipment Jewel Sockets) */}
                {subSockets.length > 0 && (
                  <div
                    data-testid="item-sub-sockets"
                    className="ml-3 pl-2.5 border-l-2 border-emerald-500/35 space-y-1"
                  >
                    {subSockets.map((ss) => {
                      const isSubSelected = selectedSubSocketKey === ss.slotKey;
                      return (
                        <div
                          key={ss.slotKey}
                          data-testid={`sub-socket-row-${ss.slotKey}`}
                          onClick={() => {
                            setSelectedSlot(slot);
                            setSelectedSubSocketKey(ss.slotKey);
                            setSelectedJewelSocketId(null);
                          }}
                          className={`rounded px-2.5 py-1.5 flex items-center justify-between gap-2 cursor-pointer border transition ${
                            isSubSelected
                              ? 'bg-emerald-500/15 border-emerald-400/60 ring-1 ring-emerald-400/40'
                              : 'bg-[#0e131e] border-[#222b3e] hover:border-emerald-500/40'
                          }`}
                        >
                          <ItemIcon game={build.game} item={ss.equippedItem} slotHint="Jewel" size="xs" decorative />
                          <div className="min-w-0 flex-1">
                            <div className="text-[10px] text-emerald-300/90 flex items-center gap-1 flex-wrap">
                              <Diamond className="w-2.5 h-2.5 shrink-0" />
                              <span className="truncate">{getSlotLabel(locale, ss.slotKey)}</span>
                              {ss.effectPct > 0 && (
                                <span className="font-mono text-[9px] px-1 rounded bg-emerald-500/20 text-emerald-200">
                                  +{ss.effectPct}%
                                </span>
                              )}
                            </div>
                            {ss.equippedItem ? (() => {
                              const ssInfo = displayInfo(ss.equippedItem);
                              return (
                                <div className="text-[11px] font-semibold text-yellow-200 truncate">
                                  {ssInfo.listTitle}
                                  {ssInfo.listSecondary && (
                                    <span className="text-zinc-400 font-normal">
                                      {ss.equippedItem.rarity === 'RARE' && locale !== 'en'
                                        ? ` · ${ssInfo.listSecondary}`
                                        : ` (${ssInfo.listSecondary})`}
                                    </span>
                                  )}
                                </div>
                              );
                            })() : (
                              <div className="text-[11px] text-zinc-500 italic">
                                {uiText(locale, '空插槽（点击镶嵌）', 'Empty socket (click to equip)')}
                              </div>
                            )}
                          </div>
                          {ss.equippedItem && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                unequipSlot(ss.slotKey);
                              }}
                              className="p-0.5 text-zinc-500 hover:text-rose-400 cursor-pointer shrink-0"
                              title={t(locale, 'items.unequip')}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
                </div>
              )}
            </section>
          );
        })}

        {/* Passive Tree & Nested Cluster Jewels Section */}
        <div
          ref={jewelSectionRef}
          data-testid="items-jewel-sockets-section"
          className="rounded-lg border border-[#2a3147] bg-[#101521] p-2 space-y-1.5 min-w-0"
        >
          <div className="flex items-center justify-between gap-2 px-1 py-1">
            <h3 className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
              <Diamond className="w-3.5 h-3.5 shrink-0" />
              {uiText(
                locale,
                build.game === 'poe1' ? '天赋与星团珠宝' : '天赋盘珠宝',
                build.game === 'poe1' ? 'Passive & Cluster Jewels' : 'Passive Tree Jewels',
                build.game === 'poe1' ? '天賦與星團珠寶' : '天賦盤珠寶',
              )}
            </h3>
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-200">
              {occupiedJewelCount}/{jewelSocketEntries.length}
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">{jewelTools()}</div>
          {jewelSocketEntries.length === 0 ? (
            <div data-testid="items-jewel-empty-onboarding" className="rounded-md border border-emerald-500/25 bg-[#0d111a] px-2 py-2 text-[11px]">
              <h4 className="font-semibold text-emerald-200">
                {uiText(locale, '选择附近的珠宝插槽', 'Choose a nearby jewel socket', '選擇附近的珠寶插槽')}
              </h4>
              {setupSockets.map(({ nodeId, label, pointsToAllocate, allocationPath }) => (
                <div key={nodeId} className="mt-2 space-y-1 border-t border-[#242c40] pt-1.5">
                  <div className="text-zinc-200 [overflow-wrap:anywhere]">{label}</div>
                  <div className="flex flex-wrap items-center gap-1">
                    <button type="button" data-testid={`items-allocate-jewel-socket-${nodeId}`}
                      onClick={() => allocateSocket(nodeId)}
                      className="rounded bg-emerald-500/15 px-2 py-1 text-emerald-200 hover:bg-emerald-500/25">
                      {uiText(locale, '点亮此插槽', 'Allocate socket', '點亮此插槽')} ({pointCost(pointsToAllocate ?? allocationPath.length, locale)})
                    </button>
                    <button type="button" data-testid={`items-focus-jewel-socket-${nodeId}`}
                      onClick={() => focusPassiveNode(nodeId)}
                      className="rounded px-2 py-1 text-sky-300 hover:bg-sky-500/15">
                      {uiText(locale, '前往天赋树查看', 'View on passive tree', '前往天賦樹查看')}
                    </button>
                  </div>
                </div>
              ))}
              {setupSockets.length === 0 && <p className="mt-1 text-zinc-400">
                {uiText(locale, '当前没有可到达的珠宝插槽。', 'No jewel sockets are reachable yet.', '目前沒有可到達的珠寶插槽。')}
              </p>}
              {build.game === 'poe2' && workshopSetupSocket && (
                <button type="button" data-testid="items-empty-open-poe2-workshop"
                  onClick={() => setJewelTool('workshop')}
                  className="mt-2 w-full rounded bg-purple-500/15 px-2 py-1.5 font-medium text-purple-200 hover:bg-purple-500/25">
                  {uiText(locale, '打开特殊珠宝工坊并点亮镶嵌', 'Open Jewel Workshop to allocate & socket', '開啟特殊珠寶工坊並點亮鑲嵌')}
                  {' '}#{workshopSetupSocket.nodeId}
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              {jewelSocketEntries.map((entry) => {
                const jItem = entry.item;
                const isJewelSelected = selectedJewelSocketId === entry.nodeId;
                const isCluster = isClusterJewelItem(jItem);
                const jewelHint = getJewelTransparencyHint(jItem, entry.nodeId, build, tree, locale);
                const indentClass =
                  entry.depth === 1
                    ? 'ml-3 pl-2.5 border-l-2 border-amber-500/40'
                    : entry.depth === 2
                      ? 'ml-6 pl-2.5 border-l-2 border-emerald-500/40'
                      : '';
                return (
                  <div key={entry.nodeId} className={indentClass}>
                    <div
                      data-testid={`jewel-socket-row-${entry.nodeId}`}
                      onClick={() => selectJewelSocket(entry.nodeId)}
                      className={`pob-panel rounded-md px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer transition ${
                        isJewelSelected
                          ? 'ring-1 ring-emerald-400/75 bg-[#152126]'
                          : 'hover:bg-[#161b27]'
                      }`}
                    >
                      <ItemIcon game={build.game} item={jItem} slotHint="Jewel" size="xs" decorative />
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] text-emerald-300/90 flex items-center gap-1 flex-wrap">
                          <Diamond
                            className={`w-2.5 h-2.5 shrink-0 ${
                              isCluster ? 'text-amber-300' : 'text-emerald-300'
                            }`}
                          />
                          <span className="[overflow-wrap:anywhere]">
                            {formatJewelSocketLandmarkLabel(entry.label, findJewelSocketNearestLandmark(tree, entry.nodeId, locale), locale)}
                          </span>
                          {!entry.allocated && (
                            <span className="px-1 rounded text-[9px] bg-amber-500/15 border border-amber-500/40 text-amber-200">
                              {uiText(locale, '未点亮', 'Unallocated', '未點亮')}
                            </span>
                          )}
                          {jewelHint && (
                            <span
                              className={`px-1 rounded text-[9px] border ${
                                jewelHint.tone === 'amber'
                                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                                  : 'bg-sky-500/15 border-sky-500/40 text-sky-200'
                              }`}
                            >
                              {jewelHint.shortBadge}
                            </span>
                          )}
                        </div>
                        {jItem ? (() => {
                          const jInfo = displayInfo(jItem);
                          return (
                            <div
                              className={`text-xs font-semibold truncate ${
                                RARITY_COLOR[jItem.rarity].split(' ')[0]
                              }`}
                            >
                              {jInfo.listTitle}
                              {jInfo.listSecondary && (
                                <span className="text-zinc-400 font-normal">
                                  {jItem.rarity === 'RARE' && locale !== 'en'
                                    ? ` · ${jInfo.listSecondary}`
                                    : ` (${jInfo.listSecondary})`}
                                </span>
                              )}
                            </div>
                          );
                        })() : (
                          <div className="text-[11px] text-zinc-500 italic truncate">
                            {uiText(
                              locale,
                              '空珠宝槽（点击编辑或粘贴镶嵌）',
                              'Empty socket (click to edit or paste jewel)',
                              '空珠寶槽（點擊編輯或貼上鑲嵌）',
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex w-full flex-wrap items-center justify-end gap-1">
                        {jewelTools(entry)}
                        <button
                          type="button"
                          data-testid={`jewel-socket-compare-btn-${entry.nodeId}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            selectJewelSocket(entry.nodeId);
                            setCompareJewelSocket({ nodeId: entry.nodeId, label: entry.label });
                          }}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-500/40 cursor-pointer"
                          title={uiText(locale, '对比 / 编辑该珠宝槽', 'Compare / Edit this jewel socket')}
                        >
                          <GitCompareArrows className="w-3 h-3" />
                          {uiText(locale, '对比 / 编辑', 'Compare / Edit')}
                        </button>
                        {jItem && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              socketJewel(entry.nodeId, null);
                            }}
                            className="p-0.5 text-zinc-500 hover:text-rose-400 cursor-pointer"
                            title={uiText(locale, '取下珠宝', 'Unsocket jewel', '取下珠寶')}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right: Sub-Socket Inspector + Selected Slot Inspector + Runes + Upgraded Workbench */}
      <div className="lg:col-span-8 xl:col-span-1 space-y-4 min-w-0">
        {activeSubSocket && (
          <ItemSubSocketInspector
            subSocket={activeSubSocket}
            tradeRealm={tradeRealm}
            onWeightedTrade={() => setTradeWeightedOpen(true)}
            onRareTrade={item => setRareTradeTarget({ item, slot: activeSubSocket.slotKey })}
            parentItem={
              build.equipped[activeSubSocket.parentSlot]
                ? build.items[build.equipped[activeSubSocket.parentSlot]!]
                : undefined
            }
            onClose={() => setSelectedSubSocketKey(null)}
            onStatus={setStatusMsg}
          />
        )}

        {stash.length > 0 && (
          <section data-testid="build-stash-items" className="pob-panel min-w-0 space-y-2 rounded-lg p-3">
            <h3 className="text-xs font-semibold text-amber-200">
              {uiText(locale, '构筑暂存箱（未装备物品）', 'Build Stash (Unequipped Items)', '流派暫存箱（未裝備物品）')} · {stash.length}
            </h3>
            <div className="max-h-64 space-y-2 overflow-y-auto">
              {stash.map(({ item, target, sockets }) => {
                const pair = selectedWeaponPair(build, selectedSlot);
                const preferredSlot = isPoe2SquireSlot(selectedSlot) ? pair.main : selectedSlot;
                const playerSlot = resolveTargetEquipSlot(item, preferredSlot);
                const removable = canRemoveItem(build, item.id);
                return <div key={item.id} className="flex min-w-0 flex-wrap items-center gap-2 rounded bg-[#101521] p-2 text-xs">
                  <ItemIcon game={build.game} item={item} size="sm" decorative />
                  <details className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">
                    <summary className="cursor-pointer text-zinc-200">{displayInfo(item).listTitle}
                      <span className="ml-2 text-sky-300">{uiText(locale, '查看', 'Inspect', '查看')}</span>
                    </summary>
                    <div className="mt-1 text-zinc-400">{displayBase(item)}</div>
                    {getDisplayItemModEntries([...item.implicits, ...item.explicits], item.variant ?? item.selectedVariant)
                      .map((entry, index) => <div className="text-blue-300" key={index}>{renderItemMod(entry.text)}</div>)}
                  </details>
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {target && <button type="button" data-testid={`stash-equip-squire-${item.id}`}
                      className="rounded border border-amber-500/50 bg-amber-500/20 px-2 py-1 text-amber-200"
                      title={getSlotLabel(locale, target)} onClick={() => equipFromStash(item, target)}>
                      {uiText(locale, '装备给侍从', 'Equip to Squire', '裝備給侍從')}
                    </button>}
                    {sockets ? <StashJewelPicker
                      key={`${buildSessionEpoch}:${selectedJewelSocketId}`}
                      build={build} tree={tree} locale={locale} item={item}
                      sockets={sockets} selectedNodeId={selectedJewelSocketId}
                      onSocket={nodeId => {
                        transformBuild(cur => allocateAndSocketJewelInBuild(cur, nodeId, item, tree));
                        selectJewelSocket(nodeId);
                      }}
                    />
                    : isPoe2Sceptre(build.game, item.baseName) ? (['main', 'off'] as const).map(hand => (
                      <button type="button" key={hand} className="rounded px-2 py-1 bg-amber-500/15 text-amber-200"
                        onClick={() => equipFromStash(item, pair[hand])}>
                        {hand === 'main' ? uiText(locale, '主手', 'Main', '主手') : uiText(locale, '副手', 'Off', '副手')}
                      </button>
                    )) : <button type="button" title={getSlotLabel(locale, playerSlot)} disabled={!!disabledSlots[playerSlot] && !playerSlot.startsWith('Flask ')}
                      className="rounded bg-sky-500/15 px-2 py-1 text-sky-200 disabled:opacity-40"
                      onClick={() => equipFromStash(item, playerSlot)}>
                      {uiText(locale, '装备给角色', 'Equip to Player', '裝備給角色')}
                    </button>}
                    <button type="button" disabled={!removable} className="rounded px-2 py-1 text-rose-300 disabled:opacity-40"
                      title={removable ? undefined : uiText(locale, '其他配装或天赋树正在使用', 'Used in another item set or tree', '其他配裝或天賦樹正在使用')}
                      onClick={() => transformBuild(cur => removeBuildItem(cur, item.id))}>
                      {uiText(locale, '移除', 'Remove', '移除')}
                    </button>
                  </div>
                </div>;
              })}
            </div>
          </section>
        )}

        {/* Selected Slot Item Tooltip Card */}
        <div
          data-testid="items-workspace-split"
          className={showBench
            ? 'grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start min-w-0'
            : 'min-w-0'}
        >
        <div className={showBench ? 'xl:col-span-5 min-w-0 space-y-3' : 'min-w-0'}>
        <div className="pob-panel rounded-lg p-3 min-w-0 break-words">
          {tradeWeightedOpen && (
            <Suspense fallback={null}>
              <TradeWeightedSumModal
                selectedSlot={activeSubSocket?.slotKey ?? getPoe2SquireBaseSlot(selectedSlot) ?? selectedSlot}
                onClose={closeTradeWeighted}
              />
            </Suspense>
          )}
          {rareTradeTarget && (
            <Suspense fallback={null}>
              <RareItemTradeModal
                item={rareTradeTarget.item}
                slotOverride={rareTradeTarget.slot}
                initialRealm={tradeRealm}
                onRealmChange={setTradeRealm}
                onClose={closeRareTrade}
              />
            </Suspense>
          )}
          {jewelTool && (
            <Suspense fallback={null}>
              {jewelTool === 'workshop' && build.game === 'poe2' &&
                <Poe2JewelWorkshopModal socketNodeId={toolSocketId} onClose={closeJewelTool}
                  hidden={Boolean(poe2FinderInit)}
                  onOpenTimelessFinder={opts => {
                    setPoe2FinderInit(opts);
                  }} />}
              {(jewelTool === 'timeless' || Boolean(poe2FinderInit)) && build.game === 'poe2' && (
                <Poe2TimelessJewelFinderModal
                  key={buildSessionEpoch}
                  socketNodeId={poe2FinderInit?.socketNodeId ?? toolSocketId}
                  initialJewelKey={poe2FinderInit?.jewelKey}
                  initialConqueror={poe2FinderInit?.conqueror}
                  initialExactSeed={poe2FinderInit?.seed}
                  initialDesecratedOverrides={poe2FinderInit?.desecratedOverrides}
                  initialDesecratedPassiveGrants={poe2FinderInit?.desecratedPassiveGrants}
                  onDockOnTree={handoff => {
                    setPoe2FinderInit(null);
                    setJewelTool(null);
                    useWebPobStore.getState().openPoe2TimelessFinderOnTree(handoff);
                  }}
                  onClose={() => {
                    if (jewelTool === 'workshop') setPoe2FinderInit(null);
                    else closeJewelTool();
                  }}
                />
              )}
              {jewelTool === 'timeless' && build.game === 'poe1' &&
                <TimelessJewelFinderModal socketNodeId={toolSocketId} onClose={closeJewelTool} />}
              {jewelTool === 'endgame' && build.game === 'poe1' &&
                <EndgameJewelBuilderModal socketNodeId={toolSocketId} onClose={closeJewelTool} />}
            </Suspense>
          )}
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="open-trade-weighted-btn"
              className="rounded border border-amber-500/50 px-3 py-2 text-xs text-amber-300 cursor-pointer"
              onClick={() => setTradeWeightedOpen(true)}
            >
              {locale === 'zh-TW' ? '智慧淘裝 (加權)' : uiText(locale, '智能淘装 (加权)', 'Trade (Weighted)')}
            </button>
            {build.game === 'poe2' && <button type="button" data-testid="open-poe2-jewel-workshop-btn" onClick={() => setJewelTool('workshop')} className="rounded border border-purple-500/50 px-3 py-2 text-xs text-purple-200">{uiText(locale, '特殊珠宝工坊', 'Jewel Workshop', '特殊珠寶工坊')}</button>}
            {build.game === 'poe2' && (
              <button type="button" data-testid="open-poe2-timeless-finder-btn"
                onClick={() => { setPoe2FinderInit(null); setJewelTool('timeless'); }}
                className="inline-flex items-center gap-1.5 rounded border border-[var(--hair)] bg-[var(--fade)] px-3 py-2 text-xs font-semibold text-[var(--lit)] hover:border-[var(--accent)] cursor-pointer transition">
                <Sparkles className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
                <span>{uiText(locale, '永恒珠宝种子查找', 'Timeless Jewel Finder', '永恆珠寶種子搜尋')}</span>
              </button>
            )}
            {build.game === 'poe2' && !squireSlot && (
              <button
                type="button"
                data-testid="send-to-crafting-bench-btn"
                className="inline-flex items-center gap-1.5 rounded border border-emerald-500/50 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-2 text-xs font-semibold text-emerald-200 cursor-pointer transition"
                onClick={() => openCraftingBench(selectedSlot, resolveCraftingItem(activeJewelEntry, equippedItem))}
              >
                <Hammer className="w-3.5 h-3.5 shrink-0" />
                <span>{uiText(locale, '送入模拟做装台', 'Craft in Simulator', '送入模擬做裝台')}</span>
              </button>
            )}
            {build.game === 'poe1' && (
              <button
                type="button"
                data-testid="open-endgame-jewel-builder-btn"
                className="inline-flex items-center gap-1.5 rounded border border-rose-500/50 bg-rose-500/10 hover:bg-rose-500/20 px-3 py-2 text-xs text-rose-200 cursor-pointer"
                onClick={() => setJewelTool('endgame')}
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                {uiText(
                  locale,
                  '守望之眼 / 禁断对珠工坊',
                  "Watcher's Eye & Forbidden",
                  '看守之眼 / 禁斷對珠工坊',
                )}
              </button>
            )}
          </div>
          {activeJewelEntry && 'basicJewelOnly' in activeJewelEntry && Boolean(activeJewelEntry.basicJewelOnly) ? (
            <p role="status" className="text-xs text-amber-200">{uiText(locale, '命匣插槽：仅限基础非传奇珠宝', 'Phylactery socket: basic non-Unique jewels only', '命匣插槽：僅限基礎非傳奇珠寶')}</p>
          ) : (
            activeJewelEntry && 'sinisterOnlyNonUnique' in activeJewelEntry && Boolean(activeJewelEntry.sinisterOnlyNonUnique) && <p role="status" className="text-xs text-amber-200">{uiText(locale, '恶劣插槽：仅限非传奇珠宝', 'Sinister socket: non-Unique jewels only', '惡劣插槽：僅限非傳奇珠寶')}</p>
          )}
          {activeJewelEntry ? (
            <>
              <div className="flex flex-wrap items-center justify-between border-b border-[#252b3d] pb-2 mb-3 gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                    <Diamond className="w-4 h-4 shrink-0" />
                    {activeJewelEntry.label}
                  </span>
                  <button
                    type="button"
                    data-testid="active-jewel-compare-btn"
                    onClick={() =>
                      setCompareJewelSocket({
                        nodeId: activeJewelEntry.nodeId,
                        label: activeJewelEntry.label,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-500/40 cursor-pointer"
                  >
                    <GitCompareArrows className="w-3 h-3" />
                    {uiText(locale, '对比 / 编辑', 'Compare / Edit')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedJewelSocketId(null)}
                    className="px-2 py-0.5 rounded text-[11px] bg-[#161c2b] hover:bg-[#1e263a] text-zinc-300 border border-[#2a3147] cursor-pointer"
                  >
                    {uiText(locale, '返回装备槽', 'Back to Gear', '返回裝備槽')}
                  </button>
                </div>
                {activeJewelEntry.item && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="inline-flex items-center rounded border border-[#2a3147] bg-[#0e121d] p-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setTradeRealm('tencent')}
                        className={`px-1.5 py-0.5 rounded cursor-pointer transition ${
                          tradeRealm === 'tencent'
                            ? 'bg-sky-500/25 text-sky-200 font-semibold'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {uiText(locale, '国服', 'CN', '國服')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTradeRealm('intl')}
                        className={`px-1.5 py-0.5 rounded cursor-pointer transition ${
                          tradeRealm === 'intl'
                            ? 'bg-sky-500/25 text-sky-200 font-semibold'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {uiText(locale, '国际服', 'Intl', '國際服')}
                      </button>
                    </div>
                    <a
                      data-testid="jewel-trade-search-link"
                      href={
                        activeJewelEntry.item.rarity === 'RARE' || activeJewelEntry.item.rarity === 'MAGIC'
                          ? buildRareItemTradeQuery({
                              item: activeJewelEntry.item,
                              game: build.game,
                              realm: tradeRealm,
                              affixes: extractItemTradeAffixes(activeJewelEntry.item, build.game, '80', 'Jewel'),
                              restrictBaseType: true,
                              slotOverride: 'Jewel',
                            }).tradeUrl
                          : buildItemTradeSearchUrl(activeJewelEntry.item, build.game, {
                              realm: tradeRealm,
                            })
                      }
                      onClick={(e) => {
                        if (
                          activeJewelEntry.item &&
                          (activeJewelEntry.item.rarity === 'RARE' || activeJewelEntry.item.rarity === 'MAGIC')
                        ) {
                          e.preventDefault();
                          setRareTradeTarget({ item: activeJewelEntry.item, slot: 'Jewel' });
                        }
                      }}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/35"
                    >
                      <ExternalLink className="w-3 h-3" />
                      {activeJewelEntry.item.rarity === 'RARE' || activeJewelEntry.item.rarity === 'MAGIC'
                        ? uiText(locale, '带词缀查市集', 'Trade w/ Affixes', '帶詞綴查市集')
                        : uiText(locale, '市集搜索', 'Trade')}
                    </a>
                    <button
                      type="button"
                      onClick={() => socketJewel(activeJewelEntry.nodeId, null)}
                      className="px-2 py-0.5 rounded text-[11px] bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/40 cursor-pointer"
                    >
                      {uiText(locale, '取下珠宝', 'Unsocket', '取下珠寶')}
                    </button>
                  </div>
                )}
              </div>

              {activeJewelEntry.item ? (
                <div
                  className={`rounded border p-3 bg-[#0b0d14] space-y-2 ${RARITY_COLOR[activeJewelEntry.item.rarity]}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <ItemIcon game={build.game} item={activeJewelEntry.item} slotHint="Jewel" variant="slot" width={44} height={44} decorative />
                    {(() => {
                      const jInfo = displayInfo(activeJewelEntry.item);
                      const detailSub =
                        activeJewelEntry.item.rarity === 'RARE' &&
                        locale !== 'en' &&
                        jInfo.listTitle === jInfo.displayBase &&
                        jInfo.listSecondary
                          ? jInfo.listSecondary
                          : jInfo.subtitle;
                      return (
                        <div className="min-w-0 break-words">
                          <div className="text-sm font-bold">{jInfo.listTitle}</div>
                          <div className="text-xs text-zinc-400">{detailSub}</div>
                        </div>
                      );
                    })()}
                  </div>
                  <ItemStatusBadges item={activeJewelEntry.item} locale={locale} />
                  {isPoe2SplitPersonalityJewel(activeJewelEntry.item, build.game) && <div className="flex flex-wrap gap-1">
                    {POE2_SPLIT_PERSONALITY_VARIANTS.map(v => <button key={v.id} type="button"
                      data-testid={`items-jewel-split-variant-${v.id.toLowerCase()}`}
                      className="rounded border border-amber-500/40 px-2 py-1 text-xs text-amber-200"
                      onClick={() => socketJewel(activeJewelEntry.nodeId, createPoe2SplitPersonalityItem(v.id))}>
                      {uiText(locale, v.zh, v.en, v.zhTw)}
                    </button>)}
                  </div>}
                  {activeJewelEntry.item.implicits.length > 0 && (
                    <div className="border-t border-[#232838] pt-2 space-y-0.5 text-xs text-sky-300">
                      {itemDisplayRows(activeJewelEntry.item, true).map(
                        (entry, i) => (
                          <div key={i}><ModBadges entry={entry} locale={locale} />{renderItemMod(entry.text)}</div>
                        ),
                      )}
                    </div>
                  )}
                  {activeJewelEntry.item.explicits.length > 0 && (
                    <div className="border-t border-[#232838] pt-2 space-y-0.5 text-xs text-indigo-200">
                      {itemDisplayRows(activeJewelEntry.item, false).map(
                        (entry, i) => (
                          <div
                            key={i}
                            className={`flex items-center gap-1.5 flex-wrap ${
                              entry.isCrafted
                                ? 'text-cyan-300'
                                : entry.isFractured
                                  ? 'text-amber-300'
                                  : entry.isDesecrated
                                    ? 'text-emerald-300'
                                    : ''
                            }`}
                          >
                            {entry.isCrafted && (
                              <span className="px-1 py-0.2 rounded text-[9px] font-semibold bg-cyan-500/20 border border-cyan-400/50 text-cyan-200 shrink-0">
                                {uiText(locale, '工艺', 'Crafted', '工藝')}
                              </span>
                            )}
                            {entry.isDesecrated && (
                              <span className="px-1 py-0.2 rounded text-[9px] font-semibold bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 shrink-0">
                                {uiText(locale, '渎灵', 'Desecrated', '褻瀆')}
                              </span>
                            )}
                            <div className="min-w-0 [overflow-wrap:anywhere]"><ModBadges entry={entry} locale={locale} />{renderItemMod(entry.text)}</div>
                          </div>
                        ),
                      )}
                    </div>
                  )}
                  {(() => {
                    const hint = getJewelTransparencyHint(
                      activeJewelEntry.item,
                      activeJewelEntry.nodeId,
                      build,
                      tree,
                      locale,
                    );
                    if (!hint) return null;
                    return (
                      <div
                        data-testid="active-jewel-transparency-hint"
                        className={`rounded border px-2.5 py-2 text-[11px] leading-relaxed ${
                          hint.tone === 'amber'
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                            : 'border-sky-500/40 bg-sky-500/10 text-sky-200'
                        }`}
                      >
                        {hint.detailText}
                      </div>
                    );
                  })()}
                </div>
              ) : (
                <div className="text-xs text-zinc-400 py-4 text-center space-y-2">
                  <div>
                    {uiText(
                      locale,
                      '该珠宝插槽当前为空，可直接粘贴珠宝文本并点击「解析并穿戴」，或打开编辑器定制。',
                      'This jewel socket is empty. Paste jewel text below and click Parse & Equip, or open Compare / Edit.',
                      '該珠寶插槽目前為空，可直接貼上珠寶文本並點擊「解析並穿戴」，或打開編輯器定製。',
                    )}
                  </div>
                  <button
                    type="button"
                    data-testid="active-jewel-compare-btn"
                    onClick={() =>
                      setCompareJewelSocket({
                        nodeId: activeJewelEntry.nodeId,
                        label: activeJewelEntry.label,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/45 cursor-pointer"
                  >
                    <GitCompareArrows className="w-3.5 h-3.5" />
                    {uiText(locale, '编辑 / 镶嵌珠宝', 'Edit / Socket Jewel', '編輯 / 鑲嵌珠寶')}
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
          <div className="flex flex-wrap items-center justify-between border-b border-[#252b3d] pb-2 mb-3 gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                <Shield className="w-4 h-4 shrink-0" />
                {getSlotLabel(locale, selectedSlot)}
              </span>
              {disabledSlots[selectedSlot] && (
                <span
                  data-testid="selected-slot-disabled-badge"
                  className="px-1.5 py-0.5 rounded text-[10px] bg-rose-500/15 border border-rose-500/40 text-rose-300"
                >
                  {disabledSlots[selectedSlot]}
                </span>
              )}
              {squireSlot ? equippedItem && <>
                <button type="button" className="rounded bg-zinc-800 px-2 py-1 text-xs" onClick={() => unequipSlot(squireSlot)}>
                  {uiText(locale, '卸下', 'Unequip', '卸下')}
                </button>
                {canRemoveItem(build, equippedItem.id, squireSlot) && <button type="button" className="rounded bg-rose-950 px-2 py-1 text-xs text-rose-200"
                  onClick={() => transformBuild(cur => removeBuildItem(cur, equippedItem.id, squireSlot))}>
                  {uiText(locale, '删除', 'Delete', '刪除')}
                </button>}
              </> : <button
                type="button"
                data-testid="equipment-compare-active"
                onClick={() => setCompareSlot(selectedSlot)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-500/40 cursor-pointer"
                title={uiText(locale, '对比 / 编辑该槽位装备', 'Compare / Edit this slot')}
              >
                <GitCompareArrows className="w-3 h-3" />
                {uiText(locale, '对比 / 编辑', 'Compare / Edit')}
              </button>}
              {equippedItem && (unique || (!squireSlot && isCraftableEquipmentSlot(selectedSlot))) && (
                <button
                  type="button"
                  data-testid="load-equipped-to-workbench-btn"
                  onClick={unique ? openUnique : () => setLoadWorkbenchRequest({
                    id: ++loadWorkbenchRequestId.current,
                    slot: selectedSlot,
                    itemId: equippedItem.id,
                  })}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/40 cursor-pointer"
                >
                  {uiText(locale, '载入制作台', 'Edit in Bench', '載入製作台')}
                </button>
              )}
            </div>
            {equippedItem && (
              <div className="flex flex-wrap items-center gap-2">
                {equippedItem.catalyst && equippedItem.catalystQuality ? (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-fuchsia-500/15 border border-fuchsia-400/40 text-fuchsia-200">
                    {formatCatalystBadgeText(equippedItem.catalyst, equippedItem.catalystQuality, locale)}
                  </span>
                ) : null}
                <div className="inline-flex items-center rounded border border-[#2a3147] bg-[#0e121d] p-0.5 text-[10px]">
                  <button
                    type="button"
                    data-testid="item-trade-realm-cn"
                    onClick={() => setTradeRealm('tencent')}
                    className={`px-1.5 py-0.5 rounded cursor-pointer transition ${
                      tradeRealm === 'tencent'
                        ? 'bg-sky-500/25 text-sky-200 font-semibold'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {uiText(locale, '国服', 'CN', '國服')}
                  </button>
                  <button
                    type="button"
                    data-testid="item-trade-realm-intl"
                    onClick={() => setTradeRealm('intl')}
                    className={`px-1.5 py-0.5 rounded cursor-pointer transition ${
                      tradeRealm === 'intl'
                        ? 'bg-sky-500/25 text-sky-200 font-semibold'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {uiText(locale, '国际服', 'Intl', '國際服')}
                  </button>
                </div>
                <a
                  data-testid="item-trade-search-link"
                  href={
                    equippedItem.rarity === 'RARE' || equippedItem.rarity === 'MAGIC'
                      ? buildRareItemTradeQuery({
                          item: equippedItem,
                          game: build.game,
                          realm: tradeRealm,
                          affixes: extractItemTradeAffixes(equippedItem, build.game, '80', getPoe2SquireBaseSlot(selectedSlot) ?? selectedSlot),
                          restrictBaseType: true,
                          slotOverride: getPoe2SquireBaseSlot(selectedSlot) ?? selectedSlot,
                        }).tradeUrl
                      : buildItemTradeSearchUrl(equippedItem, build.game, {
                          realm: tradeRealm,
                        })
                  }
                  onClick={(e) => {
                    if (equippedItem.rarity === 'RARE' || equippedItem.rarity === 'MAGIC') {
                      e.preventDefault();
                      setRareTradeTarget({ item: equippedItem, slot: getPoe2SquireBaseSlot(selectedSlot) ?? selectedSlot });
                    }
                  }}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/35"
                >
                  <ExternalLink className="w-3 h-3" />
                  {equippedItem.rarity === 'RARE' || equippedItem.rarity === 'MAGIC'
                    ? uiText(locale, '带词缀查市集', 'Trade w/ Affixes', '帶詞綴查市集')
                    : uiText(locale, '市集搜索', 'Trade')}
                </a>
                {equippedItem.quality > 0 && (
                  <span data-testid="equipped-item-quality-badge" className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-sky-500/15 border border-sky-400/35 text-sky-200">
                    {uiText(locale, '品质', 'Quality', '品質')} +{equippedItem.quality}%
                  </span>
                )}
              </div>
            )}
          </div>

          {equippedItem ? (
            <div className={`rounded border p-3 bg-[#0b0d14] space-y-2 ${RARITY_COLOR[equippedItem.rarity]}`}>
              <div className="flex items-center gap-3 min-w-0">
                <ItemIcon game={build.game} item={equippedItem} slotHint={selectedSlot} variant="slot" width={48} height={64} decorative />
                {(() => {
                  const eqInfo = displayInfo(equippedItem);
                  const detailSub =
                    equippedItem.rarity === 'RARE' &&
                    locale !== 'en' &&
                    eqInfo.listTitle === eqInfo.displayBase &&
                    eqInfo.listSecondary
                      ? eqInfo.listSecondary
                      : eqInfo.subtitle;
                  return (
                    <div className="min-w-0 break-words">
                      <div className="text-sm font-bold">{eqInfo.listTitle}</div>
                      <div className="text-xs text-zinc-400">{detailSub}</div>
                    </div>
                  );
                })()}
              </div>
              <ItemStatusBadges item={equippedItem} locale={locale} />
              {isItemAnointable(equippedItem, selectedSlot, build.game) && (
                <AnointButton item={equippedItem} locale={locale} onClick={() => openAnoint(selectedSlot)} />
              )}
              {(equippedItem.quality > 0 || Boolean(equippedItem.catalyst && equippedItem.catalystQuality && equippedItem.catalystQuality > 0) || Boolean(resolvedEquipped?.armourStats && Object.values(resolvedEquipped.armourStats).some(Boolean)) || Boolean(resolvedEquipped?.weaponStats)) && (
                <div data-testid="equipped-item-stats-strip" className="text-xs text-zinc-300 border-t border-[#232838] pt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono">
                  {equippedItem.quality > 0 && <span className="text-sky-300">{uiText(locale, '品质', 'Quality', '品質')}: +{equippedItem.quality}%</span>}
                  {equippedItem.catalyst && equippedItem.catalystQuality && equippedItem.catalystQuality > 0 ? <span className="text-sky-300">{formatItemCatalystQualityLine(equippedItem.catalyst, equippedItem.catalystQuality, locale)}</span> : null}
                  {Boolean(resolvedEquipped?.armourStats?.armour) && <span>{uiText(locale, '护甲', 'Armour', '護甲')}: {resolvedEquipped!.armourStats!.armour}</span>}
                  {Boolean(resolvedEquipped?.armourStats?.evasion) && <span>{uiText(locale, '闪避', 'Evasion', '閃避值')}: {resolvedEquipped!.armourStats!.evasion}</span>}
                  {Boolean(resolvedEquipped?.armourStats?.energyShield) && <span className="text-sky-300">{uiText(locale, '能量护盾', 'Energy Shield', '能量護盾')}: {resolvedEquipped!.armourStats!.energyShield}</span>}
                  {Boolean(resolvedEquipped?.armourStats?.ward) && <span className="text-indigo-300">{uiText(locale, '结界', 'Ward', '結界')}: {resolvedEquipped!.armourStats!.ward}</span>}
                  {Boolean(resolvedEquipped?.armourStats?.blockChance) && <span>{uiText(locale, '格挡', 'Block', '格擋')}: {resolvedEquipped!.armourStats!.blockChance}%</span>}
                  {resolvedEquipped?.weaponStats && (() => {
                    const weapon = resolvedEquipped.weaponStats;
                    const eleRanges = (['Fire', 'Cold', 'Lightning'] as const)
                      .map((type) => weapon.elementalDamage?.[type])
                      .filter((range): range is [number, number] => Boolean(range && (range[0] > 0 || range[1] > 0)))
                      .map(([min, max]) => `${min}–${max}`);
                    const chaos = weapon.elementalDamage?.Chaos;
                    const hasChaos = Boolean(chaos && (chaos[0] > 0 || chaos[1] > 0));
                    return <>
                      {(weapon.physicalMax > 0 || (eleRanges.length === 0 && !hasChaos)) && <span>{uiText(locale, '物理伤害', 'Physical Damage', '物理傷害')}: {weapon.physicalMin}–{weapon.physicalMax}</span>}
                      {eleRanges.length > 0 && <span className="text-amber-300">{uiText(locale, '元素伤害', 'Elemental Damage', '元素傷害')}: {eleRanges.join(', ')}</span>}
                      {hasChaos && chaos && <span className="text-fuchsia-300">{uiText(locale, '混沌伤害', 'Chaos Damage', '混沌傷害')}: {chaos[0]}–{chaos[1]}</span>}
                      <span>{uiText(locale, '暴击率', 'Critical Hit', '暴擊率')}: {weapon.critChance}%</span>
                      <span>{uiText(locale, '攻速', 'APS', '攻速')}: {weapon.attacksPerSecond}</span>
                    </>;
                  })()}
                </div>
              )}
              {equippedItem.implicits.length > 0 && (
                <div className="border-t border-[#232838] pt-2 space-y-0.5 text-xs text-sky-300">
                  {itemDisplayRows(equippedItem, true).map((entry, i) => (
                    <div key={i}><ModBadges entry={entry} locale={locale} />{renderItemMod(entry.text)}</div>
                  ))}
                </div>
              )}
              {equippedUniqueVariantState && (
                <div className="border-t border-[#232838] pt-2 flex flex-wrap items-center gap-2 min-w-0 max-w-full">
                  <label className="text-[11px] text-orange-200 shrink-0" htmlFor="equipped-unique-variant-select">
                    {uiText(locale, '传奇变体', 'Unique Variant', '傳奇變體')}
                  </label>
                  <select
                    id="equipped-unique-variant-select"
                    data-testid="equipped-unique-variant-select"
                    value={equippedUniqueVariantState.currentVariantId ?? equippedUniqueVariantState.variants[0]!.id}
                    className="pob-input rounded px-2 py-1 text-xs flex-1 min-w-0 max-w-full"
                    onChange={(event) =>
                      updateItem(
                        build.game === 'poe1'
                          ? applyPoe1UniqueVariant(equippedItem, event.target.value, selectedSlot)
                          : applyUniqueVariantToItem(build.game, equippedItem, event.target.value),
                      )
                    }
                  >
                    {equippedUniqueVariantState.variants.map((variant) => (
                      <option key={variant.id} value={variant.id}>
                        {localizedVariantCaption(variant, locale)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {equippedImplicitVariantState && (
                <div className="border-t border-[#232838] pt-2 flex flex-wrap items-center gap-2 min-w-0 max-w-full">
                  <label className="text-[11px] text-sky-200 shrink-0" htmlFor="equipped-implicit-variant-select">
                    {uiText(locale, '灵体技能', 'Spirit Skill', '靈體技能')}
                  </label>
                  <select
                    id="equipped-implicit-variant-select"
                    data-testid="equipped-implicit-variant-select"
                    value={equippedImplicitVariantState.currentVariantIndex}
                    className="pob-input rounded px-2 py-1 text-xs flex-1 min-w-0 max-w-full"
                    onChange={(event) => updateItem(applyBaseImplicitVariantToItem(build.game, equippedItem, Number(event.target.value), equippedImplicitVariantState.currentSkillLevel))}
                  >
                    {equippedImplicitVariantState.options.map((option) => (
                      <option key={option.variantIndex} value={option.variantIndex}>
                        {localizeSpiritSkill(option.skillName)}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1 text-[11px] text-zinc-400 shrink-0" htmlFor="equipped-implicit-skill-level">
                    {uiText(locale, '等级', 'Level', '等級')}
                    <input
                      id="equipped-implicit-skill-level"
                      data-testid="equipped-implicit-skill-level"
                      type="number"
                      min={1}
                      max={20}
                      value={equippedImplicitVariantState.currentSkillLevel}
                      className="pob-input rounded px-1 py-1 text-xs w-14 min-w-0"
                      onChange={(event) => updateItem(applyBaseImplicitVariantToItem(build.game, equippedItem, equippedImplicitVariantState.currentVariantIndex, Math.max(1, Math.min(20, Number(event.target.value) || 1))))}
                    />
                  </label>
                </div>
              )}
              <div className="border-t border-[#232838] pt-2 space-y-0.5 text-xs text-indigo-200">
                {itemDisplayRows(equippedItem, false).map((entry, i) => (
                  <div
                    key={i}
                    className={`flex items-center gap-1.5 flex-wrap ${
                      entry.isCrafted
                        ? 'text-cyan-300'
                        : entry.isFractured
                          ? 'text-amber-300'
                          : entry.isDesecrated
                            ? 'text-emerald-300'
                            : ''
                    }`}
                  >
                    {entry.isCrafted && (
                      <span className="px-1 py-0.2 rounded text-[9px] font-semibold bg-cyan-500/20 border border-cyan-400/50 text-cyan-200 shrink-0">
                        {uiText(locale, '工艺', 'Crafted', '工藝')}
                      </span>
                    )}
                    {entry.isDesecrated && (
                      <span className="px-1 py-0.2 rounded text-[9px] font-semibold bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 shrink-0">
                        {uiText(locale, '渎灵', 'Desecrated', '褻瀆')}
                      </span>
                    )}
                    <div className="min-w-0 [overflow-wrap:anywhere]"><ModBadges entry={entry} locale={locale} />{renderItemMod(entry.text)}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="text-xs text-zinc-500 py-4 text-center">{isPoe1WickermanActive(build) && POE1_WICKERMAN_SLOTS.includes(selectedSlot)
              ? uiText(locale, '打开「粘贴物品」即可导入游戏内 Ctrl+C 复制的柳条人脏器（头部 / 躯干 / 上肢 / 下肢）', 'Open Paste Item to import a Wickerman Viscera organ copied in-game with Ctrl+C (Head / Body / Arm / Leg).', '開啟「貼上物品」即可匯入遊戲內 Ctrl+C 複製的柳條人臟器（頭部 / 軀幹 / 上肢 / 下肢）')
              : t(locale, 'items.empty')}</div>
          )}

          {/* PoE 2 Runes & Soul Cores Socket Editor */}
          {build.game === 'poe2' && equippedItem && (
            <Poe2RuneEditorPanel
              slot={selectedSlot}
              item={equippedItem}
              onStatus={setStatusMsg}
            />
          )}

          {/* Quick-jump bar for sub-sockets on the currently selected slot */}
          {selectedSlotSubSockets.length > 0 && !activeSubSocket && (
            <div className="mt-3 pt-2.5 border-t border-[#232838] flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-emerald-300 flex items-center gap-1">
                <Diamond className="w-3 h-3" />
                {uiText(locale, '装备插槽 / 深渊插槽:', 'Item Sub-Sockets:')}
              </span>
              {selectedSlotSubSockets.map((ss) => (
                <button
                  key={ss.slotKey}
                  type="button"
                  onClick={() => setSelectedSubSocketKey(ss.slotKey)}
                  className="min-w-0 max-w-full [overflow-wrap:anywhere] px-2 py-0.5 rounded text-[11px] bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 cursor-pointer"
                >
                  {getSlotLabel(locale, ss.slotKey)}
                  {ss.equippedItem ? ` · ${displayName(ss.equippedItem)}` : ''}
                </button>
              ))}
            </div>
          )}
            </>
          )}
        </div>
        </div>

        {/* Upgraded Prefix / Suffix Rare Item Crafting Workbench */}
        {showBench && (
          <div className="xl:col-span-7 min-w-0 space-y-2" ref={benchRef} tabIndex={-1}>
            {unique && canCraftRare && <div className="flex flex-wrap gap-2 text-xs">
              <button type="button" className="rounded border border-orange-400/40 px-2 py-1.5 text-orange-200 aria-pressed:bg-orange-400/20"
                aria-pressed={!rareReplacement} onClick={openUnique}>{t(locale, 'bench.unique')}</button>
              <button type="button" className="rounded border border-yellow-400/40 px-2 py-1.5 text-yellow-200 aria-pressed:bg-yellow-400/20"
                aria-pressed={rareReplacement} onClick={() => setRareReplacement(true)}>{t(locale, 'bench.rare')}</button>
            </div>}
            {poe2Unique && (!canCraftRare || !rareReplacement) ?
              <UniqueWorkbenchPanel key={poe2Unique.id} item={poe2Unique} slot={activeJewelEntry ? 'Jewel' : selectedSlot}
                onAnoint={!activeJewelEntry && selectedSlot === 'Amulet' ? () => openAnoint('Amulet') : undefined} />
            : poe1Unique && (!canCraftRare || !rareReplacement) ?
              <Poe1UniqueWorkbenchPanel
                key={poe1Unique.id}
                item={poe1Unique}
                slot={activeJewelEntry ? 'Jewel' : selectedSlot}
                onAnoint={
                  !activeJewelEntry && isItemAnointable(poe1Unique, selectedSlot, 'poe1')
                    ? () => openAnoint(selectedSlot)
                    : undefined
                }
              />
            : squireSlot ? <SquireWorkbench key={squireSlot} slot={squireSlot} bases={allBases} locale={locale}
              item={equippedItem} disabled={!!disabledSlots[squireSlot]}
              onEquip={item => { if (!rejectInvalidOffHand(item, squireSlot)) addItem(item, squireSlot); }} />
            : <RareWorkbenchPanel
              onOpenUnique={openUnique}
              selectedSlot={selectedSlot}
              jewelSocketNodeId={activeJewelEntry?.nodeId}
              jewelSocketLabel={activeJewelEntry?.label}
              allBases={allBases}
              equippedItem={activeJewelEntry ? activeJewelEntry.item : equippedItem}
              defaultOpen={true}
              loadEquippedRequest={loadWorkbenchRequest}
              onLoadEquippedHandled={handleWorkbenchLoad}
              compact={true}
              onSocketJewel={(finalItem) => {
                setStatusMsg({
                  ok: true,
                  text: uiText(
                    locale,
                    `已制作并镶嵌 ${displayName(finalItem)} → ${activeJewelEntry?.label ?? '珠宝槽'}`,
                    `Crafted & socketed ${displayName(finalItem)} → ${activeJewelEntry?.label ?? 'Jewel Socket'}`,
                    `已製作並鑲嵌 ${displayName(finalItem)} → ${activeJewelEntry?.label ?? '珠寶槽'}`,
                  ),
                });
              }}
              onEquipped={(finalItem, slot) => {
                setSelectedSlot(slot);
                setStatusMsg({
                  ok: true,
                  text: uiText(
                    locale,
                    `已制作并装备 ${displayName(finalItem)} → ${getSlotLabel(locale, slot)}`,
                    `Crafted & equipped ${displayName(finalItem)} → ${getSlotLabel(locale, slot)}`,
                    `已製作並裝備 ${displayName(finalItem)} → ${getSlotLabel(locale, slot)}`,
                  ),
                });
              }}
            />}
          </div>
        )}
        </div>

        {/* Smart Unique Upgrade Advisor (live DPS/EHP ranking for selected slot) */}
        {!squireSlot && <div className="pob-panel rounded-lg p-4 space-y-3 border-emerald-500/30 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4" />
              {uiText(locale, `传奇升级推荐 — ${getSlotLabel(locale, selectedSlot)}`, `Unique Upgrade Advisor — ${getSlotLabel(locale, selectedSlot)}`)}
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              {advisorOpen && (
                <div className="flex items-center rounded bg-[#0c0f18] border border-[#252c40] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setAdvisorSort('dps')}
                    className={`px-2 py-0.5 rounded cursor-pointer ${
                      advisorSort === 'dps'
                        ? 'bg-orange-500/25 text-orange-200 font-semibold'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {uiText(locale, '按 DPS', 'By DPS')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdvisorSort('ehp')}
                    className={`px-2 py-0.5 rounded cursor-pointer ${
                      advisorSort === 'ehp'
                        ? 'bg-sky-500/25 text-sky-200 font-semibold'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {uiText(locale, '按 EHP', 'By EHP')}
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setAdvisorOpen((v) => !v)}
                className={`px-2.5 py-1 rounded text-xs font-semibold border cursor-pointer transition ${
                  advisorOpen
                    ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-200'
                    : 'bg-[#161c2b] hover:bg-[#1e263a] border-emerald-500/40 text-emerald-300'
                }`}
              >
                {advisorOpen
                  ? uiText(locale, '收起推荐', 'Hide Advisor')
                  : uiText(locale, '计算最优传奇', 'Rank Best Uniques')}
              </button>
            </div>
          </div>

          {advisorOpen && (
            rankedUniqueUpgrades.length === 0 ? (
              <div className="text-xs text-zinc-500 py-2">
                {uiText(locale, '当前部位暂未发现更高收益的官方传奇（或该部位当前已装备毕业装）。', 'No higher-value official Unique found for this slot.')}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {rankedUniqueUpgrades.map((rec) => (
                  <div
                    key={rec.unique.en}
                    className="rounded border border-emerald-500/30 bg-[#0c0e15] p-2.5 flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <ItemIcon game={build.game} item={{ name: rec.unique.en, baseName: rec.unique.b, rarity: 'UNIQUE' }} slotHint={selectedSlot} size="sm" decorative />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-orange-300 truncate">
                          {displayUniqueEntryName(rec.unique)}
                        </div>
                        <div className="text-[10px] text-zinc-400 truncate">
                          {locale === 'zh-TW'
                            ? isMeaningfulTraditionalName(rec.unique.bzTw, rec.unique.b) ? rec.unique.bzTw : (rec.unique.bz ? toTraditionalZh(rec.unique.bz) : rec.unique.b)
                            : locale === 'zh-CN' && rec.unique.bz
                              ? rec.unique.bz
                              : rec.unique.b}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const fresh = instantiateUniqueItem(build.game, rec.unique);
                          const target = selectedSlot.startsWith('Flask ') ? resolveTargetEquipSlot(fresh, selectedSlot) : selectedSlot;
                          if (rejectInvalidOffHand(fresh, target)) return;
                          addItem(fresh, target);
                          equipItem(target, fresh.id);
                          setSelectedSlot(target);
                          const freshName = resolveLocalizedItemDisplay(fresh, locale, build.game).displayName;
                          setStatusMsg({
                            ok: true,
                            text: uiText(
                              locale,
                              `已穿戴推荐传奇 ${freshName} → ${getSlotLabel(locale, target)}`,
                              `Equipped ${freshName} → ${getSlotLabel(locale, target)}`,
                            ),
                          });
                        }}
                        className="px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-400/50 shrink-0 cursor-pointer"
                      >
                        {uiText(locale, '立即穿戴', 'Equip')}
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                      <span className={rec.dpsDelta >= 0 ? 'text-orange-300 font-bold' : 'text-rose-400'}>
                        ΔDPS {rec.dpsDeltaPct >= 0 ? '+' : ''}{rec.dpsDeltaPct.toFixed(1)}%
                      </span>
                      <span className={rec.ehpDelta >= 0 ? 'text-sky-300 font-bold' : 'text-rose-400'}>
                        ΔEHP {rec.ehpDeltaPct >= 0 ? '+' : ''}{rec.ehpDeltaPct.toFixed(1)}%
                      </span>
                      {rec.lifeDelta !== 0 && (
                        <span className={rec.lifeDelta > 0 ? 'text-emerald-300' : 'text-rose-400'}>
                          {uiText(locale, '生命', 'Life', '生命')} {rec.lifeDelta > 0 ? '+' : ''}{rec.lifeDelta}
                        </span>
                      )}
                      {rec.esDelta !== 0 && (
                        <span className={rec.esDelta > 0 ? 'text-sky-300' : 'text-rose-400'}>
                          {uiText(locale, '护盾', 'ES', '護盾')} {rec.esDelta > 0 ? '+' : ''}{rec.esDelta}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )
          )}
        </div>}

        {/* Official Bilingual Unique Item Browser (1,304 PoE 1 / 427 PoE 2 Uniques) */}
        <div className="pob-panel rounded-lg p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-orange-300 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4" />
              {uiText(locale, `官方传奇库 (${officialUniques.length} 件)`, `Official Unique Database (${officialUniques.length} items)`)}
            </h3>
            <div className="flex items-center gap-1.5 flex-wrap">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  data-testid="items-unique-search"
                  value={uniqueSearch}
                  onChange={(e) => setUniqueSearch(e.target.value)}
                  placeholder={uiText(locale, '搜传奇名/词缀 (如 猎首 / 薛朗)...', 'Search unique or mod...')}
                  className="pob-input pl-7 pr-2.5 py-1.5 text-xs w-52 max-w-full"
                />
              </div>
              {squireSlot ? <span className="text-xs text-amber-200">{getSlotLabel(locale, squireSlot)}</span> : <select
                value={uniqueSlotFilter}
                onChange={(e) => setUniqueSlotFilter(e.target.value as (typeof UNIQUE_SLOT_FILTERS)[number])}
                className="pob-input rounded px-2 py-1 text-xs"
              >
                {UNIQUE_SLOT_FILTERS.filter((sf) => build.game === 'poe2' || sf !== 'Charm 1').map((sf) => (
                  <option key={sf} value={sf}>
                    {sf === 'ALL'
                      ? uiText(locale, '全部部位', 'All Slots')
                      : sf === 'Charm 1'
                        ? uiText(locale, '护符', 'Charm', '護符')
                        : sf === 'Jewel'
                          ? uiText(locale, '珠宝', 'Jewel')
                          : getSlotLabel(locale, sf)}
                  </option>
                ))}
              </select>}
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-2 pr-1">
            {filteredUniques.map((u) => (
              <div
                key={`${u.en}_${u.b}`}
                className="rounded bg-[#0c0e15] border border-orange-500/25 hover:border-orange-400/50 p-2.5 flex flex-col justify-between gap-1.5 text-xs transition"
              >
                <div className="flex items-start justify-between gap-2">
                  <ItemIcon game={build.game} item={{ name: u.en, baseName: u.b, rarity: 'UNIQUE' }} slotHint={u.s === 'Jewel' ? 'Jewel' : u.s as EquipmentSlotId} size="sm" decorative />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-orange-300 truncate">
                      {displayUniqueEntryName(u)}
                    </div>
                    <div className="text-[10px] text-zinc-400 truncate">
                      {locale === 'zh-TW' && (u.bzTw || u.bz)
                        ? isMeaningfulTraditionalName(u.bzTw, u.b)
                          ? u.bzTw
                          : u.bz
                            ? toTraditionalZh(u.bz)
                            : u.b
                        : locale === 'zh-CN' && u.bz
                          ? u.bz
                          : u.b}{' '}
                      ·{' '}
                      {u.s === 'Jewel'
                        ? uiText(locale, '珠宝', 'Jewel')
                        : isPoe2Sceptre(build.game, u.b)
                          ? uiText(locale, '主手或副手', 'Either hand', '主手或副手')
                          : getSlotLabel(locale, u.s as EquipmentSlotId)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={u.s === 'Jewel' && sinisterSelected}
                      title={u.s === 'Jewel' && sinisterSelected ? uiText(locale, '仅限非传奇珠宝', 'Non-Unique jewels only', '僅限非傳奇珠寶') : undefined}
                      onClick={() => handleEquipUnique(u)}
                      className="px-2 py-0.5 rounded text-[11px] bg-orange-500/20 hover:bg-orange-500/30 text-orange-200 border border-orange-500/40 shrink-0 cursor-pointer"
                    >
                      {u.s === 'Jewel'
                        ? uiText(locale, '添加', 'Add')
                        : t(locale, 'items.equip')}
                    </button>
                    {!squireSlot && u.s === 'Weapon 1' &&
                      canOfferUniqueOffHand(build.game, u.b, canWield2HIn1H) && (
                        <button
                          type="button"
                          onClick={() =>
                            handleEquipUnique(
                              u,
                              selectedWeaponPair(build, selectedSlot).off,
                            )
                          }
                          className="px-1.5 py-0.5 rounded text-[11px] bg-amber-500/15 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 shrink-0 cursor-pointer"
                          title={isPoe2Sceptre(build.game, u.b)
                            ? uiText(locale, '装备到副手', 'Equip to Offhand', '裝備到副手')
                            : uiText(locale, '装备到副手（支持双持）', 'Equip to Offhand (Dual Wield)')}
                        >
                          {uiText(locale, '副手', 'Off')}
                        </button>
                      )}
                  </div>
                </div>
                {((u.variants?.length ?? 0) > 1 || (build.game === 'poe2' && u.en === 'Split Personality')) && <div className="flex flex-wrap gap-1">
                  {(u.variants ?? POE2_SPLIT_PERSONALITY_VARIANTS.map(v => ({ ...v, e: [v.explicit] }))).map(v => <button key={v.id} type="button"
                    data-testid={`items-unique-variant-${v.id.toLowerCase()}`}
                    className="rounded border border-amber-500/40 px-2 py-1 text-xs text-amber-200"
                    disabled={u.s === 'Jewel' && sinisterSelected}
                    onClick={() => handleEquipUnique(u, undefined, v.id)}>
                    {localizedVariantCaption(v, locale)}
                  </button>)}
                </div>}
                {build.game === 'poe2' && u.e.some(isPoe2AffinityGrantLine) ? (
                  <div className="min-w-0 text-[11px] text-indigo-200/80 [overflow-wrap:anywhere]">
                    {u.e.map((line, index) => <div key={index}>{renderItemMod(line)}</div>)}
                  </div>
                ) : u.e.length > 0 && (
                  <div className="text-[10px] text-indigo-200/80 line-clamp-2 leading-tight">
                    {u.e.slice(0, 2).map((line) => formatItemMod(line)).join(' · ')}
                  </div>
                )}
              </div>
            ))}
            {filteredUniques.length === 0 && (
              <div className="col-span-full text-center text-xs text-zinc-500 py-4">
                {uiText(locale, '未找到匹配的传奇装备', 'No matching unique items found')}
              </div>
            )}
          </div>
        </div>

        {/* Bilingual Ctrl+C Item Text Parser */}
        <div className="pob-panel rounded-lg p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-amber-200 flex items-center gap-1.5">
              <ClipboardPaste className="w-4 h-4" />
              {t(locale, 'items.pasteTitle')}
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => { setPasteText(EXAMPLE_ZH_ITEM); setStatusMsg(null); }}
                className="px-2 py-1 rounded text-[11px] bg-[#1a1f2e] hover:bg-[#232a3e] text-amber-200 border border-[#2c3348] cursor-pointer"
              >
                {t(locale, 'items.loadExampleZh')}
              </button>
              <button
                type="button"
                onClick={() => { setPasteText(EXAMPLE_EN_ITEM); setStatusMsg(null); }}
                className="px-2 py-1 rounded text-[11px] bg-[#1a1f2e] hover:bg-[#232a3e] text-sky-200 border border-[#2c3348] cursor-pointer"
              >
                {t(locale, 'items.loadExampleEn')}
              </button>
            </div>
          </div>

          <textarea
            rows={5}
            value={pasteText}
            aria-invalid={statusMsg ? !statusMsg.ok : undefined}
            onChange={(e) => {
              setPasteText(e.target.value);
              if (statusMsg && !statusMsg.ok) setStatusMsg(null);
            }}
            placeholder={t(locale, 'items.pastePlaceholder')}
            className="pob-input w-full p-3 text-xs font-mono"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs min-w-0 break-words">
              {statusMsg && (
                <span role={statusMsg.ok ? 'status' : 'alert'} className={statusMsg.ok ? 'text-emerald-400' : 'text-[#ff8c91]'}>
                  {statusMsg.text}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleParse(false)}
                className="experience-button text-xs"
              >
                {t(locale, 'items.parseOnly')}
              </button>
              <button
                type="button"
                onClick={() => handleParse(true)}
                className="pob-primary px-3.5 py-1.5 text-xs cursor-pointer"
              >
                {t(locale, 'items.parseAndEquip')}
              </button>
            </div>
          </div>
        </div>

      </div>

      {compareSlot && (
        <ItemCompareModal
          open={compareSlot !== null}
          slot={weaponComparisonSlot(build, compareSlot)}
          onClose={() => setCompareSlot(null)}
        />
      )}

      {compareJewelSocket && (
        <ItemCompareModal
          open={compareJewelSocket !== null}
          jewelSocketNodeId={compareJewelSocket.nodeId}
          jewelSocketLabel={compareJewelSocket.label}
          onClose={() => setCompareJewelSocket(null)}
        />
      )}

      <GearSummaryDrawer
        open={gearSummaryOpen}
        onClose={() => setGearSummaryOpen(false)}
        selectedSlot={selectedSlot}
        onSelectSlot={(slot) => {
          setSelectedSlot(slot);
          setSelectedJewelSocketId(null);
        }}
        onSelectJewelSocket={(nodeId) => {
          setSelectedJewelSocketId(nodeId);
          setSelectedSubSocketKey(null);
          setGearSummaryOpen(false);
        }}
      />
    </div>
  );
}
