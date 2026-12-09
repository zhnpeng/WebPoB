import type { ItemIconProps } from '../utils/itemIconContract';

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
}: ItemIconProps) {
  const boxW = width ?? SIZE_MAP[size];
  const boxH = height ?? SIZE_MAP[size];
  const hasItem = Boolean(item && (item.name || item.baseName));
  return (
    <span
      data-testid="item-icon"
      data-game={game}
      data-icon-state={hasItem ? 'fallback' : 'empty'}
      data-icon-match="none"
      data-rarity={item?.rarity ?? 'EMPTY'}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label || item?.name || item?.baseName || 'Empty slot'}
      aria-hidden={decorative || undefined}
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded border border-[#252c40] bg-[#0b0e17] ${className}`}
      style={{ width: boxW, height: boxH }}
    />
  );
}
