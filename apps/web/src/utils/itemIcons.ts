import type { EquipmentSlotId, GameId } from '@webpob/core';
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

export function loadItemIconCatalog(_game: GameId): Promise<ItemIconCatalog | null> {
  return Promise.resolve(null);
}

export function resetItemIconCatalogCacheForTests(): void {}

export function preloadItemIconSheet(_sheetUrl: string): Promise<boolean> {
  return Promise.resolve(false);
}

export function getItemIconSheetStatus(_sheetUrl: string): 'idle' | 'loading' | 'loaded' | 'error' {
  return 'idle';
}

export function inferItemSilhouetteCategory(
  item?: ItemIconLookupInput | null,
  slotHint?: EquipmentSlotId | 'Jewel' | 'Rune',
): ItemSilhouetteCategory {
  const slot = slotHint ?? item?.slotType;
  if (slot === 'Rune') return 'rune';
  if (slot === 'Jewel') return 'jewel';
  if (slot === 'Helmet') return 'helmet';
  if (slot === 'Body Armour') return 'body';
  if (slot === 'Gloves') return 'gloves';
  if (slot === 'Boots') return 'boots';
  if (slot === 'Amulet') return 'amulet';
  if (slot === 'Belt') return 'belt';
  if (typeof slot === 'string' && slot.startsWith('Ring')) return 'ring';
  if (typeof slot === 'string' && slot.startsWith('Flask')) return 'flask';
  if (typeof slot === 'string' && slot.startsWith('Charm')) return 'charm';
  if (slot === 'Weapon 2' || slot === 'Weapon 2 Swap') return 'offhand';
  return 'weapon';
}

export function resolveItemIcon(
  _catalog: ItemIconCatalog | null,
  _game: GameId,
  _item?: ItemIconLookupInput | null,
  _slotHint?: EquipmentSlotId | 'Jewel' | 'Rune',
): ResolvedItemIcon | null {
  return null;
}

export function resolveRuneIcon(
  _catalog: ItemIconCatalog | null,
  _game: GameId,
  _runeName: string,
): ResolvedItemIcon | null {
  return null;
}
