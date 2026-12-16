import { useEffect, useSyncExternalStore } from 'react';
import { Sparkles } from 'lucide-react';
import {
  getCachedCraftIconCatalog,
  getCraftIconSheetStatus,
  getCraftIconTierVisual,
  loadCraftIconCatalog,
  resolveCraftIconSprite,
  subscribeCraftIcons,
} from '../../utils/poe2/craftIcons';

export interface CraftMaterialIconProps {
  materialId?: string;
  size?: number;
  className?: string;
}

export function CraftMaterialIcon({
  materialId,
  size = 24,
  className = '',
}: CraftMaterialIconProps) {
  const catalog = useSyncExternalStore(
    subscribeCraftIcons,
    getCachedCraftIconCatalog,
    getCachedCraftIconCatalog,
  );
  const sheetStatus = useSyncExternalStore(
    subscribeCraftIcons,
    getCraftIconSheetStatus,
    getCraftIconSheetStatus,
  );

  useEffect(() => {
    void loadCraftIconCatalog();
  }, []);

  const resolved = resolveCraftIconSprite(catalog, materialId);
  const showArtwork = Boolean(resolved && sheetStatus === 'loaded');
  const tierVisual = materialId ? getCraftIconTierVisual(materialId) : null;

  const haloClass =
    tierVisual?.tier === 'perfect'
      ? 'drop-shadow-[0_0_5px_rgba(251,191,36,0.55)]'
      : tierVisual?.tier === 'greater'
        ? 'drop-shadow-[0_0_4px_rgba(56,189,248,0.45)]'
        : '';

  if (!showArtwork || !resolved) {
    return (
      <span
        data-testid="craft-material-icon"
        data-icon-id={materialId ?? ''}
        data-icon-state="fallback"
        aria-hidden="true"
        style={{ width: size, height: size }}
        className={`relative inline-flex items-center justify-center rounded shrink-0 bg-[#1a2033]/80 border border-white/10 text-amber-300/70 ${haloClass} ${className}`}
      >
        <Sparkles style={{ width: Math.max(10, Math.round(size * 0.55)), height: Math.max(10, Math.round(size * 0.55)) }} />
      </span>
    );
  }

  const [x, y, w, h] = resolved.tuple;
  const scaleX = size / w;
  const scaleY = size / h;

  return (
    <span
      data-testid="craft-material-icon"
      data-icon-id={materialId ?? ''}
      data-icon-state="artwork"
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={`relative inline-flex items-center justify-center rounded shrink-0 overflow-visible ${haloClass} ${className}`}
    >
      <span
        className="block w-full h-full rounded"
        style={{
          backgroundImage: `url("${resolved.sheetUrl}")`,
          backgroundRepeat: 'no-repeat',
          backgroundPosition: `${-(x * scaleX)}px ${-(y * scaleY)}px`,
          backgroundSize: `${resolved.sheetW * scaleX}px ${resolved.sheetH * scaleY}px`,
        }}
      />
      {tierVisual && size >= 20 && (
        <span
          className={`pointer-events-none absolute rounded leading-none font-bold font-mono ${
            size >= 40
              ? 'bottom-0 right-0 px-1 py-[1px] text-[9px]'
              : size <= 20
                ? '-bottom-0.5 -right-0.5 px-0.5 text-[7px]'
                : '-bottom-0.5 -right-0.5 px-0.5 text-[8px]'
          } ${
            tierVisual.tier === 'perfect'
              ? 'bg-amber-950/95 text-amber-200 border border-amber-400/70'
              : 'bg-sky-950/95 text-sky-200 border border-sky-400/70'
          }`}
        >
          {tierVisual.badge}
        </span>
      )}
    </span>
  );
}
