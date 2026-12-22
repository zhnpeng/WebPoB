import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { GemDefinition, Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';
import { buildGemDetailViewModel, cleanGemText } from '../../utils/gemEngravingModel';
import { localizeGemTag } from '../../utils/skillsDpsAndSpectre';
import { GemIcon } from '../GemIcon';

export interface Poe2GemTooltipCardProps {
  gem: GemDefinition;
  level: number;
  quality: number;
  locale: Locale;
  spiritText?: string | null;
  statusNotice?: { kind: 'incompatible' | 'conflict'; text: string } | null;
  effectiveQualityBadge?: string | null;
}

function gemRole(gem: GemDefinition, locale: Locale): string {
  if (gem.category === 'support' || gem.gemType === 'Support') return uiText(locale, '辅助', 'Support', '輔助');
  if (gem.isAuraOrBuff || gem.gemType === 'Buff') return uiText(locale, '持续增益', 'Persistent Buff', '持續增益');
  if (gem.gemType) return localizeGemTag(gem.gemType, locale);
  const tags = gem.tags.map(tag => tag.toLowerCase());
  if (tags.includes('attack')) return uiText(locale, '攻击', 'Attack', '攻擊');
  if (tags.includes('spell')) return uiText(locale, '法术', 'Spell', '法術');
  return uiText(locale, '技能', 'Skill', '技能');
}

// Imported names may fall back to English. Keep Roman numeral gem tiers.
function localizedText(text: string | null | undefined, locale: Locale): string {
  const cleaned = cleanGemText(text ?? '', locale);
  if (locale !== 'en' && /[a-z]/i.test(cleaned.replace(/\b[IVX]+\b/g, ''))) return '';
  return cleaned;
}

function MetadataLine({ line }: { line: string }) {
  const split = line.indexOf(': ');
  if (split < 0) return <div>{line}</div>;
  return <div><span className="text-[#a99e89]">{line.slice(0, split + 1)}</span>{line.slice(split + 1)}</div>;
}

export function Poe2GemTooltipCard({
  gem, level, quality, locale, spiritText, statusNotice, effectiveQualityBadge,
}: Poe2GemTooltipCardProps) {
  const detail = buildGemDetailViewModel(gem, level, quality, locale);
  const role = gemRole(gem, locale);
  const name = localizedText(detail.name, locale) || uiText(locale, '未命名宝石', 'Unnamed Gem', '未命名寶石');
  const spirit = localizedText(spiritText, locale);
  const badge = localizedText(effectiveQualityBadge, locale);
  const incompatible = statusNotice?.kind === 'incompatible';
  const notice = statusNotice && (localizedText(statusNotice.text, locale) || (incompatible
    ? uiText(locale, '不兼容', 'Incompatible', '不相容')
    : uiText(locale, '宝石冲突', 'Gem conflict', '寶石衝突')));
  // The detail model reuses scaling lines when no distinct modifier text is available.
  const modifiers = detail.statLines.filter(line => !detail.scalingLines.includes(line));

  return (
    <div role="tooltip" className="bg-[#0a0a0e]/98 border border-[#6e5a3b] shadow-2xl rounded-md w-[20rem] max-w-[calc(100vw-1.5rem)] overflow-hidden text-left text-[#e0dacf] whitespace-normal [overflow-wrap:anywhere]">
      <div className="bg-gradient-to-b from-[#1e1b16] to-[#121114] border-b border-[#4a3d29] px-3 py-2 flex items-center gap-2.5">
        <GemIcon game="poe2" gemId={gem.id} color={gem.color} name={name} size={36} decorative />
        <div className="min-w-0">
          <div className="font-bold text-sm text-[#f0d6a4]">{name}</div>
          <div className="text-[11px] text-[#baa47d]">{role}</div>
        </div>
      </div>
      <div className="px-3 py-2.5 space-y-2 text-[11px]">
        {detail.tags.length > 0 && <div className="text-[#9c927d]">{detail.tags.join(locale === 'en' ? ', ' : '、')}</div>}
        <div className="space-y-0.5 tabular-nums">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <span><span className="text-[#a99e89]">{uiText(locale, '等级', 'Level', '等級')}:</span> {level}</span>
            {quality > 0 && <span className="text-emerald-300/90"><span className="text-[#a99e89]">{uiText(locale, '品质', 'Quality', '品質')}:</span> +{quality}%</span>}
            {badge && <span className="rounded bg-emerald-400/10 px-1 text-emerald-300">{badge}</span>}
          </div>
          {detail.costLine && <div><span className="text-[#a99e89]">{uiText(locale, '消耗', 'Cost', '消耗')}:</span> {detail.costLine}</div>}
          {spirit && spirit !== detail.costLine && <div className="text-[#b9ccdf]">{spirit}</div>}
          {[...detail.timingLines, ...detail.scalingLines].map(line => <MetadataLine key={line} line={line} />)}
          {detail.requirementLine && <div className="text-[#ceb88f]">{detail.requirementLine}</div>}
        </div>
        {detail.description && <p className="text-[#8d9baa] italic leading-relaxed border-t border-[#26231e] pt-1.5">{detail.description}</p>}
        {(modifiers.length > 0 || detail.qualityLines.length > 0) && (
          <div className="space-y-1 text-[#8f9cff] leading-snug border-t border-[#26231e] pt-1.5">
            {modifiers.map(line => <div key={line}>{line}</div>)}
            {detail.qualityLines.map(line => <div key={line} className="text-emerald-300/90">{line}</div>)}
          </div>
        )}
      </div>
      {notice && (
        <div className={'border-t px-3 py-2 text-[11px] ' + (incompatible
          ? 'border-rose-400/30 bg-rose-500/10 text-rose-300'
          : 'border-amber-400/30 bg-amber-500/10 text-amber-300')}>
          {notice}
        </div>
      )}
    </div>
  );
}

export type Poe2GemTooltipPortalProps = Poe2GemTooltipCardProps & {
  anchorRect: Pick<DOMRect, 'top' | 'left' | 'right' | 'bottom' | 'width' | 'height'> | null;
};

export function Poe2GemTooltipPortal({ anchorRect, ...props }: Poe2GemTooltipPortalProps) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !anchorRect) return;
    function position() {
      if (!node || !anchorRect) return;
      const gap = 8;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      // Use untransformed dimensions so a long card can grow back after resize.
      const scale = Math.min(1, (vw - 2 * gap) / node.offsetWidth, (vh - 2 * gap) / node.offsetHeight);
      const width = node.offsetWidth * scale;
      const height = node.offsetHeight * scale;
      let left = anchorRect.right + gap;
      let top = anchorRect.top;
      if (left + width > vw - gap) {
        left = anchorRect.left - gap - width;
        if (left < gap) {
          left = anchorRect.left + (anchorRect.width - width) / 2;
          top = anchorRect.bottom + gap;
          if (top + height > vh - gap && anchorRect.top - gap - height >= gap) {
            top = anchorRect.top - gap - height;
          }
        }
      }
      node.style.left = Math.max(gap, Math.min(left, vw - width - gap)) + 'px';
      node.style.top = Math.max(gap, Math.min(top, vh - height - gap)) + 'px';
      node.style.transform = 'scale(' + scale + ')';
    }
    position();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(position) : null;
    observer?.observe(node);
    window.addEventListener('resize', position);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', position);
    };
  }, [anchorRect]);

  if (typeof document === 'undefined' || !anchorRect) return null;
  return createPortal(
    <div ref={ref} style={{ position: 'fixed', pointerEvents: 'none', zIndex: 80, width: 'max-content', transformOrigin: 'top left' }}>
      <Poe2GemTooltipCard {...props} />
    </div>,
    document.body,
  );
}
