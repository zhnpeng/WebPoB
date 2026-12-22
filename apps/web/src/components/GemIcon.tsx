import { useEffect, useState } from 'react';
import type { GameId, GemDefinition } from '@webpob/core';
import { loadGemIconCatalog, resolveGemIcon, shouldShowGemIcon, type GemIconCatalog } from '../utils/gemIcons';

const colors = {
  red: 'border-rose-500/40 text-rose-300 bg-rose-500/10',
  green: 'border-emerald-500/40 text-emerald-300 bg-emerald-500/10',
  blue: 'border-sky-500/40 text-sky-300 bg-sky-500/10',
  white: 'border-zinc-400/40 text-zinc-200 bg-zinc-400/10',
};

export interface GemIconProps {
  game: GameId;
  gemId: string;
  color?: GemDefinition['color'];
  /** Localized gem name; used for the fallback as well as standalone labeling. */
  name: string;
  /** Adjacent visible gem names already label icons in the Skills tab. */
  decorative?: boolean;
  size?: 24 | 32 | 36 | 40 | 44 | 48;
  shape?: 'square' | 'circle';
  className?: string;
}

export function GemIcon({
  game, gemId, color = 'white', name, decorative = false, size = 32, shape = 'square', className,
}: GemIconProps) {
  const rounding = shape === 'circle' ? 'rounded-full' : 'rounded';
  const [catalog, setCatalog] = useState<GemIconCatalog | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void loadGemIconCatalog(game).then((loaded) => { if (live) setCatalog(loaded); });
    return () => { live = false; };
  }, [game]);
  const src = resolveGemIcon(catalog, game, gemId);
  const showImage = shouldShowGemIcon(src, failedSrc);
  // Clear a previous resource's failure, including when a component is reused.
  useEffect(() => { setFailedSrc(null); }, [src]);
  return (
    <span
      data-testid="gem-icon"
      data-gem-id={gemId}
      data-game={game}
      data-icon-state={showImage ? 'artwork' : 'fallback'}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
      className={['relative inline-flex shrink-0 items-center justify-center overflow-hidden', rounding, 'border', colors[color], className].filter(Boolean).join(' ')}
      style={{ width: size, height: size }}
    >
      <span aria-hidden="true" className="text-[11px] font-semibold leading-none select-none">
        {name.trim().slice(0, 1) || '◇'}
      </span>
      {showImage && (
        <img
          key={src}
          src={src}
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
          width={size}
          height={size}
          className={`absolute inset-0 h-full w-full object-contain bg-[#0c0e15] ${rounding}`}
          onError={() => setFailedSrc(src!)}
        />
      )}
    </span>
  );
}
