import { useEffect, useMemo, useRef, useState } from 'react';
import type { Build, CalcOutput, Locale, TreeSpec } from '@webpob/core';
import { uiText } from '@webpob/i18n';
import { getDesktopTreeTopDrawerClass } from '../utils/passiveTreeLayout';
import { POE2_WEAPON_SET_PALETTE } from '../utils/poe2/weaponSetPalette';
import { formatTreeSpecTitle } from '../utils/buildDisplayLabels';
import { calculateBuildInWorker } from '../workers/calcWorkerClient';
import {
  buildBuildForTreeSpec,
  diffCalcOutputs,
  type CompareCategory,
} from '../utils/treeSpecCompare';

const labels: Record<string, [string, string]> = {
  totalDps: ['综合伤害 / 秒', 'Combined DPS'],
  hitDps: ['命中伤害 / 秒', 'Hit DPS'],
  averageHit: ['平均击中伤害', 'Average Hit'],
  critChance: ['暴击率', 'Critical Chance'],
  critMultiplier: ['暴击伤害倍率', 'Critical Multiplier'],
  hitChance: ['命中率', 'Hit Chance'],
  effectiveHitPool: ['有效生命池', 'Effective Hit Pool'],
  life: ['生命', 'Life'],
  energyShield: ['能量护盾', 'Energy Shield'],
  manaUnreserved: ['未保留魔力', 'Unreserved Mana'],
  mana: ['最大魔力', 'Maximum Mana'],
  spirit: ['精魂', 'Spirit'],
  spiritUnreserved: ['未保留精魂', 'Unreserved Spirit'],
  armour: ['护甲', 'Armour'],
  evasion: ['闪避值', 'Evasion'],
  blockChance: ['格挡率', 'Block Chance'],
  spellBlockChance: ['法术格挡率', 'Spell Block'],
  spellSuppressionChance: ['法术压制率', 'Spell Suppression'],
  fireResist: ['火焰抗性', 'Fire Resistance'],
  coldResist: ['冰霜抗性', 'Cold Resistance'],
  lightningResist: ['闪电抗性', 'Lightning Resistance'],
  chaosResist: ['混沌抗性', 'Chaos Resistance'],
  str: ['力量', 'Strength'],
  dex: ['敏捷', 'Dexterity'],
  int: ['智慧', 'Intelligence'],
};
const groups: Array<[CompareCategory, string, string]> = [
  ['offence', '攻击', 'Offence'],
  ['defence', '防御', 'Defence'],
  ['resists', '抗性', 'Resistances'],
  ['attributes', '属性', 'Attributes'],
];

export function TreeSpecCompareDrawer({
  build,
  baseline,
  calc,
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
  const latestInput = useRef(input);
  latestInput.current = input;
  const [result, setResult] = useState<{ key: string; calc?: CalcOutput; error?: boolean } | null>(
    null,
  );
  useEffect(() => {
    let alive = true;
    void calculateBuildInWorker(latestInput.current, locale)
      .then((value) => {
        if (alive) setResult({ key, calc: value });
      })
      .catch(() => {
        if (alive) setResult({ key, error: true });
      });
    return () => {
      alive = false;
    };
  }, [key, locale]);
  const rows = useMemo(
    () =>
      result?.key === key && result.calc ? diffCalcOutputs(calc, result.calc, build.game) : null,
    [result, key, calc, build.game],
  );
  const text = (zh: string, en: string) => uiText(locale, zh, en);
  const number = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 2 });
  if (!open) return null;
  return (
    <aside
      data-testid="tree-spec-compare-drawer"
      aria-label={text('方案属性对比', 'Tree Spec Comparison')}
      className={`absolute ${getDesktopTreeTopDrawerClass({ mobileBottomDocked: true, hasCompactWarband })} z-30 w-[calc(100%-1rem)] sm:w-80 overflow-y-auto rounded-lg border border-emerald-700 bg-[#0e121c]/95 text-xs text-zinc-200 shadow-2xl`}
    >
      <div className="sticky top-0 bg-[#131826] p-3 border-b border-zinc-700">
        <div className="break-words font-semibold">
          {formatTreeSpecTitle(build.tree.title, locale)} {text('对比', 'vs')}{' '}
          {formatTreeSpecTitle(baseline.title, locale)}
        </div>
        <div className="flex flex-wrap gap-3 my-2">
          <span className="text-emerald-400">+{diff.added.size}</span>
          <span className="text-rose-400">−{diff.removed.size}</span>
          <span>{text(`需洗点 ${diff.respecPoints} 点`, `Respec: ${diff.respecPoints} pts`)}</span>
        </div>
        {build.game === 'poe2' && (
          <div className="text-zinc-400 mb-2">
            {text('武器组 1 / 2 变更', 'Weapon Sets 1 / 2 Changes')}:{' '}
            <span className={POE2_WEAPON_SET_PALETTE.set1.diffTextClass}>{diff.ws1ChangedCount}</span> /{' '}
            <span className={POE2_WEAPON_SET_PALETTE.set2.diffTextClass}>{diff.ws2ChangedCount}</span>
            {(diff.ws3ChangedCount > 0 || (build.tree.weaponSet3NodeIds?.length ?? 0) > 0 || (baseline.weaponSet3NodeIds?.length ?? 0) > 0) && (
              <> · {locale === 'zh-TW' ? '武器組 III 變更' : text('武器组 III 变更', 'Weapon Set III Changes')}:{' '}
                <span className={POE2_WEAPON_SET_PALETTE.set3.diffTextClass}>{diff.ws3ChangedCount}</span>
              </>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-3 text-emerald-300">
          <button onClick={onSwitch}>{text('切回基准盘', 'Switch to Baseline')}</button>
          <button onClick={onClose}>{text('关闭对比', 'Close Comparison')}</button>
          <button onClick={onCollapse}>{text('收起', 'Collapse')}</button>
        </div>
      </div>
      <div className="p-3 space-y-4" aria-live="polite">
        {!rows ? (
          <p className="text-zinc-400">
            {result?.key === key && result.error
              ? text(
                  '计算失败，请重新选择基准方案',
                  'Calculation failed; select the baseline again',
                )
              : text('正在计算基准方案…', 'Calculating baseline…')}
          </p>
        ) : rows.length === 0 ? (
          <p className="text-zinc-400">
            {text('两套方案属性完全一致', 'Both specs have identical stats')}
          </p>
        ) : (
          groups.map(([category, zh, en]) => {
            const groupRows = rows.filter((row) => row.category === category);
            return (
              groupRows.length > 0 && (
                <section key={category}>
                  <h3 className="mb-2 text-zinc-400 font-semibold">{text(zh, en)}</h3>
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
                          {row.format === 'percent' ? text(' 个百分点', ' pp') : ''}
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
          })
        )}
      </div>
    </aside>
  );
}
