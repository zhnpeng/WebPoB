import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  applyLocaleOverlayToTree,
  createEmptyBuild,
  hydrateCompactTree,
  registerGemsData,
  registerLocaleOverlay,
  registerTreeData,
  type CompactGemsPayload,
  type CompactTreePayload,
  type LocaleOverlayPack,
} from '@webpob/data';
import { discoverGrantedSkills } from '@webpob/calc';
import { localizeText } from '@webpob/i18n';

function loadPublicJson<T>(file: string): T {
  return JSON.parse(
    fs.readFileSync(new URL(`../../../public/data/${file}`, import.meta.url), 'utf8'),
  ) as T;
}

describe('PoE 2 1.0 Ascendancy zh-CN / zh-TW localization completeness (Issue #19)', () => {
  const tree = hydrateCompactTree(loadPublicJson<CompactTreePayload>('poe2-tree-1_0.json'));
  const twOverlay = loadPublicJson<LocaleOverlayPack>('poe2-i18n-zh-TW.json');
  registerLocaleOverlay('poe2', 'zh-TW', twOverlay);
  applyLocaleOverlayToTree(tree);
  registerTreeData(tree);
  registerGemsData('poe2', loadPublicJson<CompactGemsPayload>('poe2-gems.json'));

  const ascNodes = Object.values(tree.nodes).filter((n) => Boolean(n.ascendancyId) && n.kind !== 'start');

  it('has zero raw English or markup leaks across all 260 PoE 2 1.0 ascendancy node names and stats in zh-CN and zh-TW', () => {
    expect(ascNodes.length).toBeGreaterThanOrEqual(260);
    const leaks: string[] = [];

    for (const node of ascNodes) {
      const zhName = localizeText(node.name, 'zh-CN');
      const twName = localizeText(node.name, 'zh-TW');
      if (!zhName || /[A-Za-z]{3,}/.test(zhName)) leaks.push(`zh-CN name #${node.id} (${node.ascendancyId}): ${zhName}`);
      if (!twName || /[A-Za-z]{3,}/.test(twName)) leaks.push(`zh-TW name #${node.id} (${node.ascendancyId}): ${twName}`);

      for (let i = 0; i < node.stats.length; i++) {
        const zhStat = node.statsZh?.[i] ?? '';
        const twStat = node.statsZhTw?.[i] ?? node.statsZh?.[i] ?? '';
        if (!zhStat || /[A-Za-z]{3,}/.test(zhStat) || /\[[^\]]*\|[^\]]*\]|<[^>]+>/.test(zhStat)) {
          leaks.push(`zh-CN stat #${node.id}[${i}] (${node.name.en}): ${zhStat || '(missing)'}`);
        }
        if (!twStat || /[A-Za-z]{3,}/.test(twStat) || /\[[^\]]*\|[^\]]*\]|<[^>]+>/.test(twStat)) {
          leaks.push(`zh-TW stat #${node.id}[${i}] (${node.name.en}): ${twStat || '(missing)'}`);
        }
      }

      for (const variant of node.variantEffects ?? []) {
        const vZh = localizeText(variant.name, 'zh-CN');
        const vTw = localizeText(variant.name, 'zh-TW');
        if (!vZh || /[A-Za-z]{3,}/.test(vZh)) leaks.push(`zh-CN variant #${variant.id}: ${vZh}`);
        if (!vTw || /[A-Za-z]{3,}/.test(vTw)) leaks.push(`zh-TW variant #${variant.id}: ${vTw}`);
        for (let i = 0; i < variant.stats.length; i++) {
          const vsZh = variant.statsZh?.[i] ?? '';
          const vsTw = variant.statsZhTw?.[i] ?? variant.statsZh?.[i] ?? '';
          if (!vsZh || /[A-Za-z]{3,}/.test(vsZh)) leaks.push(`zh-CN variant stat #${variant.id}[${i}]: ${vsZh}`);
          if (!vsTw || /[A-Za-z]{3,}/.test(vsTw)) leaks.push(`zh-TW variant stat #${variant.id}[${i}]: ${vsTw}`);
        }
      }
    }

    expect(leaks).toEqual([]);
  });

  it('localizes the exact Issue #19 Knight nodes (Lead the Crusade & Honourbound Valour/Glory stats) in zh-CN and zh-TW', () => {
    const crusade = tree.nodes[52121];
    expect(crusade?.name.en).toBe('Lead the Crusade');
    expect(localizeText(crusade!.name, 'zh-CN')).toBe('引领圣战');
    expect(localizeText(crusade!.name, 'zh-TW')).toBe('引領聖戰');

    const honourbound = tree.nodes[39210];
    expect(honourbound?.name.en).toBe('Honourbound');
    expect(localizeText(honourbound!.name, 'zh-CN')).toBe('誓守荣耀');
    expect(localizeText(honourbound!.name, 'zh-TW')).toBe('誓守榮耀');
    expect(honourbound!.statsZh).toEqual([
      '周围有稀有或传奇怪物时，每 2 秒获得 4 点英勇',
      '每消耗 10 点荣耀，获得 4 点英勇',
      '获得技能：荣耀之刃',
    ]);
    expect(honourbound!.statsZhTw).toEqual([
      '周圍有稀有或傳奇怪物時，每 2 秒獲得 4 點英勇',
      '每消耗 10 點榮耀，獲得 4 點英勇',
      '獲得技能：榮耀之刃',
    ]);
  });

  it('populates localized zh-CN and zh-TW display names for all uncataloged PoE 2 1.0 ascendancy granted skills', () => {
    const grantNodes = ascNodes.filter((n) =>
      n.stats.some((line) => /Grants Skill:/i.test(line)) && !n.variantEffects?.length,
    );
    expect(grantNodes.length).toBeGreaterThanOrEqual(20);

    const build = createEmptyBuild('poe2');
    build.classId = 'Duelist';
    build.ascendancyId = 'Knight';
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = grantNodes.map((n) => n.id);

    const candidates = discoverGrantedSkills(build, { includeInactive: true });
    expect(candidates.length).toBeGreaterThanOrEqual(20);

    for (const cand of candidates) {
      const displayName = cand.gem?.name ?? cand.skillNameLocalized;
      expect(displayName, `missing localization for ${cand.skillNameRaw}`).toBeDefined();
      const zh = localizeText(displayName!, 'zh-CN');
      const tw = localizeText(displayName!, 'zh-TW');
      expect(zh, `zh-CN leak for ${cand.skillNameRaw}`).not.toMatch(/[A-Za-z]{3,}/);
      expect(tw, `zh-TW leak for ${cand.skillNameRaw}`).not.toMatch(/[A-Za-z]{3,}/);
    }

    const blade = candidates.find((c) => c.skillNameRaw === 'Honourbound Blade');
    expect(blade?.gem?.name ?? blade?.skillNameLocalized).toMatchObject({
      en: 'Honourbound Blade',
    });
    expect(localizeText((blade?.gem?.name ?? blade?.skillNameLocalized)!, 'zh-CN')).toMatch(/[\u4e00-\u9fff]/);
    expect(localizeText((blade?.gem?.name ?? blade?.skillNameLocalized)!, 'zh-TW')).toMatch(/[\u4e00-\u9fff]/);
  });
});
