import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { calculateBuild } from '@webpob/calc';
import type { Locale, ModCoverageEvidence, ModParseCoverage } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { CalculationCoveragePanel, coverageEvidencePage } from './CalculationCoveragePanel';

const entry = (index: number): ModCoverageEvidence => ({ category: 'custom', source: 'Original source', sourceId: `custom:${index}`, original: `Unknown ${index}`, canonical: `Unknown ${index}`, status: 'unknown', reason: 'parser-unsupported-not-exclusion-proof', occurrences: 1 });
const coverage: ModParseCoverage = { totalLines: 42, parsedLines: 0, unparsedMods: [], details: { entries: Array.from({ length: 42 }, (_, i) => entry(i)), omittedKnownEntries: 8, limitations: ['recognition-not-application', 'timeless-tattoo-radius-partial'] } };
const render = (locale: Locale, ready = true, supplied = coverage) => renderToStaticMarkup(createElement(CalculationCoveragePanel, { locale, ready, coverage: supplied }));

describe('worker metadata coverage panel', () => {
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('hides stale metadata while not ready (%s)', locale => {
    const html = render(locale, false);
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain('Unknown 0');
    expect(html).not.toContain('42');
  });

  it('escapes all original/source/effective data and removes no evidence by rendering HTML', () => {
    const unsafe = '<img src=x onerror=alert(1)>';
    const supplied = { ...coverage, details: { ...coverage.details!, entries: [{ ...entry(0), original: unsafe, source: unsafe, canonical: unsafe, effective: unsafe }] } };
    const html = render('en', true, supplied);
    expect(html).not.toContain('<img');
    expect(html.match(/&lt;img/g)).toHaveLength(3);
    expect(html).toContain('Original text');
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('renders bounded evidence, honest copy and labeled controls (%s)', locale => {
    const html = render(locale);
    expect(html.match(/data-coverage-status=/g)).toHaveLength(20);
    expect(html).not.toContain('Unknown 20');
    expect(html).toContain('1 / 3');
    expect(html).toContain('disabled=""');
    expect(html).toContain('<select');
    expect(html).toContain('aria-live="polite"');
    expect(html).not.toContain('parser-unsupported-not-exclusion-proof');
    expect(html).toContain(locale === 'en' ? 'not proof' : locale === 'zh-CN' ? '不代表' : '不代表');
    expect(html).toContain(locale === 'en' ? 'Both games' : locale === 'zh-CN' ? '两代游戏' : '兩代遊戲');
  });

  it('pages through every record, filters all statuses and clamps after input replacement', () => {
    const entries = coverage.details!.entries;
    const pages = [0, 1, 2].flatMap(page => coverageEvidencePage(entries, 'all', page).entries);
    expect(pages).toEqual(entries);
    expect(coverageEvidencePage(entries, 'all', 999).page).toBe(2);
    expect(coverageEvidencePage(entries.slice(0, 1), 'all', 2).page).toBe(0);
    expect(coverageEvidencePage(entries, 'recognized', 0).total).toBe(0);
    expect(coverageEvidencePage([...entries, { ...entry(50), status: 'inactive' }], 'inactive', 1)).toMatchObject({ page: 0, total: 1 });
  });

  it('supports legacy results and absent detail without invented evidence', () => {
    const html = render('en', true, { totalLines: 4, parsedLines: 2, unparsedMods: [] });
    expect(html).toContain('Detailed evidence was not supplied');
    expect(html).toContain('2 / 4');
    expect(html).not.toContain('data-coverage-status');
    const absent = renderToStaticMarkup(createElement(CalculationCoveragePanel, { locale: 'en', ready: true, coverage: undefined }));
    expect(absent).toContain('Coverage evidence is unavailable');
  });

  it('displays PoE 2 markup labels without leaking raw keys in Chinese evidence', () => {
    const supplied = { ...coverage, details: { ...coverage.details!, entries: [{ ...entry(0), original: '[Life|生命]', source: '[NodeKey|天赋]' }] } };
    const html = render('zh-CN', true, supplied);
    expect(html).toContain('生命');
    expect(html).toContain('天赋');
    expect(html).not.toContain('[Life|');
    expect(html).not.toContain('[NodeKey|');
  });

  it('labels generated and effective source text without pretending it is raw input', () => {
    const supplied = { ...coverage, details: { ...coverage.details!, entries: [{ ...entry(0), textOrigin: 'generated' as const }, { ...entry(1), textOrigin: 'effective' as const }] } };
    const html = render('en', true, supplied);
    expect(html).toContain('Generated text: Unknown 0');
    expect(html).toContain('Effective source text: Unknown 1');
    expect(html).not.toContain('Original text: Unknown');
  });

  it.each([
    ['en', 'Tribute threshold unmet', 'Tribute threshold met, outside simulation', 'checks its Tribute threshold',
      'Thorns retaliation chance against non-melee hits', 'Remnant collection radius', 'Passive Charm charge regeneration per second'],
    ['zh-CN', '未达到贡品门槛', '已达到贡品门槛，未纳入模拟', '检查贡品门槛',
      '荆棘对非近战击中的反击几率', '残片收集范围', '咒符每秒自动获得的充能'],
    ['zh-TW', '未達貢禮門檻', '已達貢禮門檻，未納入模擬', '檢查貢禮門檻',
      '荊棘對非近戰擊中的反擊機率', '痕跡獲取範圍', '護符每秒自動獲得的充能'],
  ] as const)('explains the three recognized utilities above and below their Tribute thresholds in %s',
    (locale, unmetLabel, metLabel, thresholdCopy, thorns, remnants, charms) => {
      const utilities = [
        ['unmodeled-non-melee-thorns-retaliation', '25% chance for Thorns to Retaliate against Non-Melee Hits', 200, thorns],
        ['unmodeled-remnant-collection-range', 'Remnants can be collected from 80% further away', 100, remnants],
        ['unmodeled-charm-charge-regeneration', 'Charms gain 1 charges per Second', 200, charms],
      ] as const;
      for (const tribute of [99, 100, 199, 200]) {
        const build = createEmptyBuild('poe2');
        build.config.customMods = [`+${tribute} to Tribute`, ...utilities.map(([, line, threshold]) =>
          `${line} if you have at least ${threshold} Tribute`)].join('\n');
        const calculated = calculateBuild(build).coverage!;
        for (const [reason, , threshold, mechanic] of utilities) {
          const evidence = calculated.details!.entries.find(record => record.reason === reason);
          const met = tribute >= threshold;
          expect(evidence, `${reason} at ${tribute} Tribute`).toMatchObject({
            status: met ? 'ignored' : 'inactive', parserStatus: 'matched',
          });
          const html = render(locale, true, {
            ...calculated, details: { ...calculated.details!, entries: [evidence!] },
          });
          expect(html).toContain(`data-coverage-status="${met ? 'ignored' : 'inactive'}"`);
          expect(html).toContain(`${met ? metLabel : unmetLabel} · ×1`);
          expect(html).toContain(thresholdCopy);
          expect(html).toContain(mechanic);
          expect(html).toContain('DPS');
          expect(html).toContain('EHP');
          expect(html).not.toMatch(/Parser ignored|A detailed explanation for this record is unavailable/);
        }
      }
    });
});
