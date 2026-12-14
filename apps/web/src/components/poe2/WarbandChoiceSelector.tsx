import type { Locale, PassiveNode, PassiveNodeVariantEffect, PassiveTreeData } from '@webpob/core';
import { useId } from 'react';
import { normalizeAscendancyTreeKey } from '@webpob/data';
import { isChineseLocale, localizeStatLine, localizeText, uiText } from '@webpob/i18n';

/** Discover choices from the tree contract, including newly added ascendancies. */
export function getPoe2AscendancyChoiceParents(tree: PassiveTreeData, ascendancyId?: string): PassiveNode[] {
  const key = normalizeAscendancyTreeKey(ascendancyId);
  return key ? Object.values(tree.nodes).filter(node =>
    node.variantEffects?.length && normalizeAscendancyTreeKey(node.ascendancyId) === key,
  ) : [];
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
