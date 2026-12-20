import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronRight } from 'lucide-react';
import type { Locale } from '@webpob/core';
import type { CraftDataContext, CraftDecisionTreeBranch, CraftDecisionTreeNode } from '@webpob/craft';
import { uiText } from '@webpob/i18n';
import { formatCraftText, getCraftMaterialLabel } from '../../utils/poe2/craftingGuide';
import { CraftMaterialIcon } from './CraftMaterialIcon';

export interface CraftingDecisionTreeViewProps {
  root: CraftDecisionTreeNode;
  locale: Locale;
  ctx: CraftDataContext;
  divineToExalt: number;
  buyVsCraftAlert?: {
    shouldBuy: boolean;
    lightWipeWarning: boolean;
    en: string;
    zh: string;
    zhTw: string;
  };
}

export function formatTreeCostLabel(costEx: number, divineToExalt: number, locale: Locale = 'en'): string {
  if (!Number.isFinite(costEx)) return '—';
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const format = (cost: number) => cost > 0 && cost < 0.01 ? '<0.01' : number.format(cost);
  const ex = `${format(costEx)} Ex`;
  return divineToExalt > 0 && Number.isFinite(divineToExalt)
    ? `${ex} (≈ ${format(costEx / divineToExalt)} Div)`
    : ex;
}

export function countDecisionTreeNodes(root: CraftDecisionTreeNode): number {
  return root.branches.reduce((total, { nextNode }) =>
    total + (nextNode ? countDecisionTreeNodes(nextNode) : 0), 1);
}

// Preview data may include game markup or Simplified Chinese fallback text.
export function localizedCraftText(locale: Locale, en = '', zh = '', zhTw = ''): string {
  const text = formatCraftText(uiText(locale, zh || zhTw || en, en, zhTw || zh || en), locale);
  return locale === 'zh-TW' ? text.replace(/激活/g, '啟用') : text;
}

function stopLossText(node: CraftDecisionTreeNode, locale: Locale): string {
  return localizedCraftText(locale, node.stopLossWarningEn, node.stopLossWarningZh, node.stopLossWarningZhTw);
}

export function collectDecisionTreeStopLossWarnings(root: CraftDecisionTreeNode, locale: Locale = 'en'): string[] {
  const warnings: string[] = [];
  function visit(node: CraftDecisionTreeNode) {
    const message = stopLossText(node, locale);
    if (message) warnings.push(message);
    for (const branch of node.branches) if (branch.nextNode) visit(branch.nextNode);
  }
  visit(root);
  return warnings;
}

const outcomes = {
  hit: ['bg-emerald-400/15 text-emerald-300', '命中', 'Hit', '命中'],
  partial: ['bg-sky-400/15 text-sky-300', '部分命中', 'Partial', '部分命中'],
  miss: ['bg-amber-400/15 text-amber-300', '未命中', 'Miss', '未命中'],
  stop_loss: ['bg-rose-400/15 text-rose-300', '止损', 'Stop loss', '停損'],
} as const satisfies Record<CraftDecisionTreeBranch['outcome'], readonly string[]>;

type NodeProps = Omit<CraftingDecisionTreeViewProps, 'buyVsCraftAlert'> & { level: number };

function DecisionNode({ root, locale, ctx, divineToExalt, level }: NodeProps) {
  const [expanded, setExpanded] = useState(level < 2);
  const warning = stopLossText(root, locale);
  const title = localizedCraftText(locale, root.titleEn, root.titleZh, root.titleZhTw);
  const action = localizedCraftText(locale, root.actionLabelEn, root.actionLabelZh, root.actionLabelZhTw);
  return (
    <div className="min-w-0 space-y-2">
      <div className="min-w-0 rounded-lg border border-white/10 bg-[#141b2a] p-2.5">
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
          className="flex w-full min-w-0 items-center gap-1.5 text-left font-semibold text-slate-100 hover:text-amber-200">
          <ChevronRight size={16} className={`shrink-0 transition-transform ${expanded ? 'rotate-90' : ''}`} />
          <span className="min-w-0 flex-1">{title}</span>
          {root.isGoal && (
            <span className="inline-flex max-w-[45%] items-center gap-1 rounded bg-emerald-500/15 px-2 py-1 text-xs text-emerald-300">
              <CheckCircle2 size={14} className="shrink-0" />
              {uiText(locale, '目标达成', 'Goal reached', '目標達成')}
            </span>
          )}
        </button>
        {warning && (
          <p className="mt-2 rounded border-l-2 border-rose-400 bg-rose-950/40 p-2 text-rose-200">
            <strong>{uiText(locale, '止损警告', 'Stop-loss warning', '停損警告')}</strong> · {warning}
          </p>
        )}
        {expanded && (
          <div className="mt-2 space-y-2">
            {action && <p className="text-amber-200">{action}</p>}
            {root.materialIds.length > 0 && (
              <ul className="flex min-w-0 flex-wrap gap-1.5">
                {root.materialIds.map((id, index) => (
                  <li key={`${id}-${index}`} className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded bg-white/5 px-2 py-1">
                    <CraftMaterialIcon materialId={id} size={20} />
                    <span className="min-w-0">{localizedCraftText(locale, getCraftMaterialLabel(id, ctx, locale))}</span>
                  </li>
                ))}
              </ul>
            )}
            <dl className="flex flex-wrap gap-x-5 gap-y-1 border-t border-white/10 pt-2 tabular-nums">
              <div>
                <dt className="text-slate-400">{uiText(locale, '单次成本', 'Per attempt', '單次成本')}</dt>
                <dd>{formatTreeCostLabel(root.attemptCostEx, divineToExalt, locale)}</dd>
              </div>
              <div>
                <dt className="text-slate-400">{uiText(locale, '预计剩余成本', 'Expected remaining cost', '預估剩餘成本')}</dt>
                <dd>{formatTreeCostLabel(root.expectedRemainingCostEx, divineToExalt, locale)}</dd>
              </div>
            </dl>
          </div>
        )}
      </div>
      {expanded && root.branches.length > 0 && (
        <ul className={`space-y-3 border-l border-slate-600 ${level < 3 ? 'ml-1 pl-2 sm:ml-3 sm:pl-4' : ''}`}>
          {root.branches.map(branch => {
            const [color, zh, en, tw] = outcomes[branch.outcome];
            return (
              <li key={branch.id} className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`rounded-full px-2 py-1 font-semibold tabular-nums ${color}`}>
                    {uiText(locale, zh, en, tw)} · {(branch.probability * 100).toFixed(1)}%
                  </span>
                  <span>{localizedCraftText(locale, branch.labelEn, branch.labelZh, branch.labelZhTw)}</span>
                </div>
                {branch.nextNode && <DecisionNode root={branch.nextNode} locale={locale} ctx={ctx}
                  divineToExalt={divineToExalt} level={level + 1} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function CraftingDecisionTreeView({ buyVsCraftAlert: alert, ...props }: CraftingDecisionTreeViewProps) {
  const { locale } = props;
  return (
    <section data-testid="craft-decision-tree" className="min-w-0 max-w-full space-y-3 overflow-x-hidden break-words text-xs leading-relaxed text-slate-200 [overflow-wrap:anywhere] sm:text-sm">
      {alert && (
        <div data-testid="craft-buy-vs-craft-alert" role="alert"
          className={`flex items-start gap-2 rounded-lg border p-3 ${alert.lightWipeWarning
            ? 'border-rose-400/60 bg-rose-950/70 text-rose-200'
            : 'border-amber-400/60 bg-amber-950/60 text-amber-200'}`}>
          <AlertTriangle size={18} className="shrink-0" />
          <div className="min-w-0">
            {alert.shouldBuy && <strong className="block">{uiText(locale, '购买成品更划算', 'Buying costs less', '購買成品更划算')}</strong>}
            {alert.lightWipeWarning && <strong className="block">{uiText(locale, '止损警告', 'Stop-loss warning', '停損警告')}</strong>}
            {localizedCraftText(locale, alert.en, alert.zh, alert.zhTw)}
          </div>
        </div>
      )}
      <DecisionNode key={props.root.id} {...props} level={0} />
    </section>
  );
}
