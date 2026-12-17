import { getWeaponSetRomanLabel, type Locale, type TreePaintMode, type WeaponSetId } from '@webpob/core';
import { t } from '@webpob/i18n';
import type { Poe2PassivePointSummary } from '../../utils/poe2/poe2PassivePoints';

export type Poe2TreePaintMode = TreePaintMode;
export type Poe2PassivePointsBarVariant = 'desktop' | 'mobile-strip' | 'mobile-drawer';

export interface Poe2PassivePointsBarProps {
  variant: Poe2PassivePointsBarVariant;
  locale: Locale;
  summary: Poe2PassivePointSummary;
  paintMode: Poe2TreePaintMode;
  onSelectPaintMode: (mode: Poe2TreePaintMode) => void;
  showAscendancyBadge?: boolean;
  onFocusAscendancy?: () => void;
}

const OVER_CAP_PILL_CLASS = 'bg-rose-500/25 text-rose-200 border-rose-500/60';

function romanWeaponSet(set: WeaponSetId): 'I' | 'II' | 'III' {
  return getWeaponSetRomanLabel(set);
}

export function formatPoe2PassivePointsTooltip(summary: Poe2PassivePointSummary, locale: Locale): string {
  const maxWeaponSetUsed = Math.max(summary.weaponSet1Used, summary.weaponSet2Used, summary.weaponSet3Used);
  const lines: string[] = [];
  const showSet3 = summary.hasThirdWeaponSet || summary.weaponSet3Used > 0;

  if (locale === 'zh-CN') {
    lines.push(
      `通用天赋：${summary.normalUsed}/${summary.totalBudget}（共享 ${summary.sharedUsed} + 武器组较大值 ${maxWeaponSetUsed}）`,
    );
    const martyrPart =
      summary.martyrPoints > 0 ? ` + 殉道者 ${summary.martyrPoints}` : '';
    const extraPassivePart =
      summary.extraPassivePoints > 0 ? ` + 升华额外 ${summary.extraPassivePoints}` : '';
    lines.push(
      `可用构成（Lv.${summary.level}）：等级 ${summary.levelPoints} + 剧情任务 ${summary.questPoints}${martyrPart}${extraPassivePart}｜满级上限 ${summary.maxEndgameTotal}｜所需等级 Lv.${summary.requiredLevel}`,
    );
    const extraWsPart =
      summary.extraWeaponSetPoints > 0 ? `（含升华额外 +${summary.extraWeaponSetPoints}）` : '';
    lines.push(
      `武器组：武器组 I ${summary.weaponSet1Used}/${summary.weaponSetBudget}｜武器组 II ${summary.weaponSet2Used}/${summary.weaponSetBudget}${showSet3 ? `｜武器组 III ${summary.weaponSet3Used}/${summary.weaponSetBudget}` : ''}${extraWsPart}`,
    );
    lines.push(`升华天赋：${summary.ascendancyUsed}/${summary.ascendancyBudget}`);

    for (const spare of summary.spareWeaponSets.filter(entry => entry.count > 0)) {
      lines.push(
        `武器组 ${romanWeaponSet(spare.set)} 尚有 ${spare.count} 点可免费分配`,
      );
    }
    if (summary.isNormalOverCap) {
      lines.push(
        `警告：通用天赋超出上限 ${summary.normalUsed - summary.totalBudget} 点（${summary.normalUsed}/${summary.totalBudget}）`,
      );
    }
    if (summary.isWeaponSet1OverCap) {
      lines.push(
        `警告：武器组 I 超出上限 ${summary.weaponSet1Used - summary.weaponSetBudget} 点（${summary.weaponSet1Used}/${summary.weaponSetBudget}）`,
      );
    }
    if (summary.isWeaponSet2OverCap) {
      lines.push(
        `警告：武器组 II 超出上限 ${summary.weaponSet2Used - summary.weaponSetBudget} 点（${summary.weaponSet2Used}/${summary.weaponSetBudget}）`,
      );
    }
    if (showSet3 && summary.isWeaponSet3OverCap) {
      lines.push(
        `警告：武器组 III 超出上限 ${summary.weaponSet3Used - summary.weaponSetBudget} 点（${summary.weaponSet3Used}/${summary.weaponSetBudget}）`,
      );
    }
    if (summary.isAscendancyOverCap) {
      lines.push(
        `警告：升华天赋超出上限 ${summary.ascendancyUsed - summary.ascendancyBudget} 点（${summary.ascendancyUsed}/${summary.ascendancyBudget}）`,
      );
    }
  } else if (locale === 'zh-TW') {
    lines.push(
      `共用天賦：${summary.normalUsed}/${summary.totalBudget}（共享 ${summary.sharedUsed} + 武器組較大值 ${maxWeaponSetUsed}）`,
    );
    const martyrPart =
      summary.martyrPoints > 0 ? ` + 殉道者 ${summary.martyrPoints}` : '';
    const extraPassivePart =
      summary.extraPassivePoints > 0 ? ` + 昇華額外 ${summary.extraPassivePoints}` : '';
    lines.push(
      `可用構成（Lv.${summary.level}）：等級 ${summary.levelPoints} + 劇情任務 ${summary.questPoints}${martyrPart}${extraPassivePart}｜滿級上限 ${summary.maxEndgameTotal}｜需求等級 Lv.${summary.requiredLevel}`,
    );
    const extraWsPart =
      summary.extraWeaponSetPoints > 0 ? `（含昇華額外 +${summary.extraWeaponSetPoints}）` : '';
    lines.push(
      `武器組：武器組 I ${summary.weaponSet1Used}/${summary.weaponSetBudget}｜武器組 II ${summary.weaponSet2Used}/${summary.weaponSetBudget}${showSet3 ? `｜武器組 III ${summary.weaponSet3Used}/${summary.weaponSetBudget}` : ''}${extraWsPart}`,
    );
    lines.push(`昇華天賦：${summary.ascendancyUsed}/${summary.ascendancyBudget}`);

    for (const spare of summary.spareWeaponSets.filter(entry => entry.count > 0)) {
      lines.push(
        `武器組 ${romanWeaponSet(spare.set)} 尚有 ${spare.count} 點可免費配置`,
      );
    }
    if (summary.isNormalOverCap) {
      lines.push(
        `警告：共用天賦超出上限 ${summary.normalUsed - summary.totalBudget} 點（${summary.normalUsed}/${summary.totalBudget}）`,
      );
    }
    if (summary.isWeaponSet1OverCap) {
      lines.push(
        `警告：武器組 I 超出上限 ${summary.weaponSet1Used - summary.weaponSetBudget} 點（${summary.weaponSet1Used}/${summary.weaponSetBudget}）`,
      );
    }
    if (summary.isWeaponSet2OverCap) {
      lines.push(
        `警告：武器組 II 超出上限 ${summary.weaponSet2Used - summary.weaponSetBudget} 點（${summary.weaponSet2Used}/${summary.weaponSetBudget}）`,
      );
    }
    if (showSet3 && summary.isWeaponSet3OverCap) {
      lines.push(
        `警告：武器組 III 超出上限 ${summary.weaponSet3Used - summary.weaponSetBudget} 點（${summary.weaponSet3Used}/${summary.weaponSetBudget}）`,
      );
    }
    if (summary.isAscendancyOverCap) {
      lines.push(
        `警告：昇華天賦超出上限 ${summary.ascendancyUsed - summary.ascendancyBudget} 點（${summary.ascendancyUsed}/${summary.ascendancyBudget}）`,
      );
    }
  } else {
    lines.push(
      `Normal Passives: ${summary.normalUsed}/${summary.totalBudget} (Shared ${summary.sharedUsed} + max(Set I, Set II${showSet3 ? ', Set III' : ''}) ${maxWeaponSetUsed})`,
    );
    const martyrPart =
      summary.martyrPoints > 0 ? ` + Martyr ${summary.martyrPoints}` : '';
    const extraPassivePart =
      summary.extraPassivePoints > 0 ? ` + Ascendancy ${summary.extraPassivePoints}` : '';
    lines.push(
      `Budget (Lv.${summary.level}): Level ${summary.levelPoints} + Quest ${summary.questPoints}${martyrPart}${extraPassivePart} | Lv.100 Cap ${summary.maxEndgameTotal} | Required Lv.${summary.requiredLevel}`,
    );
    const extraWsPart =
      summary.extraWeaponSetPoints > 0 ? ` (+${summary.extraWeaponSetPoints} Ascendancy)` : '';
    lines.push(
      `Weapon Sets: Set I ${summary.weaponSet1Used}/${summary.weaponSetBudget} | Set II ${summary.weaponSet2Used}/${summary.weaponSetBudget}${showSet3 ? ` | Weapon Set III ${summary.weaponSet3Used}/${summary.weaponSetBudget}` : ''}${extraWsPart}`,
    );
    lines.push(`Ascendancy: ${summary.ascendancyUsed}/${summary.ascendancyBudget}`);

    for (const spare of summary.spareWeaponSets.filter(entry => entry.count > 0)) {
      lines.push(
        `Weapon Set ${romanWeaponSet(spare.set)} has ${spare.count} free spare point${spare.count === 1 ? '' : 's'} available`,
      );
    }
    if (summary.isNormalOverCap) {
      lines.push(
        `Warning: Over normal passive cap by ${summary.normalUsed - summary.totalBudget} (${summary.normalUsed}/${summary.totalBudget})`,
      );
    }
    if (summary.isWeaponSet1OverCap) {
      lines.push(
        `Warning: Over Weapon Set I cap by ${summary.weaponSet1Used - summary.weaponSetBudget} (${summary.weaponSet1Used}/${summary.weaponSetBudget})`,
      );
    }
    if (summary.isWeaponSet2OverCap) {
      lines.push(
        `Warning: Over Weapon Set II cap by ${summary.weaponSet2Used - summary.weaponSetBudget} (${summary.weaponSet2Used}/${summary.weaponSetBudget})`,
      );
    }
    if (showSet3 && summary.isWeaponSet3OverCap) {
      lines.push(
        `Warning: Over Weapon Set III cap by ${summary.weaponSet3Used - summary.weaponSetBudget} (${summary.weaponSet3Used}/${summary.weaponSetBudget})`,
      );
    }
    if (summary.isAscendancyOverCap) {
      lines.push(
        `Warning: Over Ascendancy cap by ${summary.ascendancyUsed - summary.ascendancyBudget} (${summary.ascendancyUsed}/${summary.ascendancyBudget})`,
      );
    }
  }

  lines.push(t(locale, 'tree.pointsShortcutHint'));
  return lines.join('\n');
}

function pillToneClass(
  mode: Poe2TreePaintMode,
  active: boolean,
  overCap: boolean,
  drawerIdleBg: boolean,
): string {
  if (overCap) {
    return `${OVER_CAP_PILL_CLASS}${active ? ' ring-1 ring-rose-300/60 font-semibold' : ' hover:bg-rose-500/30'}`;
  }
  if (active) {
    if (mode === 'shared') return 'bg-amber-500/25 text-amber-200 border-amber-500/40';
    if (mode === 'set1') return 'bg-cyan-500/25 text-cyan-200 border-cyan-400/40';
    if (mode === 'set3') return 'bg-emerald-500/25 text-emerald-200 border-emerald-400/40';
    return 'bg-fuchsia-500/25 text-fuchsia-200 border-fuchsia-400/40';
  }
  const idleBase = drawerIdleBg ? 'bg-[#141824] text-zinc-300 border-transparent' : 'text-zinc-300 border-transparent';
  if (mode === 'set1') return `${idleBase} hover:bg-[#1a2033] hover:text-cyan-200`;
  if (mode === 'set3') return `${idleBase} hover:bg-[#1a2033] hover:text-emerald-200`;
  if (mode === 'set2') return `${idleBase} hover:bg-[#1a2033] hover:text-fuchsia-200`;
  return `${idleBase} hover:bg-[#1a2033] hover:text-amber-100`;
}

export function Poe2PassivePointsBar({
  variant,
  locale,
  summary,
  paintMode,
  onSelectPaintMode,
  showAscendancyBadge = false,
  onFocusAscendancy,
}: Poe2PassivePointsBarProps) {
  const tooltip = formatPoe2PassivePointsTooltip(summary, locale);
  const sharedLabel = t(locale, 'tree.pointsSharedShort');
  const set1Label = t(locale, 'tree.pointsSet1Short');
  const set2Label = t(locale, 'tree.pointsSet2Short');
  const set3Label = t(locale, 'tree.pointsSet3Short');
  const set3Prefix = variant === 'desktop' ? 'poe2' : variant === 'mobile-strip' ? 'poe2-mobile-strip' : 'poe2-mobile-drawer';
  const ascLabel = t(locale, 'tree.pointsAscShort');

  const prefix =
    variant === 'desktop'
      ? 'poe2'
      : variant === 'mobile-strip'
        ? 'mobile-poe2'
        : 'mobile-drawer-poe2';

  const groupTestId =
    variant === 'desktop'
      ? 'poe2-passive-points-bar'
      : variant === 'mobile-strip'
        ? 'mobile-poe2-passive-points-bar'
        : 'mobile-drawer-poe2-passive-points-bar';

  const hasPointsOverCap =
    summary.isNormalOverCap || summary.isWeaponSet1OverCap || summary.isWeaponSet2OverCap || summary.isWeaponSet3OverCap;
  const hasStripOverCap = hasPointsOverCap || summary.isAscendancyOverCap;

  const isMobileStrip = variant === 'mobile-strip';
  const isMobileDrawer = variant === 'mobile-drawer';

  const containerClass = isMobileStrip
    ? `pointer-events-auto flex items-center gap-1 max-w-full overflow-x-auto rounded-md bg-[#11141e]/95 border p-0.5 shadow-lg text-[10px] leading-none ${
        hasStripOverCap ? 'border-rose-500/50' : 'border-[#2a3147]'
      }`
    : isMobileDrawer
      ? 'flex flex-wrap items-center gap-1'
      : `pointer-events-auto inline-flex max-w-full items-center gap-0.5 rounded-md bg-[#11141e]/95 border p-0.5 shadow-lg text-[11px] leading-none whitespace-nowrap ${
          hasPointsOverCap ? 'border-rose-500/50' : 'border-[#2a3147]'
        }`;

  const buttonBaseClass = isMobileStrip
    ? 'inline-flex items-center gap-1 px-1.5 py-1 rounded border text-[10px] font-medium tabular-nums whitespace-nowrap shrink-0 cursor-pointer transition'
    : 'inline-flex items-center gap-1 px-1.5 py-1 rounded border text-[11px] font-medium tabular-nums whitespace-nowrap shrink-0 cursor-pointer transition';

  const shouldRenderAscBadge = isMobileStrip && (showAscendancyBadge || summary.ascendancyUsed > 0);
  const ascBadgeClass = `inline-flex items-center gap-0.5 px-1.5 py-1 rounded border text-[10px] font-medium tabular-nums whitespace-nowrap shrink-0 ${
    summary.isAscendancyOverCap
      ? OVER_CAP_PILL_CLASS
      : 'bg-amber-500/15 text-amber-200 border-amber-500/40'
  }`;

  return (
    <div
      data-testid={groupTestId}
      role="group"
      aria-label={t(locale, 'tree.pointsGroupLabel')}
      title={tooltip}
      className={containerClass}
    >
      <button
        type="button"
        data-testid={`${prefix}-points-normal`}
        aria-pressed={paintMode === 'shared'}
        title={tooltip}
        onClick={() => onSelectPaintMode('shared')}
        className={`${buttonBaseClass} ${pillToneClass('shared', paintMode === 'shared', summary.isNormalOverCap, isMobileDrawer)}`}
      >
        <span>{sharedLabel}</span>
        <span className="font-mono tabular-nums">
          {summary.normalUsed}/{summary.totalBudget}
        </span>
      </button>

      <button
        type="button"
        data-testid={`${prefix}-points-set1`}
        aria-pressed={paintMode === 'set1'}
        title={tooltip}
        onClick={() => onSelectPaintMode('set1')}
        className={`${buttonBaseClass} ${pillToneClass('set1', paintMode === 'set1', summary.isWeaponSet1OverCap, isMobileDrawer)}`}
      >
        <span>{set1Label}</span>
        <span className="font-mono tabular-nums">
          {summary.weaponSet1Used}/{summary.weaponSetBudget}
        </span>
      </button>

      <button
        type="button"
        data-testid={`${prefix}-points-set2`}
        aria-pressed={paintMode === 'set2'}
        title={tooltip}
        onClick={() => onSelectPaintMode('set2')}
        className={`${buttonBaseClass} ${pillToneClass('set2', paintMode === 'set2', summary.isWeaponSet2OverCap, isMobileDrawer)}`}
      >
        <span>{set2Label}</span>
        <span className="font-mono tabular-nums">
          {summary.weaponSet2Used}/{summary.weaponSetBudget}
        </span>
      </button>

      {(summary.hasThirdWeaponSet || summary.weaponSet3Used > 0 || paintMode === 'set3') && (
        <button
          type="button"
          data-testid={`${set3Prefix}-points-set3`}
          aria-pressed={paintMode === 'set3'}
          title={tooltip}
          onClick={() => onSelectPaintMode('set3')}
          className={`${buttonBaseClass} ${pillToneClass('set3', paintMode === 'set3', summary.isWeaponSet3OverCap, isMobileDrawer)}`}
        >
          <span>{set3Label}</span>
          <span className="font-mono tabular-nums">
            {summary.weaponSet3Used}/{summary.weaponSetBudget}
          </span>
        </button>
      )}

      {shouldRenderAscBadge &&
        (onFocusAscendancy ? (
          <button
            type="button"
            data-testid="mobile-poe2-points-ascendancy"
            title={tooltip}
            onClick={onFocusAscendancy}
            className={`${ascBadgeClass} cursor-pointer hover:brightness-110 transition`}
          >
            <span>{ascLabel}</span>
            <span className="font-mono tabular-nums">
              {summary.ascendancyUsed}/{summary.ascendancyBudget}
            </span>
          </button>
        ) : (
          <span data-testid="mobile-poe2-points-ascendancy" title={tooltip} className={ascBadgeClass}>
            <span>{ascLabel}</span>
            <span className="font-mono tabular-nums">
              {summary.ascendancyUsed}/{summary.ascendancyBudget}
            </span>
          </span>
        ))}
    </div>
  );
}
