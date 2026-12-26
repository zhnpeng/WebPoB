import type { Locale } from '@webpob/core';
import type { CraftingItemState } from '@webpob/craft';
import { uiText } from '@webpob/i18n';
import { formatCraftText, formatRarityLabel } from '../../utils/poe2/craftingGuide';

interface Props {
  locale: Locale;
  item: CraftingItemState;
  base: string;
  result?: string;
  delta: { dpsDeltaPct: number; ehpDeltaPct: number } | null;
  onView(): void;
}

export function CraftMobileStickyBar({ locale, item, base, result, delta, onView }: Props) {
  const pct = (n: number) => (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  return (
    <div data-testid="craft-mobile-sticky" className="sticky top-0 z-20 space-y-1 rounded-lg border border-sky-400/30 bg-[#101521] p-2 text-[11px] shadow-lg lg:hidden">
      <div className="flex items-center gap-1.5">
        <strong className="min-w-0 flex-1 truncate text-amber-200">{base}</strong>
        <span className="rounded bg-white/10 px-1">{formatRarityLabel(item.rarity, locale)}</span>
        <span className="text-sky-200">{item.prefixes.length}P / {item.suffixes.length}S</span>
        <button type="button" onClick={onView} className="rounded border border-sky-400/40 px-2 py-1 text-sky-200">
          {uiText(locale, '查看物品', 'View Item', '查看物品')}
        </button>
      </div>
      {delta && <div className="font-mono text-sky-200">DPS {pct(delta.dpsDeltaPct)} · EHP {pct(delta.ehpDeltaPct)}</div>}
      <div role="status" className="line-clamp-2 break-words text-zinc-200">{result && formatCraftText(result, locale)}</div>
    </div>
  );
}
