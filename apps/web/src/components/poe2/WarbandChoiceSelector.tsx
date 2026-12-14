import type { Locale, PassiveNode, PassiveNodeVariantEffect, PassiveTreeData } from '@webpob/core';
import { useEffect, useId, useRef } from 'react';
import { Check, Sparkles, X } from 'lucide-react';
import { normalizeAscendancyTreeKey } from '@webpob/data';
import { isChineseLocale, localizeStatLine, localizeText, uiText } from '@webpob/i18n';

/** Discover choices from the tree contract, including newly added ascendancies. */
export function getPoe2AscendancyChoiceParents(tree: PassiveTreeData, ascendancyId?: string): PassiveNode[] {
  const key = normalizeAscendancyTreeKey(ascendancyId);
  return key ? Object.values(tree.nodes).filter(node =>
    node.variantEffects?.length && normalizeAscendancyTreeKey(node.ascendancyId) === key,
  ) : [];
}

const stripBulletPrefix = (line: string) => line.replace(/^(?:[•·]\s*|-\s+)/, '').trim();

/**
 * Formats an option's localized stat lines while deduplicating lines already
 * stated verbatim on the parent node (preserving numeric minus signs).
 */
export function formatAscendancyOptionStats(
  parent: PassiveNode,
  effect: PassiveNodeVariantEffect,
  locale: Locale,
): string[] {
  const localizedBase = locale === 'zh-TW' && parent.statsZhTw?.length ? parent.statsZhTw
    : isChineseLocale(locale) && parent.statsZh?.length ? parent.statsZh : parent.stats;
  const normalizedBase = new Set(
    localizedBase.flatMap((line, index) => {
      const text = isChineseLocale(locale) && !/[\u4e00-\u9fff]/.test(line) ? parent.stats[index] ?? line : line;
      return localizeStatLine(text, locale, 'poe2').split('\n').map(stripBulletPrefix).filter(Boolean);
    }),
  );
  const normalizedBaseEn = new Set(
    parent.stats.flatMap(line => localizeStatLine(line, 'en', 'poe2').split('\n').map(stripBulletPrefix).filter(Boolean)),
  );
  const localized = locale === 'zh-TW' && effect.statsZhTw?.length ? effect.statsZhTw
    : isChineseLocale(locale) && effect.statsZh?.length ? effect.statsZh : effect.stats;
  const out: string[] = [];
  for (let index = 0; index < localized.length; index++) {
    const enRaw = effect.stats[index];
    if (enRaw) {
      const enParts = localizeStatLine(enRaw, 'en', 'poe2').split('\n').map(stripBulletPrefix).filter(Boolean);
      if (enParts.length > 0 && enParts.every(part => normalizedBaseEn.has(part))) continue;
    }
    const line = localized[index]!;
    const text = isChineseLocale(locale) && !/[\u4e00-\u9fff]/.test(line) ? enRaw ?? line : line;
    for (const part of localizeStatLine(text, locale, 'poe2').split('\n').map(p => p.trim()).filter(Boolean)) {
      if (!normalizedBase.has(stripBulletPrefix(part)) && !out.includes(part)) out.push(part);
    }
  }
  return out;
}

/**
 * Computes clamped left/top coordinates for an anchored popover hugging a tree node,
 * flipping left when near the right viewport edge and clamping safely inside bounds.
 */
export function computeAnchoredPopoverPosition(params: {
  anchorX: number;
  anchorY: number;
  containerWidth: number;
  containerHeight: number;
  popoverWidth?: number;
  popoverHeight?: number;
  gap?: number;
  margin?: number;
}): { left: number; top: number; maxHeight: number; placement: 'right' | 'left' } {
  const {
    anchorX,
    anchorY,
    containerWidth,
    containerHeight,
    popoverWidth = 312,
    popoverHeight = 440,
    gap = 28,
    margin = 12,
  } = params;
  const maxWidth = Math.max(0, containerWidth - margin * 2);
  const effectiveWidth = maxWidth > 0 ? Math.min(popoverWidth, maxWidth) : popoverWidth;
  const rightCandidate = anchorX + gap;
  const fitsRight = rightCandidate + effectiveWidth <= containerWidth - margin;
  const leftCandidate = anchorX - effectiveWidth - gap;
  const placement: 'right' | 'left' = fitsRight || leftCandidate < margin ? 'right' : 'left';
  const rawLeft = placement === 'right' ? rightCandidate : leftCandidate;
  const maxLeft = Math.max(margin, containerWidth - effectiveWidth - margin);
  const left = Math.round(Math.max(margin, Math.min(rawLeft, maxLeft)));

  const safeMargin = Math.min(margin, Math.max(0, Math.floor(containerHeight / 4)));
  const maxAllowedHeight = Math.max(0, containerHeight - safeMargin * 2);
  const effectiveHeight = Math.min(popoverHeight, maxAllowedHeight);
  const rawTop = anchorY - Math.round(effectiveHeight * 0.35);
  const maxTop = Math.max(safeMargin, containerHeight - effectiveHeight - safeMargin);
  const top = Math.round(Math.max(safeMargin, Math.min(rawTop, maxTop)));
  const maxHeight = Math.max(0, Math.min(maxAllowedHeight, containerHeight - safeMargin - top));
  return { left, top, maxHeight, placement };
}

function getChoicePrompt(parentId: number, locale: Locale): string {
  if (parentId === 635) return uiText(locale, '选择战团', 'Choose a Warband', '選擇戰團');
  if (parentId === 16433) return uiText(locale, '选择道途', 'Choose a Path', '選擇道途');
  if (parentId === 57141) return uiText(locale, '选择灵药', 'Choose a Concoction', '選擇靈藥');
  return uiText(locale, '选择升华效果', 'Choose an Ascendancy Option', '選擇昇華效果');
}

/**
 * Desktop in-place popover anchored beside a clicked PoE 2 multi-choice ascendancy node.
 */
export function AscendancyChoicePopover({
  parent,
  selectedId,
  allocated,
  locale,
  left,
  top,
  maxHeight,
  onSelect,
  onUnallocate,
  onClose,
}: {
  parent: PassiveNode;
  selectedId?: string;
  allocated: boolean;
  locale: Locale;
  left: number;
  top: number;
  maxHeight?: number;
  onSelect: (value: string) => void;
  onUnallocate: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const title = localizeText(parent.name, locale);
  const showEnglishSub = isChineseLocale(locale) && parent.name.en && parent.name.en !== title;
  const prompt = getChoicePrompt(parent.id, locale);
  const effects = parent.variantEffects ?? [];

  useEffect(() => {
    const root = dialogRef.current;
    if (!root) return;
    const preferred =
      root.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ??
      root.querySelector<HTMLButtonElement>('button[data-testid^="poe2-ascendancy-option-"]') ??
      root;
    preferred.focus();
  }, [parent.id]);

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-testid="poe2-ascendancy-choice-popover"
      data-node-id={parent.id}
      style={{ left, top, ...(maxHeight !== undefined ? { maxHeight } : {}) }}
      onClick={event => event.stopPropagation()}
      onMouseDown={event => event.stopPropagation()}
      onMouseUp={event => event.stopPropagation()}
      onWheel={event => event.stopPropagation()}
      className="hidden md:flex flex-col absolute z-40 w-[312px] max-w-[calc(100%-1.5rem)] overflow-hidden rounded-lg border border-amber-400/60 bg-[#0e121d]/96 shadow-[0_14px_40px_rgba(0,0,0,0.75)] backdrop-blur-md text-xs text-zinc-100 pointer-events-auto focus:outline-none"
    >
      <div className="shrink-0 flex items-start justify-between gap-2 border-b border-[#252c40] px-3 py-2.5 bg-[#141928]/90 rounded-t-lg">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <h2 id={titleId} className="font-bold text-sm text-amber-200 truncate">{title}</h2>
          </div>
          {showEnglishSub && (
            <div className="text-[10px] text-zinc-400 truncate mt-0.5">{parent.name.en}</div>
          )}
          <div className="text-[11px] text-amber-300/85 mt-0.5">{prompt}</div>
        </div>
        <button
          type="button"
          data-testid="poe2-ascendancy-popover-close"
          aria-label={uiText(locale, '关闭', 'Close', '關閉')}
          onClick={onClose}
          className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 min-h-0 p-2.5 space-y-1.5 overflow-y-auto">
        {effects.map(effect => {
          const effectIdStr = String(effect.id);
          const isSelected = selectedId === effectIdStr;
          const optionLabel = formatAscendancyOptionLabel(parent, effect, locale);
          const stats = formatAscendancyOptionStats(parent, effect, locale);
          return (
            <button
              key={effect.id}
              type="button"
              data-testid={`poe2-ascendancy-option-${effect.id}`}
              aria-pressed={isSelected}
              onClick={() => onSelect(isSelected ? '' : effectIdStr)}
              className={`w-full text-left rounded-md border px-2.5 py-2 transition cursor-pointer ${
                isSelected
                  ? 'bg-amber-500/20 border-amber-400/85 text-amber-100 shadow-[inset_0_0_0_1px_rgba(251,191,36,0.25)]'
                  : 'bg-[#0a0d15]/95 border-[#242b3e] text-zinc-200 hover:border-amber-400/55 hover:bg-amber-500/10'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`font-semibold break-words ${isSelected ? 'text-amber-200' : 'text-amber-100/95'}`}>
                  {optionLabel}
                </span>
                {isSelected && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-amber-400/20 border border-amber-400/50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 shrink-0">
                    <Check className="w-2.5 h-2.5" />
                    {uiText(locale, '已选', 'Active', '已選')}
                  </span>
                )}
              </div>
              {stats.length > 0 && (
                <div className="mt-1 space-y-0.5 text-[11px] leading-snug text-sky-200/90 break-words [overflow-wrap:anywhere]">
                  {stats.map((line, i) => (
                    <div key={i}>• {line}</div>
                  ))}
                </div>
              )}
            </button>
          );
        })}
      </div>

      <div className="shrink-0 border-t border-[#252c40] px-3 py-2 flex flex-wrap items-center justify-between gap-2 bg-[#111624]/90 rounded-b-lg">
        <div className="flex items-center gap-1.5 flex-wrap">
          {selectedId && (
            <button
              type="button"
              data-testid="poe2-ascendancy-clear-choice-btn"
              onClick={() => onSelect('')}
              className="rounded border border-zinc-600/70 bg-zinc-900/70 px-2 py-1 text-[11px] text-zinc-200 hover:border-amber-400/60 hover:text-amber-200 cursor-pointer"
            >
              {uiText(locale, '清除已选效果', 'Clear Choice', '清除已選效果')}
            </button>
          )}
          {allocated && (
            <button
              type="button"
              data-testid="poe2-ascendancy-unallocate-btn"
              onClick={onUnallocate}
              className="rounded border border-rose-500/45 bg-rose-950/30 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-950/60 cursor-pointer"
            >
              {uiText(locale, '取消分配此节点', 'Unallocate Node', '取消配置此節點')}
            </button>
          )}
        </div>
        <span className="text-[10px] text-zinc-400">
          {uiText(locale, 'Esc 关闭', 'Esc to close', 'Esc 關閉')}
        </span>
      </div>
    </div>
  );
}

/**
 * Mobile inline option picker rendered directly inside the bottom node detail card.
 */
export function MobileAscendancyChoiceList({
  parent,
  selectedId,
  locale,
  onSelect,
}: {
  parent: PassiveNode;
  selectedId?: string;
  locale: Locale;
  onSelect: (value: string) => void;
}) {
  const effects = parent.variantEffects ?? [];
  if (!effects.length) return null;
  const prompt = getChoicePrompt(parent.id, locale);
  return (
    <div data-testid="mobile-ascendancy-choice-list" data-node-id={parent.id} className="pt-2 border-t border-[#262d40]/80 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-amber-300/95">{prompt}</span>
        {selectedId && (
          <button
            type="button"
            data-testid="mobile-ascendancy-clear-choice-btn"
            onClick={() => onSelect('')}
            className="rounded border border-zinc-600/70 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-amber-400/60"
          >
            {uiText(locale, '清除已选', 'Clear', '清除已選')}
          </button>
        )}
      </div>
      <div className="space-y-1.5">
        {effects.map(effect => {
          const effectIdStr = String(effect.id);
          const isSelected = selectedId === effectIdStr;
          const optionLabel = formatAscendancyOptionLabel(parent, effect, locale);
          const stats = formatAscendancyOptionStats(parent, effect, locale);
          return (
            <button
              key={effect.id}
              type="button"
              data-testid={`mobile-ascendancy-option-${effect.id}`}
              aria-pressed={isSelected}
              onClick={() => onSelect(isSelected ? '' : effectIdStr)}
              className={`w-full min-w-0 text-left rounded border px-2 py-1.5 transition ${
                isSelected
                  ? 'bg-amber-500/20 border-amber-400/85 text-amber-100'
                  : 'bg-[#0a0d15]/95 border-[#242b3e] text-zinc-200 hover:border-amber-400/55'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-amber-200 break-words [overflow-wrap:anywhere]">{optionLabel}</span>
                {isSelected && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-amber-400/20 border border-amber-400/50 px-1 py-0.5 text-[10px] text-amber-200 shrink-0">
                    <Check className="w-2.5 h-2.5" />
                    {uiText(locale, '已选', 'Active', '已選')}
                  </span>
                )}
              </div>
              {stats.length > 0 && (
                <div className="mt-0.5 space-y-0.5 text-[11px] text-sky-200/90 break-words [overflow-wrap:anywhere]">
                  {stats.map((line, i) => (
                    <div key={i}>• {line}</div>
                  ))}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Formats a multi-choice option label for the selector dropdown.
 * When multiple options on the same parent share a display name (e.g. Infiltrator's
 * `Target: Cadigan's Forge`), appends the option's distinguishing stat / granted skill.
 */
export function formatAscendancyOptionLabel(
  parent: PassiveNode,
  effect: PassiveNodeVariantEffect,
  locale: Locale,
): string {
  const baseLabel = localizeText(effect.name, locale);
  const siblings = parent.variantEffects ?? [];
  const hasDuplicateName = siblings.filter(other => localizeText(other.name, locale) === baseLabel).length > 1;
  if (!hasDuplicateName) return baseLabel;
  const pickLines = (item: PassiveNodeVariantEffect): string[] => {
    const raw = locale === 'zh-TW' && item.statsZhTw?.length ? item.statsZhTw
      : isChineseLocale(locale) && item.statsZh?.length ? item.statsZh : item.stats;
    return raw.map((line, i) => {
      const text = isChineseLocale(locale) && !/[\u4e00-\u9fff]/.test(line) ? item.stats[i] ?? line : line;
      return localizeStatLine(text, locale, 'poe2').trim();
    }).filter(Boolean);
  };
  const sharedCount = new Map<string, number>();
  for (const sib of siblings) {
    for (const line of new Set(pickLines(sib))) {
      sharedCount.set(line, (sharedCount.get(line) ?? 0) + 1);
    }
  }
  const unique = pickLines(effect).find(line => (sharedCount.get(line) ?? 0) === 1);
  if (!unique) return baseLabel;
  const concise = unique.replace(/^(?:Grants Skill|Grants Item|赋予技能|賦予技能|赋予物品|賦予物品)\s*[:：]\s*/i, '');
  return `${baseLabel} — ${concise}`;
}

export function AscendancyChoiceSelector({ parent, value, allocated, locale, onChange, onAllocate }: {
  parent: PassiveNode;
  value?: string;
  allocated: boolean;
  locale: Locale;
  onChange: (value: string) => void;
  onAllocate: () => void;
}) {
  const selectId = useId();
  // Preserve established automation hooks and copy; all other parents use the generic selector.
  const prefix = parent.id === 635 ? 'poe2-warband'
    : parent.id === 16433 ? 'poe2-path-seeker'
      : parent.id === 57141 ? 'poe2-concoction' : `poe2-ascendancy-${parent.id}`;
  const label = localizeText(parent.name, locale);
  const prompt = parent.id === 635 ? uiText(locale, '选择战团', 'Choose a Warband', '選擇戰團')
    : parent.id === 16433 ? uiText(locale, '选择道途', 'Choose a Path', '選擇道途')
      : parent.id === 57141 ? uiText(locale, '选择灵药', 'Choose a Concoction', '選擇靈藥')
        : uiText(locale, '选择效果', 'Choose an option', '選擇效果');
  return <div data-testid={`${prefix}-choice`} className="flex min-w-0 max-w-full flex-wrap items-center gap-1 rounded border border-amber-500/40 bg-[#141824]/95 p-1 text-xs text-amber-100">
    <label htmlFor={selectId} className={allocated ? 'min-w-0 break-words' : 'sr-only'}>{label}</label>
    <select id={selectId} data-testid={`${prefix}-select`} value={value ?? ''} disabled={!allocated}
      onChange={event => onChange(event.target.value)} className="min-w-0 max-w-full sm:max-w-[15rem] rounded bg-[#141824] p-1 disabled:hidden">
      <option value="">{prompt}</option>
      {parent.variantEffects?.map(effect => <option key={effect.id} value={String(effect.id)}>{formatAscendancyOptionLabel(parent, effect, locale)}</option>)}
    </select>
    {!allocated && <button type="button" data-testid={`${prefix}-allocate-parent`} onClick={onAllocate}
      className="min-w-0 rounded border border-amber-500/40 px-1 py-0.5 break-words">{uiText(locale, `分配${label}`, `Allocate ${label}`, `配置${label}`)}</button>}
  </div>;
}

// Keep the public component names and element identity used by existing callers/tests.
export const WarbandChoiceSelector = AscendancyChoiceSelector;
export const PathfinderChoiceSelector = AscendancyChoiceSelector;
