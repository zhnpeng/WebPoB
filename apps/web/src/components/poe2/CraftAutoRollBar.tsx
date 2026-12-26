import { useState } from 'react';
import type { Locale } from '@webpob/core';
import { applyCraftAction, validateCraftAction, type CraftDataContext, type CraftingItemState, type CraftPriceTable } from '@webpob/craft';
import { uiText } from '@webpob/i18n';
import { computeCraftConsumptionSummary, getCraftMaterialLabel } from '../../utils/poe2/craftingGuide';
import { formatModTemplateLines, type PinnedTarget } from './CraftModPoolPanel';

const CAPS = [10, 50, 100, 200] as const;
const CURRENCIES = [
  'OrbofTransmutation', 'GreaterOrbofTransmutation', 'PerfectOrbofTransmutation',
  'OrbofAlchemy', 'ChaosOrb', 'GreaterChaosOrb', 'PerfectChaosOrb',
] as const;
type Currency = typeof CURRENCIES[number];
type Match = 'any' | 'all';

export function matchesTargets(item: CraftingItemState, targets: PinnedTarget[], mode: Match) {
  const hit = (target: PinnedTarget) => (target.side === 'P' ? item.prefixes : item.suffixes)
    .some(affix => !affix.forgemark && affix.group === target.group && (!target.modId || target.modId === affix.modId));
  return targets.length > 0 && (mode === 'all' ? targets.every(hit) : targets.some(hit));
}

// Reset only the rolled affixes. Keep the base, sockets, runes, quality and catalysts.
function resetAffixes(item: CraftingItemState): CraftingItemState {
  return { ...item, rarity: 'NORMAL', prefixes: [], suffixes: [] };
}

function eligible(item: CraftingItemState, id: Currency, omens: string[], ctx: CraftDataContext) {
  if (item.destroyed || item.corrupted || item.sanctified || item.pendingDesecration || item.rarity === 'UNIQUE') return false;
  if (id.endsWith('ChaosOrb')) {
    return item.rarity === 'RARE' && validateCraftAction(item, { kind: 'currency', id }, omens, ctx).valid;
  }
  if (item.rarity === 'RARE' || [...item.prefixes, ...item.suffixes].some(a => a.isFractured || a.forgemark)) return false;
  return validateCraftAction(resetAffixes(item), { kind: 'currency', id }, omens, ctx).valid;
}

interface Options {
  item: CraftingItemState;
  ctx: CraftDataContext;
  targets: PinnedTarget[];
  mode: Match;
  currency: Currency;
  cap: typeof CAPS[number];
  omens: string[];
}

export function runAutoRoll({ item, ctx, targets, mode, currency, cap, omens }: Options, rng = Math.random) {
  let current = item;
  let remaining = omens;
  let attempts = 0;
  const consumed: Record<string, number> = {};
  const result = (reason: 'hit' | 'cap' | 'invalid') => ({ item: current, attempts, consumed, remaining, reason });
  const hit = () => matchesTargets(current, targets, mode);
  if (!targets.length || !CAPS.includes(cap) || !CURRENCIES.includes(currency)) return result('invalid');
  if (hit()) return result('hit');
  if (!eligible(item, currency, omens, ctx)) return result('invalid');

  function roll(base: CraftingItemState, id: string) {
    const action = applyCraftAction(base, { kind: 'currency', id }, remaining, ctx, rng);
    if (!action.ok) return false;
    current = action.nextState;
    remaining = action.remainingOmenIds;
    for (const [material, count] of Object.entries(action.consumedMaterials)) {
      consumed[material] = (consumed[material] ?? 0) + count;
    }
    return true;
  }

  while (attempts < cap) {
    if (currency.endsWith('Transmutation')) {
      // Finish a partially rolled magic item before starting fresh cycles.
      const augment = currency.replace('Transmutation', 'Augmentation');
      const resume = attempts === 0 && current.rarity === 'MAGIC' &&
        current.prefixes.length + current.suffixes.length === 1;
      if (!resume) {
        if (!roll(resetAffixes(current), currency)) return result('invalid');
        attempts++;
        if (hit()) return result('hit');
      }
      if (!roll(current, augment)) return result('invalid');
      if (resume) attempts++;
    } else {
      if (!roll(currency === 'OrbofAlchemy' ? resetAffixes(current) : current, currency)) return result('invalid');
      attempts++;
    }
    if (hit()) return result('hit');
  }
  return result('cap');
}

type Result = ReturnType<typeof runAutoRoll>;

export function autoRollSummary({ attempts, reason }: Result, cost: number) {
  const ex = `${Number(cost.toFixed(2))} Ex`;
  if (reason === 'hit') return {
    en: `Hit in ${attempts} attempt${attempts === 1 ? '' : 's'} (${ex})`,
    zh: `尝试 ${attempts} 次命中（${ex}）`, zhTw: `嘗試 ${attempts} 次命中（${ex}）`,
  };
  if (reason === 'cap') return {
    en: `Stopped at cap ${attempts} without hit (${ex})`,
    zh: `已达上限 ${attempts} 次，未命中（${ex}）`, zhTw: `已達上限 ${attempts} 次，未命中（${ex}）`,
  };
  return {
    en: `Stopped after ${attempts} attempts. Currency no longer valid (${ex})`,
    zh: `尝试 ${attempts} 次后停止，通货不可用（${ex}）`, zhTw: `嘗試 ${attempts} 次後停止，通貨不可用（${ex}）`,
  };
}

interface Props {
  locale: Locale;
  item: CraftingItemState;
  ctx: CraftDataContext;
  prices: CraftPriceTable;
  targets: PinnedTarget[];
  activeOmenIds: string[];
  inspectOnly: boolean;
  onRemove(target: PinnedTarget): void;
  onFinish(result: Result, log: ReturnType<typeof autoRollSummary>): void;
}

export function CraftAutoRollBar({ locale, item, ctx, prices, targets, activeOmenIds, inspectOnly, onRemove, onFinish }: Props) {
  const [selected, setSelected] = useState<Currency>('OrbofTransmutation');
  const [mode, setMode] = useState<Match>('any');
  const [cap, setCap] = useState<typeof CAPS[number]>(10);
  const [useOmens, setUseOmens] = useState(false);
  const omens = useOmens ? activeOmenIds : [];
  const choices = targets.length ? CURRENCIES.filter(id => eligible(item, id, omens, ctx)) : [];
  const currency = choices.includes(selected) ? selected : choices[0];
  const alreadyHit = matchesTargets(item, targets, mode);
  const currencyLabel = (id: Currency) => {
    const name = getCraftMaterialLabel(id, ctx, locale);
    if (id.endsWith('ChaosOrb')) return name;
    const reset = uiText(locale, '重置', 'Reset', '重置');
    if (id === 'OrbofAlchemy') return `${name} + ${reset}`;
    const augment = getCraftMaterialLabel(id.replace('Transmutation', 'Augmentation'), ctx, locale);
    return `${name} + ${augment} + ${reset}`;
  };
  const title = uiText(locale, '自动重掷', 'Auto-Roll', '自動重擲');
  const run = () => {
    if (!currency || inspectOnly || alreadyHit) return;
    const result = runAutoRoll({ item, ctx, targets, mode, currency, cap, omens });
    const cost = computeCraftConsumptionSummary(result.consumed, prices, ctx).totalEx;
    onFinish(useOmens ? result : { ...result, remaining: activeOmenIds }, autoRollSummary(result, cost));
  };
  return (
    <details open={targets.length > 0} className="rounded border border-amber-400/25 bg-amber-500/5 p-2 text-[11px] text-zinc-300">
      <summary className="cursor-pointer font-semibold text-amber-200">
        {title} · {targets.length ? `★ ${targets.length}` : uiText(locale, '在词缀池点 ★ 选择目标', 'Pin a target with ★ in the mod pool', '在詞綴池點 ★ 選擇目標')}
      </summary>
      {targets.length > 0 && <div className="mt-2 space-y-2">
        <div className="flex flex-wrap gap-1">
          {targets.map(target => (
            <button type="button" key={JSON.stringify([target.side, target.group, target.modId])}
              className="min-w-0 max-w-full break-words rounded bg-white/5 px-1.5 py-1 text-left hover:bg-white/10"
              onClick={() => onRemove(target)}>
              {target.tierRank ? `T${target.tierRank}` : '★'} {formatModTemplateLines(target.representative, locale).join(' / ')} ×
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label={title} className="pob-input w-full min-w-0 rounded p-1" value={currency ?? ''}
            onChange={e => setSelected(e.target.value as Currency)}>
            {!currency && <option value="">{uiText(locale, '无可用通货', 'No eligible currency', '無可用通貨')}</option>}
            {choices.map(id => <option key={id} value={id}>{id.endsWith('Transmutation') ? getCraftMaterialLabel(id, ctx, locale) : currencyLabel(id)}</option>)}
          </select>
          {currency?.endsWith('Transmutation') && <span className="w-full break-words text-zinc-400">
            {currencyLabel(currency)}
          </span>}
          <select aria-label={uiText(locale, '命中条件', 'Hit condition', '命中條件')} className="pob-input rounded p-1" value={mode} onChange={e => setMode(e.target.value as Match)}>
            <option value="any">{uiText(locale, '任一命中', 'Any target', '任一命中')}</option>
            <option value="all">{uiText(locale, '全部命中', 'All targets', '全部命中')}</option>
          </select>
          <label>{uiText(locale, '上限', 'Cap', '上限')} <select className="pob-input rounded p-1" value={cap}
            onChange={e => setCap(Number(e.target.value) as typeof cap)}>
            {CAPS.map(n => <option key={n}>{n}</option>)}
          </select></label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={useOmens}
            onChange={e => setUseOmens(e.target.checked)} />
            {uiText(locale, '使用已启用预兆', 'Use active Omens', '使用已啟用預兆')}
          </label>
          <button type="button" data-testid="craft-autoroll-run-btn" disabled={!currency || alreadyHit || inspectOnly}
            className="rounded border border-amber-400/40 bg-amber-500/15 px-2 py-1 font-semibold text-amber-200 disabled:opacity-50"
            onClick={run}>
            {alreadyHit ? uiText(locale, '已命中', 'Already hit', '已命中') : title}
          </button>
        </div>
      </div>}
    </details>
  );
}
