import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import type { PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  createEmptyBuild, getLocaleOverlay, getTreeForGame, getUniquesForGame,
  hydrateCompactTree, registerGemsData, registerLocaleOverlay, registerTreeData, registerUniques,
  resolvePassiveNodeForClass, type CompactGemsPayload, type CompactTreePayload,
  type CompactUniquesPayload, type LocaleOverlayPack,
} from '@webpob/data';
import { localizeStatLine, toSimplifiedZh, uiText } from '@webpob/i18n';
import { matchesCommandPaletteQuery } from '../components/CommandPaletteModal';
import { matchesUniqueSlotFilter } from '../components/ItemsTab';
import { anointCandidates, matchesAnointSearch, type AnointRecipes } from './anointPlanner';
import { isPublicGem, resolveEngravingCatalogView } from './gemEngravingModel';
import { canOfferUniqueOffHand, matchesUniqueLibrarySearch } from './itemSlotRules';
import { buildPassiveSearchIndex, filterPassiveSearchIndex } from './passiveTreeSearch';
import { searchGemsCatalog } from './gemSearch';

vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: vi.fn() }));
vi.mock('../workers/calcWorkerClient', () => ({ calculateBatchInWorker: vi.fn() }));

const read = <T>(file: string): T => JSON.parse(readFileSync(new URL(`../../public/data/${file}`, import.meta.url), 'utf8'));

function memoDeclaration(component: string, variable: string): ts.CallExpression {
  const source = ts.createSourceFile(`${component}.tsx`, readFileSync(new URL(`../components/${component}.tsx`, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let result: ts.CallExpression | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === variable && node.initializer
      && ts.isCallExpression(node.initializer) && node.initializer.expression.getText(source) === 'useMemo') result = node.initializer;
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (!result) throw new Error(`Missing ${component}.${variable} memo`);
  return result;
}

/** Execute the actual component memo with React's dependency comparison, without a canvas or DOM. */
function memoRunner<T>(component: string, variable: string): (scope: Record<string, unknown>) => T {
  const expression = memoDeclaration(component, variable).getText();
  const code = ts.transpileModule(`const value = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  let previous: { deps: unknown[]; value: T } | undefined;
  const useMemo = (factory: () => T, deps: unknown[]): T => {
    if (!previous || deps.length !== previous.deps.length || deps.some((dep, index) => !Object.is(dep, previous!.deps[index]))) {
      previous = { deps, value: factory() };
    }
    return previous.value;
  };
  return scope => new Function(...Object.keys(scope), 'useMemo', `${code}\nreturn value;`)(...Object.values(scope), useMemo) as T;
}

describe('command palette Chinese script normalization', () => {
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('finds all passive tree labels while displaying %s', locale => {
    const command = { labelEn: 'Passive Tree', labelZh: '天赋树', keywords: [uiText(locale, '天赋树', 'Passive Tree')] };
    for (const query of ['天賦樹', '天赋树', 'Passive Tree', ' passive tree ', 'pt']) expect(matchesCommandPaletteQuery(command, query), query).toBe(true);
    expect(matchesCommandPaletteQuery(command, 'unrelated')).toBe(false);
    expect(matchesCommandPaletteQuery({ ...command, labelZh: '天賦樹', keywords: [] }, '天赋树')).toBe(true);
  });
});

describe('async locale overlay memo invalidation', () => {
  it.each([
    ['PassiveTreeCanvas', 'visibleNodes'], ['PassiveTreeCanvas', 'searchIndex'], ['PassiveTreeCanvas', 'matchedSearchList'], ['PassiveTreeCanvas', 'jewelRows'], ['PassiveTreeCanvas', 'jumpDrawerNodes'],
    ['ItemsTab', 'officialUniques'], ['ItemsTab', 'filteredUniques'],
    ['GemEngravingPanel', 'view'], ['SkillsTab', 'classOptions'], ['SkillsTab', 'result'], ['SkillsTab', 'displayItems'],
    ['AnointSelectorModal', 'candidates'], ['AnointSelectorModal', 'matchingCandidates'],
  ])('%s.%s depends on both revision and locale', (component, variable) => {
    const dependencies = memoDeclaration(component, variable).arguments[1]!;
    expect(ts.isArrayLiteralExpression(dependencies)).toBe(true);
    const names = (dependencies as ts.ArrayLiteralExpression).elements.map(element => element.getText());
    expect(names).toContain('treeRevision');
    expect(names).toContain('locale');
  });

  it('refreshes unchanged tree, unique, gem and anoint queries after deferred overlay registration', async () => {
    const official = read<LocaleOverlayPack>('poe2-i18n-zh-TW.json');
    const previous = getLocaleOverlay('poe2', 'zh-TW');
    registerLocaleOverlay('poe2', 'zh-TW', { ...official, nodes: {}, nodeStats: {}, treeOverlays: {}, gems: {}, uniques: {} });
    const tree = hydrateCompactTree(read<CompactTreePayload>('poe2-tree-0_5.json'));
    registerTreeData(tree);
    const gems = registerGemsData('poe2', read<CompactGemsPayload>('poe2-gems.json'));
    const rapidCasting = gems.find(gem => gem.id === 'poe2_rapidcastingsupport')!;
    delete rapidCasting.name.zhTw;
    const uniquesPayload = read<CompactUniquesPayload>('poe2-uniques.json');
    delete uniquesPayload.uniques.find(u => u.en === 'Beacon of Azis')!.zhTw;
    registerUniques(uniquesPayload);
    const uniques = getUniquesForGame('poe2');
    const build = createEmptyBuild('poe2');
    const recipes = read<AnointRecipes>('poe2-anoint-recipes.json');
    const visibleNodes = [tree.nodes[94]!];
    const treeSearchIndex = memoRunner<ReturnType<typeof buildPassiveSearchIndex>>('PassiveTreeCanvas', 'searchIndex');
    const treeSearch = memoRunner<PassiveNode[]>('PassiveTreeCanvas', 'matchedSearchList');
    const uniqueCatalog = memoRunner<typeof uniques>('ItemsTab', 'officialUniques');
    const uniqueSearch = memoRunner<typeof uniques>('ItemsTab', 'filteredUniques');
    const gemSearch = memoRunner<ReturnType<typeof resolveEngravingCatalogView>>('GemEngravingPanel', 'view');
    const pickerSearch = memoRunner<ReturnType<typeof searchGemsCatalog>>('SkillsTab', 'result');
    const jumpDrawer = memoRunner<PassiveNode[]>('PassiveTreeCanvas', 'jumpDrawerNodes');
    const anoints = memoRunner<PassiveNode[]>('AnointSelectorModal', 'candidates');
    const anointSearch = memoRunner<PassiveNode[]>('AnointSelectorModal', 'matchingCandidates');
    const EMPTY_GEM_SEARCH = { items: [], totalMatched: 0, totalActive: 0, totalSupport: 0, classCounts: {}, totalAcrossClasses: 0 };
    const getPublicGems = (cat: typeof gems) => cat.filter(isPublicGem);
    const compilePassiveSearchQuery = () => ({ mode: 'empty' as const });
    const matchesCompiledPassiveSearch = () => false;
    const localizeText = (n: PassiveNode['name'], loc: string) => (loc === 'zh-TW' ? n.zhTw || n.zh || n.en : loc === 'zh-CN' ? n.zh || n.en : n.en);
    const keystoneA = { id: 13019, kind: 'keystone', name: { en: 'A', zh: '喋血之刃' }, stats: [], adjacent: [], x: 0, y: 0 } as PassiveNode;
    const keystoneB = { id: 31961, kind: 'keystone', name: { en: 'B', zh: '堅毅之心', zhTw: '堅毅之心' }, stats: [], adjacent: [], x: 1, y: 1 } as PassiveNode;
    const drawerVisibleNodes = [keystoneA, keystoneB];
    const emptyAllocated = new Set<number>();
    const emptySearchMap = new Map();
    const emptyJewelRows = new Map();
    let treeRevision = 0;
    const render = () => {
      const common = { treeRevision, locale: 'zh-TW', build };
      const officialUniques = uniqueCatalog({ ...common, getUniquesForGame });
      const candidates = anoints({ ...common, tree, recipes, anointCandidates });
      const searchIndex = treeSearchIndex({ ...common, visibleNodes, activeNodeOverrides: build.tree.nodeOverrides, buildPassiveSearchIndex, overrideLabel: () => '' });
      return {
        nodes: treeSearch({ ...common, searchIndex, searchQuery: '高效獵殺', filterPassiveSearchIndex }),
        drawerIds: jumpDrawer({ ...common, jewelRows: emptyJewelRows, visibleNodes: drawerVisibleNodes, jumpFilter: 'keystone', jumpQuery: '', allocatedTreeSet: emptyAllocated, searchEntryById: emptySearchMap, compilePassiveSearchQuery, matchesCompiledPassiveSearch, localizeText }).map(n => n.id),
        uniques: uniqueSearch({
          ...common,
          officialUniques,
          uniqueSearch: '阿基斯的信標',
          uniqueSlotFilter: 'ALL',
          canWield2HIn1H: false,
          squireSlot: null,
          blockedOffhand: false,
          fitsSquireSlot: () => true,
          canOfferUniqueOffHand,
          matchesUniqueSlotFilter,
          matchesUniqueLibrarySearch,
          POE2_SPLIT_PERSONALITY_VARIANTS: [],
        }),
        gems: gemSearch({ ...common, gemsCatalog: gems, catalog: gems, query: '疾速施法 I', state: { classFilter: 'all', subCategory: 'all' }, resolveEngravingCatalogView }).items,
        closedPicker: pickerSearch({ ...common, open: false, EMPTY_GEM_SEARCH, getPublicGems, gemsCatalog: gems, effectiveQuery: '疾速施法 I', category: 'all', effectiveClassFilter: 'all', hasActiveGem: true, sortByDps: false, searchGemsCatalog }).items,
        picker: pickerSearch({ ...common, open: true, EMPTY_GEM_SEARCH, getPublicGems, gemsCatalog: gems, effectiveQuery: '疾速施法 I', category: 'all', effectiveClassFilter: 'all', hasActiveGem: true, sortByDps: false, searchGemsCatalog }).items,
        anoints: anointSearch({ ...common, candidates, recipes, query: '高效獵殺', matchesAnointSearch }),
      };
    };
    try {
      const before = render();
      expect(before.nodes).toEqual([]);
      expect(before.closedPicker).toEqual([]);
      expect(before.uniques).toEqual([]);
      expect(before.anoints).toEqual([]);
      expect(before.gems).not.toContain(rapidCasting);
      expect(before.picker).not.toContain(rapidCasting);
      let complete!: () => void;
      const deferred = new Promise<void>(resolve => { complete = resolve; }).then(() => {
        registerLocaleOverlay('poe2', 'zh-TW', official);
        keystoneA.name.zhTw = '浸血之刃';
        treeRevision++;
      });
      expect(render()).toEqual(before);
      complete();
      await deferred;
      expect(getTreeForGame('poe2', '0_5')).toBe(tree);
      expect(getUniquesForGame('poe2')).toBe(uniques);
      const after = render();
      expect(after.nodes.map(node => node.id)).toEqual([94]);
      const expectedDrawerOrder = [keystoneA, keystoneB]
        .slice()
        .sort((a, b) => localizeText(a.name, 'zh-TW').localeCompare(localizeText(b.name, 'zh-TW')))
        .map(n => n.id);
      expect(after.drawerIds).toEqual(expectedDrawerOrder);
      expect(after.closedPicker).toEqual([]);
      expect(after.uniques.map(unique => unique.en)).toContain('Beacon of Azis');
      expect(after.gems).toContain(rapidCasting);
      expect(after.picker).toContain(rapidCasting);
      expect(after.anoints.map(node => node.id)).toContain(94);
    } finally {
      registerLocaleOverlay('poe2', 'zh-TW', previous ?? official);
    }
  });

  it('indexes projected class names and stats in CN/TW, including translated fallback stats', () => {
    const node = { id: 123, name: { en: 'Default', zh: '默认' }, stats: [], classOptions: {
      Warrior: { name: 'Class Option', nameZh: '职业特选', nameZhTw: '職業特選', stats: ['+20 to maximum Life'], statsZh: ['中文专属词缀'], statsZhTw: ['繁體專屬詞綴'] },
    } } as unknown as PassiveNode;
    const projected = resolvePassiveNodeForClass(node, 'poe2', 'Warrior');
    const searchIndex = memoRunner<ReturnType<typeof buildPassiveSearchIndex>>('PassiveTreeCanvas', 'searchIndex');
    const search = memoRunner<PassiveNode[]>('PassiveTreeCanvas', 'matchedSearchList');
    const emptyBuild = createEmptyBuild('poe2');
    const projectedIndex = searchIndex({ visibleNodes: [projected], treeRevision: 1, locale: 'zh-TW', build: emptyBuild, activeNodeOverrides: emptyBuild.tree.nodeOverrides, buildPassiveSearchIndex, overrideLabel: () => '' });
    for (const query of ['Class Option', '职业特选', '職業特選', '中文专属词缀', '繁體專屬詞綴']) {
      expect(search({ searchIndex: projectedIndex, searchQuery: query, treeRevision: 1, locale: 'zh-TW', filterPassiveSearchIndex })).toEqual([projected]);
    }
    const fallback = { ...projected, statsZh: undefined, statsZhTw: undefined };
    const fallbackIndex = searchIndex({ visibleNodes: [fallback], treeRevision: 2, locale: 'zh-CN', build: emptyBuild, activeNodeOverrides: emptyBuild.tree.nodeOverrides, buildPassiveSearchIndex, overrideLabel: () => '' });
    expect(search({ searchIndex: fallbackIndex, searchQuery: '生命', treeRevision: 2, locale: 'zh-CN', filterPassiveSearchIndex })).toEqual([fallback]);
  });

  it('recomputes ItemsTab jewelSocketEntries when treeRevision increments after TW overlay arrival', () => {
    const jewelEntries = memoRunner<string[]>('ItemsTab', 'jewelSocketEntries');
    const fakeTree = { version: '1_0', nodes: { 100: { name: { en: 'Jewel Socket', zh: '珠宝插槽' } } } } as unknown as PassiveTreeData;
    const listBuildJewelSocketEntries = (_build: unknown, t: PassiveTreeData) => [
      (t.nodes[100] as { name: { zhTw?: string; zh: string } }).name.zhTw ?? (t.nodes[100] as { name: { zh: string } }).name.zh,
    ];
    const build = createEmptyBuild('poe2');
    expect(jewelEntries({ build, tree: fakeTree, locale: 'zh-TW', treeRevision: 0, listBuildJewelSocketEntries })).toEqual(['珠宝插槽']);
    (fakeTree.nodes[100] as { name: { zhTw?: string } }).name.zhTw = '珠寶插槽';
    expect(jewelEntries({ build, tree: fakeTree, locale: 'zh-TW', treeRevision: 1, listBuildJewelSocketEntries })).toEqual(['珠寶插槽']);
  });
});
