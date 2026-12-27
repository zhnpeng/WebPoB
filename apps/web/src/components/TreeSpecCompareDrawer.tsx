import { useEffect, useMemo, useState } from 'react';
import type { Build, CalcOutput, Locale, TreeSpec } from '@webpob/core';
import { uiText } from '@webpob/i18n';
import { getDesktopTreeTopDrawerClass } from '../utils/passiveTreeLayout';
import { POE2_WEAPON_SET_PALETTE } from '../utils/poe2/weaponSetPalette';
import { formatTreeSpecTitle } from '../utils/buildDisplayLabels';
import { calculateBuildInWorker } from '../workers/calcWorkerClient';
import { verifiedOutputContext } from '../workers/calcContext';
import {
  buildBuildForTreeSpec,
  diffCalcOutputs,
  type CompareCategory,
  type StatCompareRow,
} from '../utils/treeSpecCompare';

const labels: Record<string, [string, string, string]> = {
  totalDps: ['综合伤害 / 秒', 'Combined DPS', '綜合傷害 / 秒'],
  hitDps: ['命中伤害 / 秒', 'Hit DPS', '命中傷害 / 秒'],
  averageHit: ['平均击中伤害', 'Average Hit', '平均擊中傷害'],
  critChance: ['暴击率', 'Critical Chance', '暴擊率'],
  critMultiplier: ['暴击伤害倍率', 'Critical Multiplier', '暴擊傷害倍率'],
  hitChance: ['命中率', 'Hit Chance', '命中率'],
  effectiveHitPool: ['有效生命池', 'Effective Hit Pool', '有效生命池'],
  life: ['生命', 'Life', '生命'],
  energyShield: ['能量护盾', 'Energy Shield', '能量護盾'],
  manaUnreserved: ['未保留魔力', 'Unreserved Mana', '未保留魔力'],
  mana: ['最大魔力', 'Maximum Mana', '最大魔力'],
  spirit: ['精魂', 'Spirit', '精魂'],
  spiritUnreserved: ['未保留精魂', 'Unreserved Spirit', '未保留精魂'],
  armour: ['护甲', 'Armour', '護甲'],
  evasion: ['闪避值', 'Evasion', '閃避值'],
  blockChance: ['格挡率', 'Block Chance', '格擋率'],
  spellBlockChance: ['法术格挡率', 'Spell Block', '法術格擋率'],
  spellSuppressionChance: ['法术压制率', 'Spell Suppression', '法術壓制率'],
  fireResist: ['火焰抗性', 'Fire Resistance', '火焰抗性'],
  coldResist: ['冰霜抗性', 'Cold Resistance', '冰霜抗性'],
  lightningResist: ['闪电抗性', 'Lightning Resistance', '閃電抗性'],
  chaosResist: ['混沌抗性', 'Chaos Resistance', '混沌抗性'],
  str: ['力量', 'Strength', '力量'],
  dex: ['敏捷', 'Dexterity', '敏捷'],
  int: ['智慧', 'Intelligence', '智慧'],
};
const groups: Array<[CompareCategory, string, string, string]> = [
  ['offence', '攻击', 'Offence', '攻擊'],
  ['defence', '防御', 'Defence', '防禦'],
  ['resists', '抗性', 'Resistances', '抗性'],
  ['attributes', '属性', 'Attributes', '屬性'],
];

function verifiedStats(output: CalcOutput, build: Build): boolean {
  return output.game === build.game && verifiedOutputContext(output, build) &&
    !output.warnings.some(({ code }) => /MISSING|UNAVAILABLE|FAILED|FALLBACK|INCOMPLETE/i.test(code));
}

export function TreeSpecCompareDrawer({
  build,
  baseline,
  calc,
  calcReady = true,
  dataLoading = false,
  calcError = null,
  locale,
  diff,
  open,
  onCollapse,
  onClose,
  onSwitch,
  treeRevision,
  hasCompactWarband = false,
}: {
  build: Build;
  baseline: TreeSpec;
  calc: CalcOutput;
  calcReady?: boolean;
  dataLoading?: boolean;
  calcError?: string | null;
  locale: Locale;
  treeRevision: number;
  hasCompactWarband?: boolean;
  diff: {
    added: Set<number>;
    removed: Set<number>;
    respecPoints: number;
    ws1ChangedCount: number;
    ws2ChangedCount: number;
    ws3ChangedCount: number;
  };
  open: boolean;
  onCollapse: () => void;
  onClose: () => void;
  onSwitch: () => void;
}) {
  // Canonical worker input excludes the active tree and inactive spec list. Node clicks
  // therefore reuse the exact same baseline calculation, including while collapsed.
  const input = buildBuildForTreeSpec(build, baseline);
  const key = JSON.stringify([input, locale, treeRevision]);
  const [result, setResult] = useState<{ key: string; calc: CalcOutput | 'unverified' | 'error' } | null>(null);
  useEffect(() => {
    let alive = true;
    void calculateBuildInWorker(input, locale)
      .then((value) => {
        if (alive) setResult({ key, calc: verifiedStats(value, input) ? value : 'unverified' });
      })
      .catch(() => {
        if (alive) setResult({ key, calc: 'error' });
      });
    return () => {
      alive = false;
    };
  }, [key, locale]);
  const text = (zh: string, en: string, tw: string) => uiText(locale, zh, en, tw);
  const comparison = useMemo(() => {
    if (calcError) return text(
      '当前构筑计算失败，暂时无法对比属性',
      'Active build calculation failed; stat comparison unavailable',
      '目前流派計算失敗，暫時無法對比屬性',
    );
    if (!calcReady || dataLoading) return text(
      '正在更新当前方案属性…', 'Updating active spec stats…', '正在更新目前方案屬性…',
    );
    if (result?.key !== key) return text('正在计算基准方案…', 'Calculating baseline…', '正在計算基準方案…');
    if (result.calc === 'error') return text(
      '计算失败，请重新选择基准方案',
      'Calculation failed. Select the baseline again.',
      '計算失敗，請重新選擇基準方案',
    );
    if (result.calc === 'unverified' || !verifiedStats(calc, build) ||
      calc.context?.dataRevision !== result.calc.context?.dataRevision) {
      return text(
        '基准或当前方案数据未完成校验，仅显示路线差异',
        'Baseline or active tree data could not be verified; showing route diff only',
        '基準或目前方案資料未完成校驗，僅顯示路線差異',
      );
    }
    return diffCalcOutputs(calc, result.calc, build.game);
  }, [calcError, calcReady, dataLoading, result, key, calc, build, locale]);
  if (!open) return null;
  return (
    <aside
      data-testid="tree-spec-compare-drawer"
      aria-label={text('方案属性对比', 'Tree Spec Comparison', '方案屬性對比')}
      className={`absolute ${getDesktopTreeTopDrawerClass({ mobileBottomDocked: true, hasCompactWarband })} z-30 w-[calc(100%-1rem)] sm:w-80 overflow-y-auto rounded-lg border border-emerald-700 bg-[#0e121c]/95 text-xs text-zinc-200 shadow-2xl`}
    >
      <div className="sticky top-0 bg-[#131826] p-3 border-b border-zinc-700">
        <div className="break-words font-semibold">
          {formatTreeSpecTitle(build.tree.title, locale)} {text('对比', 'vs', '對比')}{' '}
          {formatTreeSpecTitle(baseline.title, locale)}
        </div>
        <div className="flex flex-wrap gap-3 my-2">
          <span className="text-emerald-400">+{diff.added.size}</span>
          <span className="text-rose-400">−{diff.removed.size}</span>
          <span>{text(`需洗点 ${diff.respecPoints} 点`, `Respec: ${diff.respecPoints} pts`, `需洗點 ${diff.respecPoints} 點`)}</span>
        </div>
        {build.game === 'poe2' && (
          <div className="text-zinc-400 mb-2">
            {text('武器组 1 / 2 变更', 'Weapon Sets 1 / 2 Changes', '武器組 1 / 2 變更')}:{' '}
            <span className={POE2_WEAPON_SET_PALETTE.set1.diffTextClass}>{diff.ws1ChangedCount}</span> /{' '}
            <span className={POE2_WEAPON_SET_PALETTE.set2.diffTextClass}>{diff.ws2ChangedCount}</span>
            {(diff.ws3ChangedCount > 0 || (build.tree.weaponSet3NodeIds?.length ?? 0) > 0 || (baseline.weaponSet3NodeIds?.length ?? 0) > 0) && (
              <> · {text('武器组 III 变更', 'Weapon Set III Changes', '武器組 III 變更')}:{' '}
                <span className={POE2_WEAPON_SET_PALETTE.set3.diffTextClass}>{diff.ws3ChangedCount}</span>
              </>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-3 text-emerald-300">
          <button onClick={onSwitch}>{text('切回基准盘', 'Switch to Baseline', '切回基準盤')}</button>
          <button onClick={onClose}>{text('关闭对比', 'Close Comparison', '關閉對比')}</button>
          <button onClick={onCollapse}>{text('收起', 'Collapse', '收起')}</button>
        </div>
      </div>
      <div className="p-3 space-y-4" aria-live="polite">
        {typeof comparison === 'string' ? (
          <p className="text-zinc-400">{comparison}</p>
        ) : comparison.length === 0 ? (
          <p className="text-zinc-400">
            {text('两套方案属性完全一致', 'Both specs have identical stats', '兩套方案屬性完全一致')}
          </p>
        ) : (
          <TreeSpecCompareStats rows={comparison} locale={locale} />
        )}
      </div>
    </aside>
  );
}

export function TreeSpecCompareStats({ rows, locale }: { rows: StatCompareRow[]; locale: Locale }) {
  const text = (zh: string, en: string, tw: string) => uiText(locale, zh, en, tw);
  const number = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 2 });
  return groups.map(([category, zh, en, tw]) => {
    const groupRows = rows.filter((row) => row.category === category);
    return (
      groupRows.length > 0 && (
        <section key={category}>
          <h3 className="mb-2 text-zinc-400 font-semibold">{text(zh, en, tw)}</h3>
          {groupRows.map((row) => (
            <div key={row.id} className="py-2 border-t border-zinc-800">
              <div className="flex justify-between gap-2">
                <span>{text(...labels[row.id]!)}</span>
                <span
                  className={
                    row.delta > 0 === row.higherIsBetter
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }
                >
                  {row.delta > 0 ? '+' : ''}
                  {number(row.delta)}
                  {row.format === 'percent' ? text(' 个百分点', ' pp', ' 個百分點') : ''}
                  {row.deltaPct !== null
                    ? ` (${row.deltaPct > 0 ? '+' : ''}${number(row.deltaPct)}%)`
                    : ''}
                </span>
              </div>
              <div className="text-right text-zinc-500 mt-1">
                {number(row.baseline)} → {number(row.current)}
                {row.format === 'percent' ? '%' : ''}
              </div>
            </div>
          ))}
        </section>
      )
    );
  });
}
