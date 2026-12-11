import fs from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Locale } from '@webpob/core';
import {
  createEmptyBuild, getGemsForGame, hydrateCompactTree, registerGemsData,
  registerTreeData, setRegisteredGems, type CompactGemsPayload, type CompactTreePayload,
} from '@webpob/data';
import { discoverGrantedSkills } from '@webpob/calc';
import { localizeText } from '@webpob/i18n';
import { SkillsTab } from '../../components/SkillsTab';

const state = vi.hoisted(() => ({ locale: 'en' as Locale, build: undefined as unknown as Build,
  calc: { offence: { fullDps: 0 } } as unknown as CalcOutput, calcReady: false, dataLoading: false }));
vi.mock('../../store/useWebPobStore', () => ({ useWebPobStore: () => state }));

const json = <T>(name: string): T => JSON.parse(fs.readFileSync(
  new URL(`../../../public/data/${name}`, import.meta.url), 'utf8')) as T;
const tree = hydrateCompactTree(json<CompactTreePayload>('poe2-tree-1_0.json'));

beforeAll(() => {
  registerTreeData(tree);
  registerGemsData('poe2', json<CompactGemsPayload>('poe2-gems.json'));
});

function buildFor(effect: number) {
  const build = createEmptyBuild('poe2');
  build.classId = 'Duelist';
  build.ascendancyId = 'Master at Arms';
  build.items = {};
  build.equipped = {};
  build.skills = [];
  build.tree = { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [50986, 62386, 42459, 635],
    weaponSet1NodeIds: [], weaponSet2NodeIds: [], masteryEffects: { 635: String(effect) } };
  return build;
}

describe('Warband granted skill card localization without catalog data', () => {
  it.each([19007, 19993, 20051])('renders selection %s in EN/CN/TW with honest catalog status when uncataloged', effectId => {
    const original = getGemsForGame('poe2');
    const effect = tree.nodes[635]!.variantEffects!.find(v => v.id === effectId)!;
    // Clear catalog temporarily to exercise the uncataloged fallback path cleanly
    setRegisteredGems('poe2', []);
    try {
      state.build = buildFor(effectId);
      const candidate = discoverGrantedSkills(state.build).find(g => g.sourceNodeId === 635)!;
      expect(candidate.gem).toBeUndefined();
      expect(candidate.skillNameLocalized).toEqual(effect.name);
      expect(candidate.skillNameRaw).toBe(effect.name.en);
      expect(candidate.sourceTag).toBe('Ascendancy:Lessons in War');
      const originalKey = candidate.key;
      for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
        state.locale = locale;
        const display = localizeText(effect.name, locale);
        if (locale !== 'en') expect(display).not.toBe(effect.name.en);
        const html = renderToStaticMarkup(createElement(SkillsTab));
        expect(html).toContain(`class="font-semibold text-zinc-100 truncate">${display}</span>`);
        expect(html).toContain(locale === 'en' ? 'Not in catalog' : locale === 'zh-CN' ? '待词库入库' : '待技能資料更新');
        expect(html).not.toContain('data-testid="granted-skill-link-btn"');
        expect(discoverGrantedSkills(state.build).find(g => g.sourceNodeId === 635)!.key).toBe(originalKey);
      }
      state.build.skills = [{ id: 'canonical-link', enabled: true, label: '', source: candidate.sourceTag,
        gems: [{ instanceId: 'canonical', gemId: 'unknown-warband', nameSpec: candidate.skillNameRaw,
          level: 20, quality: 0, enabled: true, fromItem: true }] }];
      expect(discoverGrantedSkills(state.build).find(g => g.sourceNodeId === 635)!.alreadyLinkedGroupId).toBe('canonical-link');
    } finally { setRegisteredGems('poe2', original); }
  });

  it('prefers the catalog localized name when a canonical catalog match exists', () => {
    const original = getGemsForGame('poe2');
    const name = tree.nodes[635]!.variantEffects![0]!.name.en;
    setRegisteredGems('poe2', [
      ...original.filter(g => g.name.en.toLowerCase() !== name.toLowerCase()),
      { id: 'synthetic-warband', game: 'poe2',
        name: { en: name, zh: '目录技能名称', zhTw: '目錄技能名稱' }, category: 'active', color: 'white',
        tags: [], stats: [], qualityStats: [], modFlags: 0, keywordFlags: 0 },
    ]);
    try {
      state.build = buildFor(19007);
      state.locale = 'zh-CN';
      const candidate = discoverGrantedSkills(state.build).find(g => g.sourceNodeId === 635)!;
      expect(candidate.gem?.id).toBe('synthetic-warband');
      expect(candidate.skillNameRaw).toBe(name);
      expect(renderToStaticMarkup(createElement(SkillsTab))).toContain('目录技能名称</span>');
    } finally { setRegisteredGems('poe2', original); }
  });

  it('never labels a different granted skill with the selected effect or parent name', () => {
    const effect = tree.nodes[635]!.variantEffects![0]!;
    const stats = effect.stats;
    effect.stats = [...stats, 'Grants Skill: Synthetic Other Skill'];
    try {
      const grants = discoverGrantedSkills(buildFor(19007)).filter(g => g.sourceNodeId === 635);
      expect(grants.find(g => g.skillNameRaw === effect.name.en)?.skillNameLocalized).toEqual(effect.name);
      expect(grants.find(g => g.skillNameRaw === 'Synthetic Other Skill')?.skillNameLocalized).toBeUndefined();
      state.build = buildFor(19007);
      state.locale = 'zh-CN';
      expect(renderToStaticMarkup(createElement(SkillsTab))).toContain('>Synthetic Other Skill</span>');
    } finally { effect.stats = stats; }
  });
});
