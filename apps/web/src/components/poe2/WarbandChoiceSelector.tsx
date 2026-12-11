import type { Locale, PassiveNode } from '@webpob/core';
import { useId } from 'react';
import { localizeText, uiText } from '@webpob/i18n';

export function WarbandChoiceSelector({ parent, value, allocated, locale, onChange, onAllocate }: {
  parent: PassiveNode;
  value?: string;
  allocated: boolean;
  locale: Locale;
  onChange: (value: string) => void;
  onAllocate: () => void;
}) {
  const selectId = useId();
  return <div data-testid="poe2-warband-choice" className="flex max-w-full flex-wrap items-center gap-1 rounded border border-amber-500/40 bg-[#141824]/95 p-1 text-xs text-amber-100">
    <label htmlFor={selectId}>{uiText(locale, '战团', 'Warband', '戰團')}</label>
    <select id={selectId} data-testid="poe2-warband-select" value={value ?? ''} disabled={!allocated}
      onChange={event => onChange(event.target.value)} className="min-w-0 max-w-[15rem] rounded bg-[#141824] p-1">
      <option value="">{uiText(locale, '选择战团', 'Choose a Warband', '選擇戰團')}</option>
      {parent.variantEffects?.map(effect => <option key={effect.id} value={String(effect.id)}>{localizeText(effect.name, locale)}</option>)}
    </select>
    {!allocated && <button type="button" data-testid="poe2-warband-allocate-parent" onClick={onAllocate}
      className="rounded border border-amber-500/40 px-1 py-0.5">{uiText(locale, '分配战争教诲', 'Allocate Lessons in War', '配置戰爭教誨')}</button>}
  </div>;
}
