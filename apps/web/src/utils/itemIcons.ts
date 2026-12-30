import { resolvePoe2RenamedBaseName } from '@webpob/data';
import { isOffHandWeaponSlot, isMainHandWeaponSlot } from '@webpob/core';
import type { EquipmentSlotId, GameId } from '@webpob/core';
import { lookupUniqueNameEnFromZh, resolveBaseItemName } from '@webpob/data';
import { toTraditionalZh } from '@webpob/i18n';
import type {
  ItemIconCatalog,
  ItemIconLookupInput,
  ItemSilhouetteCategory,
  ResolvedItemIcon,
} from './itemIconContract';

export * from './itemIconContract';

export function foldItemIconKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const requests = new Map<GameId, Promise<ItemIconCatalog | null>>();
const loadedCatalogs = new Map<GameId, ItemIconCatalog>();
const sheetPattern = /^\/data\/item-icons\/poe[12]-\d+\.webp$/;
type SheetStatus = 'idle' | 'loading' | 'loaded' | 'error';
const sheets = new Map<string, { status: SheetStatus; promise?: Promise<boolean>; image?: HTMLImageElement }>();
const listeners = new Map<string, Set<() => void>>();
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));

export function getCachedItemIconCatalog(game: GameId): ItemIconCatalog | null {
  return loadedCatalogs.get(game) ?? null;
}

export function loadItemIconCatalog(game: GameId): Promise<ItemIconCatalog | null> {
  const cached = loadedCatalogs.get(game);
  if (cached) return Promise.resolve(cached);
  let request = requests.get(game);
  if (!request) {
    // Defer fetch itself so even a missing fetch implementation fails safely.
    request = Promise.resolve().then(() => fetch(`/data/item-icons/${game}.json`))
      .then(response => response.ok ? response.json() : null)
      .then((catalog: ItemIconCatalog | null) => catalog?.schemaVersion === 1 && catalog.game === game &&
        Array.isArray(catalog.sheets) && catalog.sheets.every(sheet => sheet && sheetPattern.test(sheet.url) && sheet.w > 0 && sheet.h > 0) &&
        record(catalog.sprites) && record(catalog.uniques) && record(catalog.bases) ? catalog : null)
      .catch(() => null)
      .then(catalog => {
        if (requests.get(game) === request) {
          if (catalog) loadedCatalogs.set(game, catalog);
          else requests.delete(game);
        }
        return catalog;
      });
    requests.set(game, request);
  }
  return request;
}

export function setItemIconCatalogForTests(game: GameId, catalog: ItemIconCatalog | null): void {
  requests.delete(game);
  if (catalog) loadedCatalogs.set(game, catalog);
  else loadedCatalogs.delete(game);
}

export function resetItemIconCatalogCacheForTests(): void {
  requests.clear();
  loadedCatalogs.clear();
  sheets.clear();
  listeners.clear();
}

function notifySheet(url: string): void { listeners.get(url)?.forEach(listener => listener()); }

export function subscribeItemIconSheet(sheetUrl: string, listener: () => void): () => void {
  let subscribers = listeners.get(sheetUrl);
  if (!subscribers) listeners.set(sheetUrl, subscribers = new Set());
  subscribers.add(listener);
  return () => { subscribers.delete(listener); if (!subscribers.size) listeners.delete(sheetUrl); };
}

export function markItemIconSheetErrorForTests(sheetUrl: string, errored = true): void {
  sheets.set(sheetUrl, { status: errored ? 'error' : 'loaded' });
  notifySheet(sheetUrl);
}

export function preloadItemIconSheet(sheetUrl: string): Promise<boolean> {
  const existing = sheets.get(sheetUrl);
  if (existing) return existing.promise ?? Promise.resolve(existing.status === 'loaded');
  if (typeof Image === 'undefined' || !sheetPattern.test(sheetUrl)) return Promise.resolve(false);
  const entry: { status: SheetStatus; promise?: Promise<boolean>; image?: HTMLImageElement } = { status: 'loading' };
  sheets.set(sheetUrl, entry);
  entry.promise = new Promise(resolve => {
    const finish = (success: boolean) => {
      if (sheets.get(sheetUrl) === entry) { entry.status = success ? 'loaded' : 'error'; notifySheet(sheetUrl); }
      resolve(success);
    };
    try {
      const image = entry.image = new Image();
      image.onload = () => finish(true);
      image.onerror = () => finish(false);
      image.src = sheetUrl;
    } catch { finish(false); }
  });
  return entry.promise;
}

export function getItemIconSheetStatus(sheetUrl: string): SheetStatus {
  return sheets.get(sheetUrl)?.status ?? 'idle';
}

export function inferItemSilhouetteCategory(
  item?: ItemIconLookupInput | null,
  slotHint?: EquipmentSlotId | 'Jewel' | 'Rune',
): ItemSilhouetteCategory {
  const slot = slotHint ?? item?.slotHint ?? item?.slotType;
  if (slot === 'Rune') return 'rune';
  if (slot === 'Jewel') return 'jewel';
  if (slot === 'Helmet' || slot === 'Head') return 'helmet';
  if (slot === 'Body Armour' || slot === 'Body') return 'body';
  if (slot === 'Gloves' || slot === 'Arm' || slot === 'Arm 1' || slot === 'Arm 2') return 'gloves';
  if (slot === 'Boots' || slot === 'Leg' || slot === 'Leg 1' || slot === 'Leg 2') return 'boots';
  if (slot === 'Amulet') return 'amulet';
  if (slot === 'Belt') return 'belt';
  if (typeof slot === 'string' && slot.startsWith("Prospero's Coin")) return 'ring';
  if (typeof slot === 'string' && slot.startsWith('Ring')) return 'ring';
  if (typeof slot === 'string' && slot.startsWith('Flask')) return 'flask';
  if (typeof slot === 'string' && slot.startsWith('Charm')) return 'charm';
  if (isOffHandWeaponSlot(slot)) return 'offhand';
  if (isMainHandWeaponSlot(slot)) return 'weapon';
  const base = item?.baseName?.toLowerCase() ?? '';
  const categories: [ItemSilhouetteCategory, RegExp][] = [
    ['rune', /\brune\b|soul core|idol|符文|核心/], ['jewel', /jewel|^(?:time-lost )?(?:ruby|sapphire|emerald|diamond)$|珠[宝寶]/],
    ['charm', /charm|咒符/], ['flask', /flask|tincture|藥劑|药剂/], ['offhand', /shield|quiver|buckler|focus|盾|箭袋/],
    ['helmet', /helmet|helm|hat|hood|crown|circlet|面具|頭盔|头盔/], ['gloves', /gloves|gauntlets|mitts|手套/],
    ['boots', /boots|greaves|slippers|shoes|靴/], ['body', /armour|vest|robe|regalia|tunic|plate|胸甲/],
    ['amulet', /amulet|talisman|項鍊|项链/], ['ring', /ring|戒指|prospero's coin/], ['belt', /belt|sash|腰帶|腰带/],
  ];
  for (const [category, pattern] of categories) if (pattern.test(base)) return category;
  return 'weapon';
}

const affixIndexes = new WeakMap<ItemIconCatalog, { english: string[]; chinese: [string, string][] }>();
const traditionalAliasIndexes = new WeakMap<ItemIconCatalog, Record<string, string>>();
function traditionalAliases(catalog: ItemIconCatalog): Record<string, string> {
  let aliases = traditionalAliasIndexes.get(catalog);
  if (!aliases) {
    aliases = Object.fromEntries(Object.entries(catalog.zhAliases ?? {}).map(([key, value]) => [toTraditionalZh(key), value]));
    traditionalAliasIndexes.set(catalog, aliases);
  }
  return aliases;
}
function affixBase(catalog: ItemIconCatalog, clean: string): string | undefined {
  let index = affixIndexes.get(catalog);
  if (!index) {
    index = {
      english: Object.keys(catalog.bases).filter(key => key.length >= 4).sort((a, b) => b.length - a.length),
      chinese: Object.entries({ ...traditionalAliases(catalog), ...catalog.zhAliases }).filter(([key, value]) => key.length >= 2 && value.startsWith('b:')).sort((a, b) => b[0].length - a[0].length),
    };
    affixIndexes.set(catalog, index);
  }
  const folded = foldItemIconKey(clean);
  for (const key of index.english) {
    let start = folded.indexOf(key);
    while (start >= 0) {
      if (!/[a-z0-9_]/i.test(folded[start - 1] ?? '') && !/[a-z0-9_]/i.test(folded[start + key.length] ?? '')) return key;
      start = folded.indexOf(key, start + 1);
    }
  }
  const traditional = toTraditionalZh(clean);
  return index.chinese.find(([key]) => clean.includes(key) || traditional.includes(key))?.[1].slice(2);
}

export function resolveItemIcon(
  catalog: ItemIconCatalog | null,
  game: GameId,
  item?: ItemIconLookupInput | null,
  _slotHint?: EquipmentSlotId | 'Jewel' | 'Rune',
): ResolvedItemIcon | null {
  if (!catalog || catalog.game !== game || !item) return null;
  function resolve(key: string | undefined, matchKind: 'unique' | 'base'): ResolvedItemIcon | null {
    if (!key || !catalog) return null;
    const id = (matchKind === 'unique' ? catalog.uniques : catalog.bases)[key];
    const tuple = id === undefined ? undefined : catalog.sprites[id];
    if (!Array.isArray(tuple) || tuple.length !== 7 || !tuple.every(Number.isFinite)) return null;
    const [sheetIdx, x, y, width, height, cellsW, cellsH] = tuple;
    const sheet = catalog.sheets[sheetIdx];
    if (!Number.isInteger(sheetIdx) || !sheet || !sheetPattern.test(sheet.url) || width <= 0 || height <= 0 || x < 0 || y < 0 || x + width > sheet.w || y + height > sheet.h || cellsW <= 0 || cellsH <= 0) return null;
    return { matchKind, sheetUrl: sheet.url, sheetWidth: sheet.w, sheetHeight: sheet.h, x, y, width, height, cellsW, cellsH, canonicalKey: key };
  }
  function lookup(clean: string, kind: 'unique' | 'base'): ResolvedItemIcon | null {
    const direct = resolve(foldItemIconKey(clean), kind);
    if (direct) return direct;
    if (/[\u3400-\u9fff]/.test(clean)) {
      const alias = catalog!.zhAliases?.[clean] ?? catalog!.zhAliases?.[toTraditionalZh(clean)] ?? traditionalAliases(catalog!)[toTraditionalZh(clean)];
      if (alias?.startsWith(kind === 'unique' ? 'u:' : 'b:')) {
        const aliased = resolve(alias.slice(2), kind);
        if (aliased) return aliased;
      }
      const canonical = kind === 'unique' ? lookupUniqueNameEnFromZh(clean, game) : resolveBaseItemName(clean, game);
      const translated = canonical ? resolve(foldItemIconKey(canonical), kind) : null;
      if (translated) return translated;
    }
    return null;
  }
  if (item.rarity === 'UNIQUE') {
    for (const candidate of [item.name, item.nameZh, item.nameZhTw]) {
      if (!candidate) continue;
      const name = candidate.trim().replace(/\s*\[[^\]]+\]\s*$/, '');
      const clean = game === 'poe1' ? name.replace(/^foulborn\s+/i, '') : name;
      const icon = lookup(clean, 'unique');
      if (icon) return icon;
    }
  }
  const candidates = [item.baseName, item.baseNameZh, item.baseNameZhTw,
    ...(item.rarity === 'NORMAL' || item.rarity === 'MAGIC' ? [item.name, item.nameZh, item.nameZhTw] : [])];
  const canonicalCandidates = candidates.map(name => name && game === 'poe2' ? resolvePoe2RenamedBaseName(name) : name);
  const cleaned = canonicalCandidates.filter((name): name is string => Boolean(name)).map(name => name.trim()
    .replace(/\s*\([^)]+\)\s*$/, '').replace(/^(?:(?:superior|runemastered|synthesised|fractured)\s+)+/i, ''));
  for (const clean of cleaned) { const icon = lookup(clean, 'base'); if (icon) return icon; }
  // Some current PoE 2 bases include Runemastered in their canonical name.
  for (const candidate of candidates) { if (candidate) { const icon = lookup(candidate.trim(), 'base'); if (icon) return icon; } }
  for (const clean of cleaned) { const icon = resolve(affixBase(catalog, clean), 'base'); if (icon) return icon; }
  return null;
}

export function resolveRuneIcon(
  catalog: ItemIconCatalog | null,
  game: GameId,
  runeName: string,
): ResolvedItemIcon | null {
  return resolveItemIcon(catalog, game, { baseName: runeName, rarity: 'NORMAL', slotType: 'Any' }, 'Rune');
}
