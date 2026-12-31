import { useState } from 'react';
import type { Poe2TimelessNotableChange } from '@webpob/calc';
import { stripPoe2ClientKeyMarkup, type Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';
import { formatCompactChromeDps } from '../../utils/desktopWorkspaceChrome';
import type { Poe2TimelessMinimapModel } from '../../utils/poe2/poe2TimelessMinimap';
import { resolveTimelessIconCssStyle, type TreeNodeSpriteManifest } from '../../utils/treeNodeSprites';

export interface Poe2TimelessRadiusMinimapProps {
  model: Poe2TimelessMinimapModel | null;
  sprites: TreeNodeSpriteManifest | null;
  onSheetReady?: () => void;
  locale: Locale;
  /** When non-null, switches the minimap into Seed Preview Mode. */
  activeMatch: {
    seed: number;
    totalScore: number;
    matchedCounts: Record<string, number>;
    notableChanges: Poe2TimelessNotableChange[];
    impact?: {
      dpsDeltaPct: number;
      ehpDeltaPct: number;
      dpsDelta?: number;
      ehpDelta?: number;
      lifeDelta: number;
      strDexIntDelta: { str: number; dex: number; int: number };
    };
  } | null;
  /** Zero-based position of the active match when navigation bounds are known. */
  activeMatchIndex?: number;
  totalMatches?: number;
  modLookup?: ReadonlyMap<string, { displayName: string; icon?: string }>;
  isPicked?: boolean;
  canEquip?: boolean;
  onPrevMatch?: () => void;
  onNextMatch?: () => void;
  onTogglePick?: (seed: number) => void;
  onCopySeedText?: (seed: number) => void;
  copiedSeed?: number | null;
  onEquipSeed?: (seed: number) => void;
  onToggleNode: (nodeId: number) => void;
  onSelectAll: () => void;
  onSelectAllocated: () => void;
  onClearNodes: () => void;
  listOpen: boolean;
  onToggleList: () => void;
}

const control = 'rounded-md border border-[var(--hair)] bg-[var(--field)] px-2 py-1 text-xs text-[var(--ink)] hover:border-[var(--accent)] hover:bg-[var(--fade)] focus-visible:outline focus-visible:outline-[var(--accent)] disabled:opacity-45';
const badge = 'rounded-full border border-[var(--hair)] bg-[var(--glaze)] px-1.5 text-[var(--lit)]';

function deltaSign(value: number): string {
  return value > 0 ? '+' : value < 0 ? '−' : '';
}

function ImpactValue({ label, value, percent, absolute }: {
  label: string;
  value: number;
  percent?: boolean;
  absolute?: number;
}) {
  const color = value > 0 ? 'text-emerald-300' : value < 0 ? 'text-rose-300' : 'text-[var(--ink)]';
  return (
    <div className="min-w-0 rounded-md border border-[var(--line)] bg-[var(--field)] p-1.5">
      <dt className="text-[0.6875rem] text-[var(--muted)]">{label}</dt>
      <dd className={`break-words text-sm font-semibold tabular-nums ${color}`}>
        {Number.isFinite(value) ? `${deltaSign(value)}${Math.abs(value).toFixed(percent ? 1 : 0)}${percent ? '%' : ''}` : '—'}
        {absolute !== undefined && Number.isFinite(absolute) && (
          <span className="block text-[0.6875rem]">({deltaSign(absolute)}{formatCompactChromeDps(Math.abs(absolute))})</span>
        )}
      </dd>
    </div>
  );
}

function PreviewHeader({
  activeMatch, activeMatchIndex, totalMatches, locale, sprites, onSheetReady, modLookup,
  isPicked, canEquip, onPrevMatch, onNextMatch, onTogglePick, onCopySeedText, copiedSeed, onEquipSeed,
}: Poe2TimelessRadiusMinimapProps & { activeMatch: NonNullable<Poe2TimelessRadiusMinimapProps['activeMatch']> }) {
  const { seed, impact } = activeMatch;
  const matched = Object.entries(activeMatch.matchedCounts)
    .filter(([, count]) => Number.isFinite(count) && count > 0)
    .sort(([, a], [, b]) => b - a)
    .flatMap(([id, count]) => {
      const change = activeMatch.notableChanges.find(row => row.passiveId === id);
      const mod = modLookup?.get(id);
      const label = mod?.displayName ?? change?.replacementName;
      return label ? [{ id, count, label: stripPoe2ClientKeyMarkup(label), icon: mod?.icon ?? change?.icon }] : [];
    })
    .slice(0, 4);

  return (
    <header className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={control} onClick={onPrevMatch}
            disabled={!onPrevMatch || (activeMatchIndex !== undefined && activeMatchIndex <= 0)}
            aria-label={uiText(locale, '上一个种子', 'Previous seed', '上一個種子')}
            data-testid="poe2-timeless-preview-prev">‹</button>
          <h3 className="text-sm font-semibold tabular-nums text-[var(--lit)]" data-testid="poe2-timeless-preview-seed">
            {uiText(locale, `种子 #${seed}`, `Seed #${seed}`, `種子 #${seed}`)}
          </h3>
          <button type="button" className={control} onClick={onNextMatch}
            disabled={!onNextMatch || (activeMatchIndex !== undefined && totalMatches !== undefined && activeMatchIndex + 1 >= totalMatches)}
            aria-label={uiText(locale, '下一个种子', 'Next seed', '下一個種子')}
            data-testid="poe2-timeless-preview-next">›</button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={`${control} aria-pressed:border-[var(--accent)] aria-pressed:text-[var(--lit)]`}
            aria-pressed={Boolean(isPicked)} disabled={!onTogglePick} onClick={() => onTogglePick?.(seed)}
            data-testid="poe2-timeless-preview-pick">
            <span aria-hidden="true">{isPicked ? '★ ' : '☆ '}</span>
            {isPicked ? uiText(locale, '已收藏', 'Picked', '已收藏') : uiText(locale, '收藏', 'Pick', '收藏')}
          </button>
          <button type="button" className={control} disabled={!onCopySeedText} onClick={() => onCopySeedText?.(seed)}
            data-testid="poe2-timeless-preview-copy">
            {copiedSeed === seed ? uiText(locale, '已复制', 'Copied', '已複製') : uiText(locale, '复制', 'Copy', '複製')}
          </button>
          <button type="button" className={`${control} pob-primary`} disabled={!canEquip || !onEquipSeed}
            onClick={() => onEquipSeed?.(seed)} data-testid="poe2-timeless-preview-equip">
            <span aria-hidden="true">+ </span>{uiText(locale, '装备', 'Equip', '裝備')}
          </button>
        </div>
      </div>
      {impact && (
        <dl className="grid grid-cols-3 gap-1.5">
          <ImpactValue label={uiText(locale, '预估秒伤', 'Est. DPS', '預估秒傷')} value={impact.dpsDeltaPct} percent absolute={impact.dpsDelta} />
          <ImpactValue label={uiText(locale, '预估生存', 'Est. EHP', '預估生存')} value={impact.ehpDeltaPct} percent absolute={impact.ehpDelta} />
          <ImpactValue label={uiText(locale, '生命', 'Life', '生命')} value={impact.lifeDelta} />
        </dl>
      )}
      {matched.length > 0 && (
        <ul aria-label={uiText(locale, '命中效果', 'Matched effects', '命中效果')} className="flex flex-wrap gap-1.5">
          {matched.map(mod => {
            const style = resolveTimelessIconCssStyle(sprites, mod.icon, 16, false, onSheetReady);
            return (
              <li key={mod.id} className={`${badge} flex min-w-0 max-w-full items-center gap-1 py-0.5 text-[0.6875rem]`}>
                {style && <span aria-hidden="true" style={style} className="shrink-0 rounded-full bg-no-repeat" />}
                <span className="min-w-0 break-words">{mod.label}</span>
                <span className="shrink-0 tabular-nums">×{mod.count}</span>
              </li>
            );
          })}
        </ul>
      )}
    </header>
  );
}

export function Poe2TimelessRadiusMinimap(props: Poe2TimelessRadiusMinimapProps) {
  const { model, sprites, onSheetReady, locale, activeMatch, onToggleNode, listOpen, onToggleList } = props;
  const [inspection, setInspection] = useState<{ context: string; nodeId: number } | null>(null);
  if (!model) return null;

  const context = `${model.socketNodeId}:${activeMatch?.seed ?? ''}`;
  const focused = (inspection?.context === context && model.nodes.find(node => node.nodeId === inspection.nodeId))
    || (activeMatch && model.nodes.find(node => node.kind === 'notable' && (node.matched || node.source === 'desecrated_override')));
  const replacement = activeMatch && focused ? focused.replacementName : undefined;
  const detailIcon = activeMatch && focused
    ? resolveTimelessIconCssStyle(sprites, focused.iconKey, 26, !focused.allocated && !focused.selected, onSheetReady)
    : null;
  const detailStats = focused ? (replacement ? focused.replacementStats ?? [] : focused.originalStats)
    .flatMap(line => line.split(/\r?\n/)).filter(Boolean).slice(0, 4) : [];
  const count = model.allocatedNotableCount;

  return (
    <section className="pob-panel min-w-0 space-y-2.5 p-2.5">
      {activeMatch ? <PreviewHeader {...props} activeMatch={activeMatch} /> : (
        <header>
          <h3 className="text-sm font-semibold text-[var(--lit)]">
            {uiText(locale, '当前插槽天赋范围', 'Your Passives in Radius', '目前插槽天賦範圍')}
          </h3>
          <p className="text-xs text-[var(--muted)]">
            {uiText(locale,
              `${count} 个已分配核心天赋。点击圆圈内的核心天赋可直接增减筛选目标。`,
              `${count} allocated ${count === 1 ? 'notable' : 'notables'}. Select notables in the circle to change your search targets.`,
              `${count} 個已配置核心天賦。點擊圓圈內的核心天賦可直接增減篩選目標。`)}
          </p>
        </header>
      )}
      <div
        data-testid="poe2-timeless-minimap"
        className="relative mx-auto aspect-square w-full max-w-[320px] select-none overflow-hidden rounded-full border border-[var(--hair)] bg-[radial-gradient(circle_at_center,var(--fade),var(--field)_72%)]"
      >
        <svg aria-hidden="true" viewBox={`0 0 ${model.size} ${model.size}`} className="block h-full w-full">
          <g fill="none">
            {[1 / 3, 2 / 3].map(fraction => (
              <circle key={fraction} cx={model.centerX} cy={model.centerY} r={model.radiusPx * fraction} stroke="var(--line)" />
            ))}
            <circle cx={model.centerX} cy={model.centerY} r={model.radiusPx} stroke="var(--gold)" strokeOpacity={0.75} strokeDasharray="4 5" />
          </g>
          {model.edges.map(edge => (
            <line key={`${edge.fromId}:${edge.toId}`} x1={edge.x1} y1={edge.y1} x2={edge.x2} y2={edge.y2}
              stroke={edge.allocated ? '#c8a660' : 'rgba(148,163,184,0.28)'} strokeWidth={edge.allocated ? 1.25 : 0.75} />
          ))}
          {model.nodes.filter(node => node.kind === 'small' && !(activeMatch && node.source === 'tribute')).map(node => (
            <circle key={node.nodeId} cx={node.x} cy={node.y} r={node.allocated ? 2.75 : 1.75}
              fill={node.allocated ? 'var(--gold)' : 'var(--muted)'}
              opacity={node.allocated ? 0.95 : 0.55} />
          ))}
          <g transform={`translate(${model.centerX} ${model.centerY})`}>
            <circle r={8.5} fill="var(--field)" stroke="var(--gold)" />
            <path d="M 0 -5 L 5 0 L 0 5 L -5 0 Z" fill="var(--accent)" />
          </g>
        </svg>
        {activeMatch && model.nodes.filter(node => node.kind === 'small' && node.source === 'tribute').map(node => {
          const name = node.replacementName ? `${node.originalName} → ${node.replacementName}` : node.originalName;
          const iconStyle = node.iconKey
            ? resolveTimelessIconCssStyle(sprites, node.iconKey, 12, !node.allocated, onSheetReady)
            : null;
          const inspect = () => setInspection({ context, nodeId: node.nodeId });
          return (
            <button
              key={node.nodeId}
              type="button"
              data-testid={`poe2-timeless-minimap-node-${node.nodeId}`}
              aria-label={name}
              style={{ left: `${node.xPct}%`, top: `${node.yPct}%` }}
              className={`absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border bg-[var(--paper)] hover:z-20 hover:border-[var(--lit)] focus-visible:z-20 focus-visible:outline focus-visible:outline-[var(--lit)] ${
                iconStyle ? 'size-[14px]' : 'size-[10px]'
              } ${node.allocated ? 'border-[var(--gold)]' : 'border-[var(--hair)]/80'}`}
              onMouseEnter={inspect}
              onFocus={inspect}
              onClick={inspect}
            >
              {iconStyle ? <span aria-hidden="true" style={iconStyle} className="rounded-full bg-no-repeat" /> : (
                <span aria-hidden="true" className="size-1.5 rounded-full bg-teal-300" />
              )}
            </button>
          );
        })}
        {model.nodes.filter(node => node.kind === 'notable' || node.kind === 'keystone').map(node => {
          const isKeystone = node.kind === 'keystone';
          const togglesSelection = !activeMatch && !isKeystone;
          const name = activeMatch && node.replacementName ? `${node.originalName} → ${node.replacementName}` : node.originalName;
          const iconStyle = activeMatch
            ? resolveTimelessIconCssStyle(sprites, node.iconKey, isKeystone ? 22 : 17, !node.allocated && !node.selected, onSheetReady)
            : null;
          const border = activeMatch && node.matched ? 'border-[var(--accent)] shadow-[0_0_10px_var(--halo)]'
            : node.selected ? 'border-[var(--gold)]' : 'border-[var(--hair)]';
          const inspect = () => setInspection({ context, nodeId: node.nodeId });
          return (
            <button
              key={node.nodeId}
              type="button"
              data-testid={`poe2-timeless-minimap-node-${node.nodeId}`}
              aria-label={name}
              aria-pressed={activeMatch ? undefined : node.selected}
              style={{ left: `${node.xPct}%`, top: `${node.yPct}%` }}
              className={`absolute z-10 grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border bg-[var(--paper)] hover:z-20 hover:border-[var(--lit)] focus-visible:z-20 focus-visible:outline focus-visible:outline-[var(--lit)] ${isKeystone ? 'size-7' : 'size-[22px]'} ${border}`}
              onMouseEnter={inspect}
              onFocus={inspect}
              onClick={() => {
                inspect();
                if (togglesSelection) onToggleNode(node.nodeId);
              }}
            >
              {iconStyle ? <span aria-hidden="true" style={iconStyle} className="rounded-full bg-no-repeat" /> : (
                <span aria-hidden="true"
                  className={`border ${isKeystone ? 'size-2.5 rotate-45' : 'size-2 rounded-full'} ${node.selected ? 'border-[var(--gold)] bg-[var(--fade)]' : 'border-[var(--muted)] bg-[var(--high)]'}`} />
              )}
              {node.allocated && <span aria-hidden="true" className="pointer-events-none absolute inset-[1px] rounded-full border border-[var(--gold)]/75" />}
            </button>
          );
        })}
      </div>
      <div data-testid="poe2-timeless-minimap-detail"
        className="min-h-12 rounded-md border border-[var(--line)] bg-[var(--field)] p-2 text-xs text-[var(--muted)]">
        {focused ? (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              {detailIcon && <span aria-hidden="true" style={detailIcon} className="shrink-0 rounded-full border border-[var(--hair)] bg-no-repeat" />}
              <span className="min-w-0 break-words font-semibold text-[var(--ink)]">
                {focused.originalName}{replacement && <span className="text-[var(--lit)]"> → {replacement}</span>}
              </span>
              {focused.allocated && <span className={badge}>{uiText(locale, '已分配', 'Allocated', '已配置')}</span>}
              {activeMatch && focused.source === 'desecrated_override' && (
                <span className={badge}>{uiText(locale, '渎灵覆盖', 'Desecrated override', '褻瀆覆蓋')}</span>
              )}
              {activeMatch && focused.matched && <span className={badge}>{uiText(locale, '命中目标', 'Matched target', '命中目標')}</span>}
            </div>
            {detailStats.length > 0 && (
              <ul className="mt-1 space-y-0.5 break-words">
                {detailStats.map((line, index) => <li key={index}>{line}</li>)}
              </ul>
            )}
          </>
        ) : (
          <p>{uiText(locale, '选择一个天赋以查看详情。', 'Select a passive to see its effects.', '選擇一個天賦以查看詳情。')}</p>
        )}
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
        <span className="tabular-nums text-[var(--muted)]">
          {uiText(locale, '已选', 'Selected', '已選')} <strong className="text-[var(--lit)]">{model.selectedNotableCount} / {model.notableCount}</strong>
        </span>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={control} onClick={props.onSelectAll}>{uiText(locale, '全选', 'Select all', '全選')}</button>
          <button type="button" className={control} onClick={props.onSelectAllocated}>{uiText(locale, '仅已分配', 'Allocated only', '僅已配置')}</button>
          <button type="button" className={control} onClick={props.onClearNodes}>{uiText(locale, '清空', 'Clear', '清空')}</button>
          <button type="button" className={control} onClick={onToggleList} aria-expanded={listOpen}
            data-testid="poe2-timeless-minimap-list-btn">{uiText(locale, '列表', 'List', '列表')}</button>
        </div>
      </footer>
    </section>
  );
}
