import type { Locale, PassiveNode, PassiveTreeData } from '@webpob/core';
import { useId } from 'react';
import { normalizeAscendancyTreeKey } from '@webpob/data';
import { localizeText, uiText } from '@webpob/i18n';

/** Discover choices from the tree contract, including newly added ascendancies. */
export function getPoe2AscendancyChoiceParents(tree: PassiveTreeData, ascendancyId?: string): PassiveNode[] {
  const key = normalizeAscendancyTreeKey(ascendancyId);
  return key ? Object.values(tree.nodes).filter(node =>
    node.variantEffects?.length && normalizeAscendancyTreeKey(node.ascendancyId) === key,
  ) : [];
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
      {parent.variantEffects?.map(effect => <option key={effect.id} value={String(effect.id)}>{localizeText(effect.name, locale)}</option>)}
    </select>
    {!allocated && <button type="button" data-testid={`${prefix}-allocate-parent`} onClick={onAllocate}
      className="min-w-0 rounded border border-amber-500/40 px-1 py-0.5 break-words">{uiText(locale, `分配${label}`, `Allocate ${label}`, `配置${label}`)}</button>}
  </div>;
}

// Keep the public component names and element identity used by existing callers/tests.
export const WarbandChoiceSelector = AscendancyChoiceSelector;
export const PathfinderChoiceSelector = AscendancyChoiceSelector;
