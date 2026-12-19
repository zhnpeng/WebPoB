import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { uiText } from '@webpob/i18n';
import {
  formatClusterNodeKindLabel,
  formatPassiveNodeKindLabel,
} from '../components/PassiveTreeCanvas';
import { resolveInspectorMetricTitle } from '../components/BuildInspector';
import { buildCompareBaseOptions, resolveCompareCanonicalBase } from '../components/ItemCompareModal';
import { metricLabel } from './buildExperience';

const __dirname = dirname(fileURLToPath(import.meta.url));
const readSrc = (relPath: string): string =>
  readFileSync(resolve(__dirname, '..', relPath), 'utf8');

describe('Core UI EN / zh-CN / zh-TW localization regressions (Track B)', () => {
  it('localizes passive node kinds and cluster node kinds without cross-locale leakage', () => {
    const kinds = ['small', 'notable', 'keystone', 'jewel', 'mastery', 'start', 'ascendancy'] as const;
    for (const kind of kinds) {
      const en = formatPassiveNodeKindLabel(kind, 'en');
      const cn = formatPassiveNodeKindLabel(kind, 'zh-CN');
      const tw = formatPassiveNodeKindLabel(kind, 'zh-TW');
      expect(en).not.toMatch(/[\u4e00-\u9fff]/);
      expect(cn).toMatch(/[\u4e00-\u9fff]/);
      expect(tw).toMatch(/[\u4e00-\u9fff]/);
      expect(cn).not.toBe(kind);
      expect(tw).not.toBe(kind);
    }

    expect(formatPassiveNodeKindLabel('keystone', 'zh-CN')).toBe('基石天赋');
    expect(formatPassiveNodeKindLabel('keystone', 'zh-TW')).toBe('關鍵天賦');
    expect(formatPassiveNodeKindLabel('jewel', 'zh-CN')).toBe('珠宝插槽');
    expect(formatPassiveNodeKindLabel('jewel', 'zh-TW')).toBe('珠寶插槽');

    const clusterKinds = ['small', 'notable', 'keystone', 'jewel'] as const;
    for (const kind of clusterKinds) {
      const en = formatClusterNodeKindLabel(kind, 'en');
      const cn = formatClusterNodeKindLabel(kind, 'zh-CN');
      const tw = formatClusterNodeKindLabel(kind, 'zh-TW');
      expect(en).not.toMatch(/[\u4e00-\u9fff]/);
      expect(cn).toMatch(/[\u4e00-\u9fff]/);
      expect(tw).toMatch(/[\u4e00-\u9fff]/);
      expect(cn).not.toContain('Cluster');
      expect(tw).not.toContain('Cluster');
    }
  });

  it('localizes BuildInspector fallback metric titles and aligns buildExperience energyShield zh-TW', () => {
    expect(metricLabel('energyShield', 'zh-CN')).toBe('最大能量护盾');
    expect(metricLabel('energyShield', 'zh-TW')).toBe('最大能量護盾');
    expect(metricLabel('energyShield', 'en')).toBe('Energy Shield');

    const extraMetrics: Array<[string, string, string, string]> = [
      ['Guard', '护卫', 'Guard', '防衛'],
      ['Nightguard', '夜卫', 'Nightguard', '夜衛'],
      ['ES Regen', '护盾每秒再生', 'ES Regen', '護盾每秒再生'],
      ['ES Recharge Rate', '护盾充能速率', 'ES Recharge Rate', '護盾充能速率'],
      ['ES Leech Rate', '护盾偷取速率', 'ES Leech Rate', '護盾偷取速率'],
    ];

    for (const [metric, expectedCn, expectedEn, expectedTw] of extraMetrics) {
      expect(resolveInspectorMetricTitle(metric, undefined, 'zh-CN')).toBe(expectedCn);
      expect(resolveInspectorMetricTitle(metric, undefined, 'en')).toBe(expectedEn);
      expect(resolveInspectorMetricTitle(metric, undefined, 'zh-TW')).toBe(expectedTw);
    }
  });

  it('auto-converts CalcsTab breakdown noteZh to Traditional Chinese when noteZhTw is absent', () => {
    const selectedRow: { note?: string; noteZh?: string; noteZhTw?: string } = {
      note: 'Calculated from base skill.',
      noteZh: '按基础技能数值计算。',
    };
    const renderedTw = uiText(
      'zh-TW',
      selectedRow.noteZh ?? selectedRow.note ?? '',
      selectedRow.note ?? selectedRow.noteZh ?? '',
      selectedRow.noteZhTw || undefined,
    );
    expect(renderedTw).toBe('按基礎技能數值計算。');
  });

  it('keeps PassiveTreeCanvas free of flipped subtitle args, mixed options, and raw English badges', () => {
    const src = readSrc('components/PassiveTreeCanvas.tsx');
    expect(src).not.toContain('uiText(locale, timelessAnn.newNameEn, timelessAnn.newNameZh)');
    expect(src).not.toContain('uiText(locale, selectedVariant.name.en, selectedVariant.name.zh)');
    expect(src).not.toContain('uiText(locale, node.name.en, node.name.zh)');
    expect(src).not.toContain('uiText(locale, hoveredClusterNode.name, hoveredClusterNode.nameZh)');
    expect(src).not.toContain('12% Lightning Damage (闪电伤害)');
    expect(src).not.toContain('`Cluster ${hoveredClusterNode.kind}`');
    expect(src).not.toContain('>{hoveredNode.kind}<');
    expect(src).not.toContain('>Jewel Socket</div>');
    expect(src).not.toContain('hoverPathNodeCount > 1 && `(+${hoverPathNodeCount} pts)`');
    expect(src).toContain('`(+${hoverPathNodeCount} 点)`');
    expect(src).toContain('`(+${hoverPathNodeCount} 點)`');
    expect(src).not.toContain('(+{perPt.toFixed(1)}%/pt)');
    expect(src).not.toContain('`${n.zh} (${n.en})`');
    expect(src).not.toContain('`${u.zh} (${u.en})`');
  });

  it('keeps NotesTab, ImportExportTab, BuildLibraryModal, and CalcsTab properly trilingual', () => {
    const notesSrc = readSrc('components/NotesTab.tsx');
    expect(notesSrc).not.toContain('const cn = isChineseLocale(locale)');
    expect(notesSrc).not.toContain('第一章 Act 1');
    expect(notesSrc).not.toContain('## 终局 Endgame');
    expect(notesSrc).not.toContain('(Normal / Cruel / Merciless / Eternal)');
    expect(notesSrc).toContain('new Date().toLocaleString(locale)');

    const importSrc = readSrc('components/ImportExportTab.tsx');
    expect(importSrc).not.toContain('Elementalist Arc (女巫元素使电弧)');
    expect(importSrc).not.toContain('Stormweaver Archmage Spark (魔巫大法师电球)');
    expect(importSrc).not.toContain('(get-passive-skills)');
    expect(importSrc).not.toContain('(get-items)');

    const libSrc = readSrc('components/BuildLibraryModal.tsx');
    expect(libSrc).not.toContain('(IndexedDB)');
    expect(libSrc).not.toContain('{rec.life.toLocaleString()} Life');
    expect(libSrc).not.toContain('{rec.energyShield.toLocaleString()} ES');
    expect(libSrc).toContain('formatSnapshotTime(rec.updatedAt, locale)');
    expect(libSrc).toContain('date.toLocaleString(locale)');

    const calcsSrc = readSrc('components/CalcsTab.tsx');
    expect(calcsSrc).not.toContain('selectedRow.noteZhTw ?? selectedRow.noteZh');
  });

  it('keeps SidebarStats, CommandPaletteModal, BuildCompare, App, TopBar, LabsModal, FeedbackModal, ConfigTab clean', () => {
    const sidebarSrc = readSrc('components/SidebarStats.tsx');
    expect(sidebarSrc).not.toContain('Life / ${fmtNum(defence.energyShield)} ES');
    expect(sidebarSrc).not.toContain('Fix in ${d.actionTab}');

    const paletteSrc = readSrc('components/CommandPaletteModal.tsx');
    expect(paletteSrc).not.toContain('Life / ${formatNumber(calc.defence.energyShield)} ES');
    expect(paletteSrc).not.toContain("labelZh: '实验功能 (Beta)'");
    expect(paletteSrc).toContain("keysZh: '鼠标滚轮'");
    expect(paletteSrc).toContain("keysZhTw: '滑鼠滾輪'");

    const compareSrc = readSrc('components/BuildCompare.tsx');
    expect(compareSrc).not.toContain('{record.name} · {record.game}');
    expect(compareSrc).not.toContain('{result.reference.name} · {result.reference.game}');

    const appSrc = readSrc('App.tsx');
    expect(appSrc).not.toContain('aria-label="Dismiss import error"');

    const topBarSrc = readSrc('components/TopBar.tsx');
    expect(topBarSrc).not.toContain('aria-label="Toggle language"');
    expect(topBarSrc).not.toContain('aria-label="Language switcher"');
    expect(topBarSrc).not.toContain('aria-label="Build Name"');
    expect(topBarSrc).not.toContain('aria-label="Undo"');
    expect(topBarSrc).not.toContain('aria-label="Redo"');
    expect(topBarSrc).not.toContain('实验功能 (Beta)');

    const labsSrc = readSrc('components/LabsModal.tsx');
    expect(labsSrc).not.toContain('实验功能 (Beta)');

    const feedbackSrc = readSrc('components/FeedbackModal.tsx');
    expect(feedbackSrc).not.toContain("uiText(locale, '反馈单号', 'Ticket ID', '回饋單號')}：");

    const configSrc = readSrc('components/ConfigTab.tsx');
    expect(configSrc).toContain('最大生命 +100\\n闪电伤害提高 30%\\n+25% 全域暴击伤害加成');
  });

  it('preserves canonical baseName in ItemCompareModal for duplicate or unlisted localized base names', () => {
    const bases = [
      { name: 'Convening Wand' },
      { name: 'Convoking Wand' },
      { name: 'Prophecy Wand' },
    ];
    // Duplicate CN localized bases get disambiguated options while non-colliding bases stay clean
    const opts = buildCompareBaseOptions(bases, 'zh-CN', 'poe1');
    const byName = Object.fromEntries(opts.map((o) => [o.name, o]));
    if (byName['Convening Wand']!.value !== byName['Convoking Wand']!.value) {
      expect(resolveCompareCanonicalBase(byName['Convoking Wand']!.value, undefined, bases, 'zh-CN', 'poe1')).toBe('Convoking Wand');
      expect(resolveCompareCanonicalBase(byName['Convening Wand']!.value, undefined, bases, 'zh-CN', 'poe1')).toBe('Convening Wand');
    }

    // Untouched equipped item with colliding or unlisted custom baseNameZh always preserves source.baseName
    const sourceColliding = { baseName: 'Convoking Wand', baseNameZh: '召集法杖' };
    expect(resolveCompareCanonicalBase('召集法杖', sourceColliding, bases, 'zh-CN', 'poe1')).toBe('Convoking Wand');

    const sourceUnlisted = { baseName: 'Legacy Custom Base', baseNameZh: '遗留自定义底材' };
    expect(resolveCompareCanonicalBase('遗留自定义底材', sourceUnlisted, bases, 'zh-CN', 'poe1')).toBe('Legacy Custom Base');

    // Selecting a disambiguated datalist option resolves cleanly to the chosen English base
    expect(resolveCompareCanonicalBase('召集法杖 [Convening Wand]', sourceColliding, bases, 'zh-CN', 'poe1')).toBe('Convening Wand');
  });
});
