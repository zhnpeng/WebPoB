import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Build, Locale, SkillGroup } from '@webpob/core';
import { hasOfficialGemsLoaded, loadOfficialGems, subscribeRegisteredGems } from '@webpob/data';
import { getSlotLabel, uiText } from '@webpob/i18n';
import { stripPoEMarkup } from '../utils/alliesWorkspace';
import { formatSkillGroupLabel } from '../utils/buildDisplayLabels';
import {
  canCopyReferenceSkillGroup, copyReferenceSkillGroupToBuild, needsSkillCopyCatalogLoad,
  pairSkillGroupsForCompare, type ComparedGem, type SkillComparison,
} from '../utils/compareItemsAndSkills';

interface Props {
  current: Build;
  effectiveReference: Build;
  locale: Locale;
  onTransformBuild: (updater: (cur: Build) => Build) => void;
}

const colors = { red: 'bg-red-400', blue: 'bg-sky-400', green: 'bg-emerald-400', white: 'bg-zinc-200' };

function Gem({ entry, locale }: { entry: ComparedGem; locale: Locale }) {
  const { gem, color, name } = entry;
  return <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
    <span className={'h-2 w-2 shrink-0 rounded-full ' + colors[color]} />
    <span className="min-w-0">{name}</span>
    <span className="font-mono text-[11px]">Lv.{gem.level} Q{gem.quality}%</span>
    {(gem.count ?? 1) !== 1 && <span>×{gem.count}</span>}
    {!gem.enabled && <span className="text-zinc-400">{uiText(locale, '禁用', 'Disabled', '停用')}</span>}
  </span>;
}

function groupTitle(build: Build, group: SkillGroup, locale: Locale) {
  return stripPoEMarkup(formatSkillGroupLabel(group.label, build.skills.indexOf(group) + 1, locale, { group, game: build.game }));
}

function GroupHeader({ build, group, locale, reference }: {
  build: Build; group?: SkillGroup; locale: Locale; reference?: boolean;
}) {
  if (!group) return null;
  return <div className="flex min-w-0 flex-wrap items-center gap-1.5">
    <span className="text-zinc-400">
      {reference ? uiText(locale, '参考', 'Reference', '參考') : uiText(locale, '当前', 'Current', '目前')}
    </span>
    <strong className="min-w-0 text-zinc-100">{groupTitle(build, group, locale)}</strong>
    {group.id === build.mainSkillGroupId && <span className="rounded bg-amber-400/10 px-1.5 text-amber-200">
      {uiText(locale, '主技能', 'Main skill')}
    </span>}
    {!group.enabled && <span className="text-rose-300">{uiText(locale, '禁用', 'Disabled', '停用')}</span>}
    {group.includeInFullDps && <span className="text-sky-300">{uiText(locale, '计入总 DPS', 'Full DPS', '計入總 DPS')}</span>}
    {group.slot && <span>{getSlotLabel(locale, group.slot)}</span>}
    {build.game === 'poe2' && !!group.weaponSets?.length &&
      <span>{uiText(locale, '武器组', 'Weapon sets', '武器組')} {group.weaponSets.join('/')}</span>}
  </div>;
}

function Changes({ diffs }: { diffs: string[] }) {
  return <>{diffs.map((text, i) =>
    <span key={i} className="rounded bg-amber-400/10 px-1.5 py-0.5 text-amber-200">{text}</span>)}</>;
}

function GroupCard({
  current, effectiveReference, locale, onTransformBuild, row, catalogState, onRetryCatalog,
}: Props & {
  row: SkillComparison;
  catalogState: 'idle' | 'loading' | 'failed';
  onRetryCatalog: () => void;
}) {
  const { curGroup, refGroup, gems, diffs, pendingCatalogVerification } = row;
  const check = refGroup && canCopyReferenceSkillGroup(current, effectiveReference, refGroup, locale);
  const ambiguous = Boolean(refGroup && needsSkillCopyCatalogLoad(current, effectiveReference, refGroup));
  const needsCatalog = ambiguous || Boolean(pendingCatalogVerification);
  const copyLabel = uiText(locale, '复制此技能组', 'Copy Skill Group', '複製此技能組');
  const retryLabel = uiText(locale, '重试加载宝石目录', 'Retry loading gem catalog', '重試載入寶石目錄');
  const loadCatalogLabel = uiText(locale, '加载完整宝石目录', 'Load full gem catalog', '載入完整寶石目錄');
  const statusReason = ambiguous && catalogState === 'failed'
    ? uiText(
      locale,
      '完整宝石目录加载失败，暂无法安全重映射此技能组的主技能选择。',
      'Failed to load the full gem catalog; active skill selection cannot be remapped safely yet.',
      '完整寶石目錄載入失敗，暫無法安全重映射此技能組的主技能選擇。',
    )
    : ambiguous && catalogState === 'loading'
      ? uiText(
        locale,
        '正在加载完整宝石目录以确认主技能选择…',
        'Loading full gem catalog to verify active skill selection…',
        '正在載入完整寶石目錄以確認主技能選擇…',
      )
      : check && !check.ok ? check.reason : undefined;
  function copy(group: SkillGroup) {
    onTransformBuild(cur => {
      const result = copyReferenceSkillGroupToBuild(cur, effectiveReference, group, locale);
      return result.ok ? result.nextBuild : cur;
    });
  }
  return <article className="min-w-0 space-y-2 rounded border border-[#343a50] bg-black/10 p-3">
    <div className="grid min-w-0 grid-cols-1 gap-2 lg:grid-cols-2">
      <GroupHeader build={current} group={curGroup} locale={locale} />
      <GroupHeader build={effectiveReference} group={refGroup} locale={locale} reference />
    </div>
    {!!diffs.length && <div className="flex flex-wrap gap-1"><Changes diffs={diffs} /></div>}
    <ul className="divide-y divide-white/5 border-y border-white/10">
      {gems.map(({ current: a, reference: b, status, diffs }, i) => {
        const entry = a ?? b!;
        const added = status === 'reference_only', removed = status === 'current_only';
        const tone = added ? 'text-emerald-300' : removed ? 'text-rose-300' : 'text-zinc-200';
        return <li key={i} className={'flex min-w-0 flex-wrap items-center gap-2 py-1.5 ' + tone}>
          <span className="font-mono">{added ? '+' : removed ? '-' : status === 'changed' ? 'Δ' : '='}</span>
          <Gem entry={entry} locale={locale} />
          <Changes diffs={diffs} />
        </li>;
      })}
    </ul>
    {refGroup && check && <div className="flex flex-wrap items-center gap-2">
      <button type="button" data-testid={'compare-skill-copy-' + refGroup.id} disabled={!check.ok}
        aria-label={copyLabel + ': ' + groupTitle(effectiveReference, refGroup, locale)}
        title={check.ok ? undefined : statusReason} onClick={() => copy(refGroup)}
        className="rounded border border-zinc-600 px-2 py-1.5 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50">
        {copyLabel}
      </button>
      {needsCatalog && catalogState === 'failed' && <button type="button"
        data-testid={'compare-skill-retry-catalog-' + refGroup.id}
        aria-label={retryLabel + ': ' + groupTitle(effectiveReference, refGroup, locale)}
        onClick={onRetryCatalog}
        className="rounded border border-amber-400/50 bg-amber-400/10 px-2 py-1.5 text-amber-200 hover:bg-amber-400/20">
        {retryLabel}
      </button>}
      {pendingCatalogVerification && !ambiguous && catalogState === 'idle' && <button type="button"
        data-testid={'compare-skill-load-catalog-' + refGroup.id}
        aria-label={loadCatalogLabel + ': ' + groupTitle(effectiveReference, refGroup, locale)}
        onClick={onRetryCatalog}
        className="rounded border border-amber-400/40 bg-amber-400/10 px-2 py-1.5 text-amber-200 hover:bg-amber-400/20">
        {loadCatalogLabel}
      </button>}
      {statusReason && <span className="text-amber-300">{statusReason}</span>}
    </div>}
  </article>;
}

export function CompareSkillsView(props: Props) {
  const { current, effectiveReference, locale } = props;
  const [diffOnly, setDiffOnly] = useState(false);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [loadStatus, setLoadStatus] = useState<{ game: Build['game']; state: 'loading' | 'failed' } | null>(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const curGame = current.game;
  const refGame = effectiveReference.game;
  const curCatalogReady = hasOfficialGemsLoaded(curGame);
  const refCatalogReady = hasOfficialGemsLoaded(refGame);
  useEffect(() => subscribeRegisteredGems(registeredGame => {
    if (!mountedRef.current) return;
    if (registeredGame === curGame || registeredGame === refGame) {
      if (hasOfficialGemsLoaded(registeredGame)) {
        setLoadStatus(prev => (prev?.game === registeredGame ? null : prev));
      }
      setCatalogRevision(rev => rev + 1);
    }
  }), [curGame, refGame]);

  const hasAmbiguousCopy = useMemo(
    () => !refCatalogReady &&
      effectiveReference.skills.some(group => needsSkillCopyCatalogLoad(current, effectiveReference, group)),
    [current, refGame, refCatalogReady, effectiveReference, catalogRevision],
  );
  const catalogState: 'idle' | 'loading' | 'failed' = !refCatalogReady && loadStatus?.game === refGame
    ? loadStatus.state
    : 'idle';

  const requestGemCatalog = useCallback((game: Build['game']) => {
    if (hasOfficialGemsLoaded(game)) {
      setLoadStatus(null);
      setCatalogRevision(rev => rev + 1);
      return;
    }
    const reqId = ++requestIdRef.current;
    setLoadStatus({ game, state: 'loading' });
    void loadOfficialGems(game, '/data').then(
      () => {
        if (!mountedRef.current || requestIdRef.current !== reqId) return;
        setLoadStatus(hasOfficialGemsLoaded(game) ? null : { game: game, state: 'failed' });
        setCatalogRevision(rev => rev + 1);
      },
      () => {
        if (!mountedRef.current || requestIdRef.current !== reqId) return;
        setLoadStatus(hasOfficialGemsLoaded(game) ? null : { game: game, state: 'failed' });
        setCatalogRevision(rev => rev + 1);
      },
    );
  }, []);

  useEffect(() => {
    if (!refCatalogReady && hasAmbiguousCopy && catalogState === 'idle') {
      requestGemCatalog(refGame);
    }
  }, [refGame, refCatalogReady, hasAmbiguousCopy, catalogState, requestGemCatalog]);

  const rows = useMemo(
    () => pairSkillGroupsForCompare(current, effectiveReference, locale),
    [current, effectiveReference, locale, curCatalogReady, refCatalogReady, catalogRevision],
  );
  const changed = rows.filter(row => row.different);
  const visible = diffOnly ? changed : rows;
  const sections = [
    ['paired', uiText(locale, '配对技能组', 'Paired Skill Groups', '配對技能組'), 'text-zinc-200'],
    ['reference_only', uiText(locale, '+ 仅参考构筑', '+ Reference only', '+ 僅參考構築'), 'text-emerald-300'],
    ['current_only', uiText(locale, '- 仅当前构筑', '- Current only', '- 僅目前構築'), 'text-rose-300'],
  ] as const;
  return <div data-testid="compare-skills-view" className="min-w-0 space-y-3 text-xs [overflow-wrap:anywhere]">
    <label className="flex flex-wrap items-center gap-1.5">
      <input data-testid="compare-skills-diff-only" type="checkbox" checked={diffOnly}
        onChange={e => setDiffOnly(e.target.checked)} />
      {uiText(locale, '仅显示差异技能组', 'Differences only', '僅顯示差異技能組')}
      <span className="rounded bg-white/10 px-1.5">{changed.length} / {rows.length}</span>
    </label>
    {!visible.length && <p className="text-zinc-400">
      {uiText(locale, '没有可显示的技能组', 'No skill groups to display', '沒有可顯示的技能組')}
    </p>}
    {sections.map(([status, title, tone]) => {
      const groups = visible.filter(group => group.status === status);
      return groups.length > 0 && <section key={status} className="min-w-0 space-y-2">
        <h4 className={'font-semibold ' + tone}>{title} · {groups.length}</h4>
        {groups.map(row => <GroupCard key={row.curGroup?.id ?? row.refGroup?.id}
          {...props} row={row} catalogState={catalogState} onRetryCatalog={() => requestGemCatalog(refGame)} />)}
      </section>;
    })}
  </div>;
}
