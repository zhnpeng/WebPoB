import type { Locale } from '@webpob/core';
import { anointReagents } from '../utils/anointPlanner';
import { resolveAnointOilCssStyle, type TreeNodeSpriteManifest } from '../utils/treeNodeSprites';

interface AnointRecipeChipsProps {
  recipe: readonly [string, string, string];
  locale: Locale;
  sprites: TreeNodeSpriteManifest | null;
  /** Icon size in pixels (16 for compact tree tooltips, 18 for modal rows). */
  iconSize?: number;
  compact?: boolean;
  chipTestId?: string;
}

/**
 * Renders a 3-reagent anoint recipe (PoE 1 Blight Oils or PoE 2 Distilled/Liquid Emotions)
 * with official GGG bottle sprite icons and localized color-coded labels.
 */
export function AnointRecipeChips({
  recipe,
  locale,
  sprites,
  iconSize = 18,
  compact = false,
  chipTestId = 'anoint-reagent-chip',
}: AnointRecipeChipsProps) {
  return (
    <div className={`flex flex-wrap items-center ${compact ? 'gap-1' : 'gap-1.5'}`}>
      {recipe.map((id, index) => {
        const meta = anointReagents[id];
        const label = meta?.[locale] ?? id;
        const color = meta?.color ?? '#f5b84b';
        const spriteStyle = resolveAnointOilCssStyle(sprites, id, iconSize);
        return (
          <span
            key={`${id}-${index}`}
            data-testid={chipTestId}
            style={{ color, borderColor: `${color}66` }}
            className={`inline-flex items-center gap-1 rounded border bg-[#0a0d16]/85 ${
              compact ? 'px-1.5 py-0.5 text-[10px] leading-tight' : 'px-2 py-0.5 text-xs'
            }`}
          >
            {spriteStyle ? (
              <span
                aria-hidden="true"
                data-testid="anoint-reagent-icon"
                className="inline-block shrink-0 bg-no-repeat"
                style={{
                  backgroundImage: spriteStyle.backgroundImage,
                  backgroundPosition: spriteStyle.backgroundPosition,
                  backgroundSize: spriteStyle.backgroundSize,
                  width: `${spriteStyle.width}px`,
                  height: `${spriteStyle.height}px`,
                }}
              />
            ) : (
              <span
                aria-hidden="true"
                className="inline-block h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: color }}
              />
            )}
            <span className="truncate">{label}</span>
          </span>
        );
      })}
    </div>
  );
}
