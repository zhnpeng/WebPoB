import type { ItemIconProps } from '../utils/itemIconContract';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { getCachedItemIconCatalog, getItemIconSheetStatus, inferItemSilhouetteCategory, loadItemIconCatalog, preloadItemIconSheet, resolveItemIcon, subscribeItemIconSheet, type ItemSilhouetteCategory } from '../utils/itemIcons';

const silhouettes: Record<ItemSilhouetteCategory, string> = {
  weapon: 'M8 37 30 7l4-2 1 5-21 30M7 30l12 9M12 37l-6 7',
  offhand: 'M9 9 24 4l15 5v15c0 10-8 17-15 21C17 41 9 34 9 24ZM24 10v27M15 16h18',
  helmet: 'M10 31V20a14 14 0 0 1 28 0v11l-8 8-6-7-6 7ZM10 23l10 4m8 0 10-4M24 7v17',
  body: 'M14 5 7 9 3 21l9 4 2-7v25h20V18l2 7 9-4-4-12-7-4-4 5H18ZM18 10l6 22 6-22',
  gloves: 'M13 41 8 26l-2-7 4-2 5 8-3-18 4-1 4 16V5h4l2 17 2-16 4 1-1 17 4-12 4 2-4 21-6 6Z',
  boots: 'M17 5h19l-3 23 6 8v6H8v-7l11-8ZM17 13h18M19 23h15M11 35h25',
  amulet: 'M10 7c0 25 28 25 28 0M24 25l9 10-9 10-9-10ZM24 30v10',
  ring: 'M15 20a14 14 0 1 0 18 0M16 8h16l4 8-12 10-12-10ZM16 8l8 18 8-18M12 16h24',
  belt: 'M5 16h38v17H5ZM18 13h14v23H18ZM23 20h4v10h-4M5 22h9m21 4h8',
  flask: 'M18 4h12v6l-2 2v9l8 12v8l-4 4H16l-4-4v-8l8-12v-9l-2-2ZM14 33h20M18 8h12',
  charm: 'M24 3v9m-4-8h8M16 15l8-5 8 5 5 19-13 11-13-11ZM24 18l6 12-6 8-6-8Z',
  jewel: 'M14 8h20l10 14-20 23L4 22ZM14 8l10 37L34 8M4 22h40',
  rune: 'M14 5 35 8l6 24-12 13-20-7-3-20ZM18 14l12 3-10 9 10 8M20 26l-3 8',
};

const rarityFrames = {
  UNIQUE: 'border-orange-500/60 bg-gradient-to-b from-orange-950/40 via-[#120d0a] to-[#090c14] text-orange-400',
  RARE: 'border-yellow-500/55 bg-gradient-to-b from-yellow-950/30 via-[#12110a] to-[#090c14] text-yellow-300',
  MAGIC: 'border-blue-500/55 bg-gradient-to-b from-blue-950/35 via-[#0a0f18] to-[#090c14] text-blue-400',
  NORMAL: 'border-zinc-500/45 bg-[#0b0e16] text-zinc-300',
} as const;

const SIZE_MAP = {
  xs: 24,
  sm: 32,
  md: 40,
  lg: 52,
} as const;

export function ItemIcon({
  game,
  item,
  width,
  height,
  size = 'sm',
  decorative = false,
  label,
  className = '',
  variant = 'thumb',
  slotHint,
}: ItemIconProps) {
  const boxW = width ?? SIZE_MAP[size];
  const boxH = height ?? SIZE_MAP[size];
  const [catalogState, setCatalogState] = useState(() => ({ game, catalog: getCachedItemIconCatalog(game) }));
  const catalog = catalogState.game === game ? catalogState.catalog : getCachedItemIconCatalog(game);
  useEffect(() => {
    let active = true;
    setCatalogState({ game, catalog: getCachedItemIconCatalog(game) });
    void loadItemIconCatalog(game).then(catalog => { if (active) setCatalogState({ game, catalog }); });
    return () => { active = false; };
  }, [game]);
  const resolved = resolveItemIcon(catalog, game, item, slotHint);
  const sheetUrl = resolved?.sheetUrl ?? '';
  const sheetStatus = useSyncExternalStore(
    listener => subscribeItemIconSheet(sheetUrl, listener),
    () => getItemIconSheetStatus(sheetUrl),
    () => getItemIconSheetStatus(sheetUrl),
  );
  useEffect(() => { if (sheetUrl) void preloadItemIconSheet(sheetUrl); }, [sheetUrl]);
  const isEmpty = !item || (!item.name?.trim() && !item.baseName?.trim() && !item.nameZh?.trim() && !item.baseNameZh?.trim() && !item.nameZhTw?.trim() && !item.baseNameZhTw?.trim());
  const showArtwork = !isEmpty && Boolean(resolved) && sheetStatus !== 'error';
  const pad = variant === 'slot' ? 3 : 2;
  const scale = resolved ? Math.max(0, Math.min((boxW - pad * 2) / resolved.width, (boxH - pad * 2) / resolved.height, 1.3)) : 1;
  const frame = isEmpty ? (variant === 'slot' ? 'border-dashed border-[#232b3f] bg-[#080b12]' : 'border-[#1f2638] bg-[#080b12]') : rarityFrames[item?.rarity ?? 'NORMAL'];
  return (
    <span
      data-testid="item-icon"
      data-game={game}
      data-icon-state={isEmpty ? 'empty' : showArtwork ? 'artwork' : 'fallback'}
      data-icon-match={showArtwork && resolved ? resolved.matchKind : 'none'}
      data-rarity={item?.rarity ?? 'EMPTY'}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label || item?.name || item?.baseName || slotHint}
      aria-hidden={decorative || undefined}
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded border ${frame} ${className}`}
      style={{ width: boxW, height: boxH }}
    >
      {showArtwork && resolved ? <span aria-hidden="true" style={{
        width: resolved.width * scale, height: resolved.height * scale,
        backgroundImage: `url("${resolved.sheetUrl}")`, backgroundRepeat: 'no-repeat',
        backgroundSize: `${resolved.sheetWidth * scale}px ${resolved.sheetHeight * scale}px`,
        backgroundPosition: `${-resolved.x * scale}px ${-resolved.y * scale}px`,
      }} /> : <svg aria-hidden="true" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
        className={isEmpty ? 'opacity-25 text-zinc-400' : 'opacity-85'} style={{ width: Math.min(boxW - 8, 42), height: Math.min(boxH - 8, 48) }}>
        <path d={silhouettes[inferItemSilhouetteCategory(item, slotHint)]} />
      </svg>}
    </span>
  );
}
