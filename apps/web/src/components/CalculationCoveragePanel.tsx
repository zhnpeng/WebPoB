import { useState } from 'react';
import type { CalcOutput, Locale, ModCoverageEvidence } from '@webpob/core';
import { uiText } from '@webpob/i18n';

type Status = ModCoverageEvidence['status'];
const statuses: Status[] = ['unknown', 'recognized', 'context-limited', 'local', 'structured', 'special-route', 'inactive', 'ignored'];
const labels: Record<Status, [string, string]> = {
  unknown: ['解析器未识别', 'Parser unknown'],
  recognized: ['解析器已识别', 'Parser recognized'],
  'context-limited': ['上下文待确认', 'Context unverified'],
  local: ['局部属性路径', 'Local stat route'],
  structured: ['结构化天赋路径', 'Structured node route'],
  'special-route': ['专用处理路径', 'Dedicated route'],
  inactive: ['未启用的原始文本', 'Inactive original text'],
  ignored: ['解析器忽略', 'Parser ignored'],
};
const displayEvidence = (text: string) => text.replace(/\[(?:[^|\]]+\|)([^\]]+)\]/g, '$1');
const explanations: Record<string, [string, string]> = {
  'recognition-not-application': ['识别或路径标记不能证明词缀已影响结果，也不能证明机制完整或计算准确。未识别也不代表该效果必然未计入。', 'Recognition or a route marker does not prove application, full mechanic support, or calculation accuracy. Unknown text is not proof that an effect was excluded.'],
  'raw-effective-scope': ['记录区分源数据、有效文本及生成文本。仅在转换明确时关联原文与展开后的文本；扫描不能追踪所有缩放、条件及最终技能上下文。', 'Records distinguish source input, effective text, and generated text. Original and expanded text are linked only for known transformations; the scan cannot trace every scaling step, condition, or final skill context.'],
  'structured-node-not-line-proof': ['结构化天赋以节点映射处理，不能逐行确认描述与实际修饰符的对应关系。', 'Structured passives use node mappings; their descriptions are not verified line by line against applied modifiers.'],
  'tattoo-radius-partial': ['纹身、符文烙印及半径珠宝的完整转换不在逐行扫描范围内。', 'Complete tattoo, runegraft, and radius jewel transformations are outside line-by-line scan scope.'],
  'skills-config-actors-partial': ['技能宝石、配置开关、召唤物与其他角色路径未被完整逐行审计。统计为扫描记录，不是准确率。', 'Gems, configuration switches, minions, and other actor routes are not fully audited line by line. Counts describe scan records, not accuracy.'],
  'metadata-or-dedicated-route': ['可能是元数据或专用路径描述，扫描不确认其效果。', 'Metadata or a dedicated-route description; the scan does not verify its effect.'],
  'bonded-locked': ['当前扫描未满足羁绊解锁条件。', 'The scanned Bonded unlock condition is not met.'],
  'dedicated-route-unverified': ['可能经专用机制处理；未逐行确认应用。', 'May use a dedicated mechanic handler; application is not verified line by line.'],
  'parser-ignored': ['解析器返回忽略；不能据此断言仅为风味文本或未启用。', 'The parser returned ignored; this alone does not establish flavor text or inactivity.'],
  'parser-context-unverified': ['解析器识别了条件、标记或适用范围；此处未求值。', 'The parser recognized conditions, flags, or scope; these are not evaluated here.'],
  'parser-recognized': ['解析器识别了该文本；未确认其对结果的影响。', 'The parser recognized this text; its contribution to the result is not verified.'],
  'parser-unsupported-not-exclusion-proof': ['解析器未识别；其他处理路径可能仍适用。', 'The parser did not recognize this text; another route may still handle it.'],
  'tree-route-unverified': ['不在有效天赋定义列表中；具体转换或抑制原因未确认。', 'Absent from the effective passive definitions; the transformation or suppression reason is unverified.'],
  'overridden-base': ['该原始天赋已有覆盖数据；请查看覆盖后的文本。', 'This base passive has override data; review the replacement text.'],
  'local-resolution-not-line-proof': ['局部解析器将该行从全局列表移除；可能参与局部属性解析，未逐行证明数值贡献。', 'Local resolution removed this line from the global list; it may participate in local stats, without proof of its individual numeric contribution.'],
  'flask-off': ['此药剂开关未开启。', 'This flask is toggled off.'],
  'outside-selected-equipment': ['不在当前计算的装备列表中；可能属于另一武器组或特殊装备路径。', 'Outside the selected calculation equipment list; it may belong to another weapon set or a special equipment route.'],
  'rune-refresh-original': ['符文刷新前的原始文本；不能逐行对应刷新后的数值。', 'Original text before rune refresh; it cannot be mapped line by line to refreshed values.'],
};

/** Presentation helper shared by rendering and pagination regression tests. */
export function coverageEvidencePage(entries: ModCoverageEvidence[], filter: Status | 'all', requestedPage: number) {
  const filtered = filter === 'all' ? entries : entries.filter(entry => entry.status === filter);
  const pageCount = Math.max(1, Math.ceil(filtered.length / 20));
  const page = Math.min(Math.max(0, requestedPage), pageCount - 1);
  return { entries: filtered.slice(page * 20, (page + 1) * 20), page, pageCount, total: filtered.length };
}

/** Renders only supplied worker metadata. The caller supplies the coherent readiness guard. */
export function CalculationCoveragePanel({ coverage, ready, locale }: { coverage: CalcOutput['coverage']; ready: boolean; locale: Locale }) {
  const [filter, setFilter] = useState<Status | 'all'>('all');
  const [page, setPage] = useState(0);
  const t = (zh: string, en: string) => uiText(locale, zh, en);
  const explain = (code: string) => {
    const copy = explanations[code];
    return copy ? t(...copy) : t('此记录的详细解释暂不可用。', 'A detailed explanation for this record is unavailable.');
  };
  if (!ready) return <section aria-label={t('计算透明度', 'Calculation transparency')} aria-busy="true" data-testid="calculation-coverage-panel"><p>{t('计算或数据加载中，覆盖记录暂不可用。', 'Calculation or data loading is pending; coverage evidence is unavailable.')}</p></section>;
  if (!coverage) return <section data-testid="calculation-coverage-panel"><p>{t('当前结果没有覆盖记录。', 'Coverage evidence is unavailable for this result.')}</p></section>;
  const detail = coverage.details;
  const view = coverageEvidencePage(detail?.entries ?? [], filter, page);
  return <section data-testid="calculation-coverage-panel" className="min-w-0 space-y-3 rounded border border-white/10 p-3 text-sm" style={{ overflowWrap: 'anywhere' }} aria-label={t('计算透明度', 'Calculation transparency')}>
    <h3 className="font-semibold">{t('计算透明度', 'Calculation transparency')}</h3>
    <p>{t('兼容统计（解析或专用路径）', 'Legacy counts (parser or dedicated route)')}: {coverage.parsedLines} / {coverage.totalLines}</p>
    <p>{explain('recognition-not-application')}</p>
    <details><summary>{t('扫描范围与限制', 'Scan scope and limitations')}</summary><ul className="list-disc space-y-1 pl-5">{(detail?.limitations ?? ['raw-effective-scope', 'tattoo-radius-partial', 'skills-config-actors-partial']).map(code => <li key={code}>{explain(code)}</li>)}</ul></details>
    {!detail ? <p>{t('此结果未提供详细证据。', 'Detailed evidence was not supplied with this result.')}</p> : <>
      <label className="flex flex-wrap items-center gap-2">{t('记录状态', 'Evidence status')}
        <select className="max-w-full rounded border border-white/20 bg-zinc-900 p-1" value={filter} onChange={event => { setFilter(event.target.value as Status | 'all'); setPage(0); }}>
          <option value="all">{t('全部', 'All')} ({detail.entries.length})</option>
          {statuses.map(status => <option key={status} value={status}>{t(...labels[status])} ({detail.entries.filter(entry => entry.status === status).length})</option>)}
        </select>
      </label>
      {detail.omittedKnownEntries > 0 && <p>{t('为控制数据量，部分已知路径记录已省略；未识别记录全部保留。省略记录数', 'Some known-route records were omitted to limit payload size; all unknown records are retained. Omitted records')}: {detail.omittedKnownEntries}</p>}
      <p>{t('来源与扫描文本可能保留源数据的原文语言；有效文本和生成文本另有标注。', 'Sources and scan text may retain the source language; effective and generated text are labeled separately.')}</p>
      <ol className="space-y-3" start={view.page * 20 + 1}>{view.entries.map((entry, index) => <li key={`${entry.sourceId}:${index}`} className="min-w-0 rounded bg-white/5 p-2" data-coverage-status={entry.status}>
        <p className="font-medium">{t(...labels[entry.status])} · ×{entry.occurrences}</p>
        <p>{t('来源（原始数据）', 'Source (original data)')}: {displayEvidence(entry.source)} · {entry.sourceId}</p>
        <p>{entry.textOrigin === 'generated' ? t('生成文本', 'Generated text') : entry.textOrigin === 'effective' ? t('有效来源文本', 'Effective source text') : t('原始文本', 'Original text')}: {displayEvidence(entry.original)}</p>
        {entry.canonical !== entry.original && <p>{t('规范文本（英文）', 'Canonical text (English)')}: {displayEvidence(entry.canonical)}</p>}
        {entry.effective && <p>{t('有效扫描文本', 'Effective scan text')}: {displayEvidence(entry.effective)}</p>}
        <p>{explain(entry.reason)}</p>
      </li>)}</ol>
      {view.total === 0 && <p>{t('此筛选下没有记录。', 'No records match this filter.')}</p>}
      <nav aria-label={t('证据分页', 'Evidence pagination')} className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={view.page === 0} onClick={() => setPage(view.page - 1)}>{t('上一页', 'Previous')}</button>
        <span aria-live="polite">{view.page + 1} / {view.pageCount} · {view.total} {t('条记录', 'records')}</span>
        <button type="button" disabled={view.page + 1 === view.pageCount} onClick={() => setPage(view.page + 1)}>{t('下一页', 'Next')}</button>
      </nav>
    </>}
  </section>;
}
