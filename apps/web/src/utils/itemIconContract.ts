import type { EquipmentSlotId, GameId, Item, ItemRarity, Locale, PassiveTreeData, Build, WeaponSetId } from '@webpob/core';

/**
 * Compact sprite rectangle tuple inside an item-icon atlas sheet:
 * `[sheetIndex, x, y, width, height, gridCellsW, gridCellsH]`
 */
export type ItemSpriteTuple = [
  sheetIdx: number,
  x: number,
  y: number,
  w: number,
  h: number,
  cellsW: number,
  cellsH: number,
];

export interface ItemIconSheetMeta {
  /** Public path under `/data/item-icons/...` (e.g. `/data/item-icons/poe2-0.webp`). */
  url: string;
  /** Natural pixel width of the sprite sheet. */
  w: number;
  /** Natural pixel height of the sprite sheet. */
  h: number;
  /** Content SHA-256 hex digest of the sheet file. */
  sha256: string;
}

export interface ItemIconCatalog {
  schemaVersion: 1;
  game: GameId;
  /** Atlas sheets indexed by `sheetIdx` (`0..N-1`). */
  sheets: ItemIconSheetMeta[];
  /** Deduplicated sprite table indexed by short sprite ID (`"0"`, `"1"`, ...). */
  sprites: Record<string, ItemSpriteTuple>;
  /** Folded canonical English Unique item name -> sprite ID. */
  uniques: Record<string, string>;
  /** Folded canonical English Base item name -> sprite ID. */
  bases: Record<string, string>;
  /** Optional CJK (`zh-CN` / `zh-TW`) item/base alias -> folded canonical lookup key (`u:<key>` or `b:<key>`). */
  zhAliases?: Record<string, string>;
}

export type ItemIconMatchKind = 'unique' | 'base' | 'none';

export type ItemSilhouetteCategory =
  | 'weapon'
  | 'offhand'
  | 'helmet'
  | 'body'
  | 'gloves'
  | 'boots'
  | 'amulet'
  | 'ring'
  | 'belt'
  | 'flask'
  | 'charm'
  | 'jewel'
  | 'rune';

export interface ResolvedItemIcon {
  matchKind: Exclude<ItemIconMatchKind, 'none'>;
  sheetUrl: string;
  sheetWidth: number;
  sheetHeight: number;
  x: number,
  y: number,
  width: number,
  height: number,
  cellsW: number,
  cellsH: number,
  canonicalKey: string;
}

export type ItemIconLookupInput = Partial<
  Pick<Item, 'name' | 'nameZh' | 'nameZhTw' | 'baseName' | 'baseNameZh' | 'baseNameZhTw' | 'rarity' | 'slotType'>
> & {
  slotHint?: EquipmentSlotId | 'Jewel' | 'Rune';
};

export interface ItemIconProps {
  game: GameId;
  item?: ItemIconLookupInput | null;
  slotHint?: EquipmentSlotId | 'Jewel' | 'Rune';
  /** Display box width in CSS px (defaults from `size`). */
  width?: number;
  /** Display box height in CSS px (defaults from `size`). */
  height?: number;
  /** Preset square/compact thumbnail dimension when `width`/`height` are omitted. */
  size?: 'xs' | 'sm' | 'md' | 'lg';
  /** Visual framing: `'thumb'` for list/card thumbnails, `'slot'` for paperdoll cells. */
  variant?: 'thumb' | 'slot';
  /** Accessible label when `decorative` is false. */
  label?: string;
  /** True when adjacent text already names the item/slot. */
  decorative?: boolean;
  /** Optional extra classes on the outer fixed-size frame. */
  className?: string;
}

export interface PaperdollJewelEntry {
  nodeId: number;
  label: string;
  allocated: boolean;
  depth: number;
  item?: Item;
}

export interface EquipmentPaperdollProps {
  build: Build;
  locale: Locale;
  tree?: PassiveTreeData | null;
  equipmentSlots: EquipmentSlotId[];
  selectedSlot: EquipmentSlotId;
  selectedJewelSocketId: number | null;
  selectedSubSocketKey?: string | null;
  disabledSlots?: Partial<Record<EquipmentSlotId, string>>;
  jewelEntries?: PaperdollJewelEntry[];
  onSelectSlot: (slot: EquipmentSlotId) => void;
  onSelectJewelSocket?: (nodeId: number) => void;
  onToggleFlaskActive?: (slot: EquipmentSlotId) => void;
  onSwitchWeaponSet?: (setId: WeaponSetId) => void;
}
