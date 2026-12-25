import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Locale, PassiveNode, PassiveTreeData } from '@webpob/core';
import { calculateBuild, runCalcSetup } from '@webpob/calc';
import { createEmptyBuild, hydrateCompactTree, registerTreeData, type CompactTreePayload } from '@webpob/data';
import { localizeStatLine, localizeText } from '@webpob/i18n';
import { formatPassiveNodeDisplayStats } from '../../components/PassiveTreeCanvas';
import {
  AscendancyChoicePopover,
  AscendancyChoiceSelector,
  MobileAscendancyChoiceList,
  computeAnchoredPopoverPosition,
  formatAscendancyOptionLabel,
  formatAscendancyOptionStats,
  getPoe2AscendancyChoiceParents,
} from '../../components/poe2/WarbandChoiceSelector';
import { buildPassiveSearchIndex, filterPassiveSearchIndex } from '../passiveTreeSearch';
import { selectWarbandChoice } from './warbandChoices';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useId: () => 'choice-test' }));

const literalQuery = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const locales: Locale[] = ['en', 'zh-CN', 'zh-TW'];
const shippedTree = hydrateCompactTree(JSON.parse(readFileSync(
  new URL('../../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8',
)) as CompactTreePayload);

// Synthetic choices keep this UI regression independent of the production data rollout.
const crusade: PassiveNode = {
  ...shippedTree.nodes[52121]!,
  name: { en: 'Lead the Crusade', zh: '统御圣战', zhTw: '引領聖戰' },
  stats: ['Skills which require Glory generate 3 Glory every 2 seconds'],
  statsZh: ['需要荣耀的技能每 2 秒再生 3 点荣耀'],
  statsZhTw: ['需要榮耀的技能每 2 秒再生 3 點榮耀'],
  variantEffects: [
    {
      id: 48839,
      name: { en: 'Crusade of Justice', zh: '正义圣战', zhTw: '正義聖戰' },
      stats: ['Skills which require Glory generate 3 Glory every 2 seconds', 'Grants Skill: [CrusadeOfJustice|Crusade of Justice]'],
      statsZh: ['需要荣耀的技能每 2 秒再生 3 点荣耀', '获得技能：[CrusadeOfJustice|正义圣战]'],
      statsZhTw: ['需要榮耀的技能每 2 秒再生 3 點榮耀', '獲得技能：[CrusadeOfJustice|正義聖戰]'],
    },
    {
      id: 996,
      name: { en: 'Crusade of Faith', zh: '信仰圣战', zhTw: '信仰聖戰' },
      stats: ['Skills which require Glory generate 3 Glory every 2 seconds', 'Grants Skill: [CrusadeOfFaith|Crusade of Faith]'],
      statsZh: ['需要荣耀的技能每 2 秒再生 3 点荣耀', '获得技能：[CrusadeOfFaith|信仰圣战]'],
      statsZhTw: ['需要榮耀的技能每 2 秒再生 3 點榮耀', '獲得技能：[CrusadeOfFaith|信仰聖戰]'],
    },
  ],
};
const choiceNodes = [shippedTree.nodes[635]!, shippedTree.nodes[16433]!, shippedTree.nodes[57141]!, crusade];
const header = { en: 'Available options:', 'zh-CN': '可选效果：', 'zh-TW': '可選效果：' };
const cleanPoe2Markup = (line: string) =>
  line.replace(/\[(?:[^|\]]+\|)([^\]]+)\]/g, '$1').replace(/\[([A-Za-z][A-Za-z0-9_]*)\]/g, '$1');
const lines = (node: Pick<PassiveNode, 'stats' | 'statsZh' | 'statsZhTw'>, locale: Locale) => {
  if (locale === 'zh-TW' && node.statsZhTw) {
    return node.statsZhTw.flatMap(line => cleanPoe2Markup(line).split('\n'));
  }
  const stats = locale === 'en' ? node.stats : node.statsZh ?? node.stats;
  return stats.flatMap(line => localizeStatLine(line, locale).split('\n'));
};

describe('PoE 2 ascendancy choice descriptions (#2793)', () => {
  it.each(locales)('previews all options after base stats, including nonempty-base nodes, in %s', locale => {
    for (const node of choiceNodes) {
      const before = JSON.stringify(node);
      const display = formatPassiveNodeDisplayStats(node, locale, 'poe2');
      const base = lines(node, locale);
      const expected = [...base, header[locale]];
      for (const effect of node.variantEffects!) {
        expected.push(localizeText(effect.name, locale), ...[...new Set(lines(effect, locale))].filter(line => !base.includes(line)));
      }
      expect(display, node.name.en).toEqual(expected);
      for (const line of base) expect(display.filter(stat => stat === line)).toHaveLength(1);
      expect(display.join('\n')).not.toMatch(/\[[^\]]*\|[^\]]*\]/);
      if (locale !== 'en') expect(display.join('\n')).not.toMatch(/[A-Za-z]{3,}/);
      expect(JSON.stringify(node)).toBe(before);
    }
  });

  it.each(locales)('shows selected stats and hides all sibling previews in %s', locale => {
    for (const node of choiceNodes) {
      for (const selected of node.variantEffects!) {
        const display = formatPassiveNodeDisplayStats(node, locale, 'poe2', String(selected.id));
        const base = lines(node, locale);
        expect(display).toEqual([...base, ...[...new Set(lines(selected, locale))].filter(line => !base.includes(line))]);
        expect(display).not.toContain(header[locale]);
        for (const sibling of node.variantEffects!.filter(effect => effect !== selected)) {
          expect(display).not.toContain(localizeText(sibling.name, locale));
          for (const line of lines(sibling, locale)) {
            if (!base.includes(line) && !lines(selected, locale).includes(line)) expect(display).not.toContain(line);
          }
        }
        expect(display.join('\n')).not.toMatch(/\[[^\]]*\|[^\]]*\]/);
      }
    }
  });

  it('keeps PoE 1 display limited to base stats and treats empty choices as unselected', () => {
    expect(formatPassiveNodeDisplayStats(crusade, 'en', 'poe1')).toEqual(crusade.stats);
    expect(formatPassiveNodeDisplayStats(crusade, 'en', 'poe2', '')).toContain(header.en);
    expect(formatPassiveNodeDisplayStats(crusade, 'en', 'poe2', 'invalid')).toContain(header.en);
  });

  it.each(locales)('indexes synthetic Lead the Crusade choices in %s and narrows after selection', locale => {
    const index = buildPassiveSearchIndex([crusade], locale);
    for (const selected of crusade.variantEffects!) {
      for (const term of [selected.name.en, selected.name.zh, selected.name.zhTw!,
        ...selected.stats, ...selected.statsZh!, ...selected.statsZhTw!]) {
        for (const query of [term, localizeStatLine(term, 'en')]) {
          expect(filterPassiveSearchIndex(index, literalQuery(query)).map(node => node.id), query).toEqual([52121]);
        }
      }
      const narrowed = buildPassiveSearchIndex([crusade], locale, { masteryEffects: { 52121: String(selected.id) } });
      expect(filterPassiveSearchIndex(narrowed, literalQuery(selected.name.en))).toEqual([crusade]);
      for (const sibling of crusade.variantEffects!.filter(effect => effect !== selected)) {
        for (const name of [sibling.name.en, sibling.name.zh, sibling.name.zhTw!]) {
          expect(filterPassiveSearchIndex(narrowed, literalQuery(name))).toEqual([]);
        }
        for (const stat of [sibling.stats[1]!, sibling.statsZh![1]!, sibling.statsZhTw![1]!]) {
          for (const query of [stat, localizeStatLine(stat, 'en')]) {
            expect(filterPassiveSearchIndex(narrowed, literalQuery(query))).toEqual([]);
          }
        }
      }
    }
  });
});

type Element = ReactElement<Record<string, any>>;
function findElement(value: unknown, tag: string): Element | undefined {
  if (Array.isArray(value)) return value.map(child => findElement(child, tag)).find(Boolean);
  if (!value || typeof value !== 'object' || !('props' in value)) return;
  const element = value as Element;
  return element.type === tag ? element : findElement(element.props.children, tag);
}

describe('data-driven ascendancy choice selector', () => {
  const tree = { ...shippedTree, nodes: { ...shippedTree.nodes, 52121: crusade } };

  it('discovers every variant parent for its ascendancy, including future node IDs', () => {
    const future = { ...crusade, id: 999999 };
    const futureTree = { ...tree, nodes: { ...tree.nodes, [future.id]: future } };
    expect(getPoe2AscendancyChoiceParents(futureTree, 'Knight').map(node => node.id)).toEqual([36189, 52121, 999999]);
    expect(getPoe2AscendancyChoiceParents(tree, 'Master at Arms').map(node => node.id)).toEqual([635, 30726, 57008]);
    expect(getPoe2AscendancyChoiceParents(tree, 'Pathfinder').map(node => node.id)).toEqual([16433, 57141]);
    expect(getPoe2AscendancyChoiceParents(tree, undefined)).toEqual([]);
    expect(getPoe2AscendancyChoiceParents(tree, 'Warrior')).toEqual([]);
  });

  it.each(locales)('allocates, selects, switches and clears Knight choices in %s', locale => {
    let build = createEmptyBuild('poe2');
    build.classId = 'Duelist';
    build.ascendancyId = 'Knight';
    build.tree = { ...build.tree, treeVersion: tree.version, allocatedNodeIds: [], masteryEffects: {} };
    const render = () => AscendancyChoiceSelector({
      parent: crusade, locale, allocated: build.tree.allocatedNodeIds.includes(crusade.id),
      value: build.tree.masteryEffects[crusade.id],
      onAllocate: () => { build = { ...build, tree: { ...build.tree, allocatedNodeIds: [crusade.id] } }; },
      onChange: value => { build = selectWarbandChoice(build, tree, crusade.id, value); },
    });
    expect(findElement(render(), 'select')!.props.disabled).toBe(true);
    findElement(render(), 'button')!.props.onClick();
    expect(findElement(render(), 'select')!.props.disabled).toBe(false);
    const html = renderToStaticMarkup(render());
    expect(html).toContain(localizeText(crusade.name, locale));
    for (const effect of crusade.variantEffects!) expect(html).toContain(localizeText(effect.name, locale));
    if (locale !== 'en') expect(html.replace(/<[^>]+>/g, '')).not.toMatch(/[A-Za-z]{3,}|\[[^\]]*\|/);
    for (const effect of crusade.variantEffects!) {
      findElement(render(), 'select')!.props.onChange({ target: { value: String(effect.id) } });
      expect(build.tree.masteryEffects[crusade.id]).toBe(String(effect.id));
      expect(findElement(render(), 'select')!.props.value).toBe(String(effect.id));
      expect(build.tree.allocatedNodeIds).toEqual([crusade.id]);
    }
    findElement(render(), 'select')!.props.onChange({ target: { value: '' } });
    expect(build.tree.masteryEffects).toEqual({});
    expect(findElement(render(), 'select')!.props.value).toBe('');
  });
});

describe('choice previews remain isolated from calculation', () => {
  it('collects only explicitly selected variant stats in runCalcSetup and calculateBuild', () => {
    const parent: PassiveNode = {
      ...crusade, adjacent: [2], stats: ['+10 to maximum Life'], statsZh: undefined, statsZhTw: undefined,
      variantEffects: crusade.variantEffects!.map((effect, index) => ({
        ...effect, stats: ['+10 to maximum Life', `+${(index + 1) * 100} to maximum Life`],
        statsZh: undefined, statsZhTw: undefined,
      })),
    };
    const root: PassiveNode = { id: 1, name: { en: 'Duelist', zh: '决斗者' }, kind: 'start', x: 0, y: 0, stats: [], adjacent: [2] };
    const ascRoot: PassiveNode = { ...root, id: 2, ascendancyId: 'Knight', adjacent: [1, parent.id] };
    const tree: PassiveTreeData = {
      game: 'poe2', version: 'choice_preview_regression', classStartNodeIds: { Duelist: 1 },
      nodes: { 1: root, 2: ascRoot, [parent.id]: parent },
    };
    registerTreeData(tree);
    const build = createEmptyBuild('poe2');
    build.classId = 'Duelist'; build.ascendancyId = 'Knight';
    build.items = {}; build.equipped = {}; build.skills = [];
    build.tree = { ...build.tree, treeVersion: tree.version, allocatedNodeIds: [1, 2, parent.id], masteryEffects: {} };
    const before = JSON.stringify(parent);
    const baseline = calculateBuild(build).defence.life;
    const baselineDb = runCalcSetup(build).db.sum('BASE', 'Life');
    for (const locale of locales) {
      formatPassiveNodeDisplayStats(parent, locale, 'poe2');
      buildPassiveSearchIndex([parent], locale);
    }
    expect(JSON.stringify(parent)).toBe(before);
    expect(calculateBuild(build).defence.life).toBe(baseline);
    expect(runCalcSetup(build).db.sum('BASE', 'Life')).toBe(baselineDb);
    // Prove the baseline is identical to a tree with no candidate effects at all.
    registerTreeData({ ...tree, nodes: { ...tree.nodes, [parent.id]: { ...parent, variantEffects: undefined } } });
    expect(calculateBuild(build).defence.life).toBe(baseline);
    expect(runCalcSetup(build).db.sum('BASE', 'Life')).toBe(baselineDb);
    registerTreeData(tree);
    for (const [index, effect] of parent.variantEffects!.entries()) {
      const selected = { ...build, tree: { ...build.tree, masteryEffects: { [parent.id]: String(effect.id) } } };
      expect(runCalcSetup(selected).db.sum('BASE', 'Life') - baselineDb).toBe((index + 1) * 100);
      expect(calculateBuild(selected).defence.life).toBeGreaterThan(baseline);
      const control = { ...build, config: { ...build.config, customMods: `+${(index + 1) * 100} to maximum Life` } };
      expect(calculateBuild(selected).defence.life).toBe(calculateBuild(control).defence.life);
    }
    expect(calculateBuild(build).defence.life).toBe(baseline);
  });

  it('discovers, searches, and previews shipped Lead the Crusade (52121) directly from poe2-tree-1_0.json', () => {
    const shipped52121 = shippedTree.nodes[52121];
    expect(shipped52121?.name.en).toBe('Lead the Crusade');
    expect(shipped52121?.variantEffects?.map(v => v.id)).toEqual([48839, 996]);
    expect(getPoe2AscendancyChoiceParents(shippedTree, 'Knight').map(n => n.id)).toContain(52121);
    for (const [locale, query] of [['en', 'Crusade of Justice'], ['zh-CN', '正义圣战'], ['zh-TW', '信仰聖戰']] as const) {
      const idx = buildPassiveSearchIndex([shipped52121!], locale);
      expect(filterPassiveSearchIndex(idx, query).map(m => m.id)).toEqual([52121]);
      const lines = formatPassiveNodeDisplayStats(shipped52121!, locale, 'poe2');
      expect(lines.join('\n')).toContain(query);
    }
  });

  it('ships complete trilingual variantEffects for all 15 PoE 2 1.0 multi-choice ascendancy nodes including Master at Arms Pit Fighter', () => {
    const expectedByAscendancy: Record<string, number[]> = {
      'Master at Arms': [635, 30726, 57008],
      Knight: [36189, 52121],
      Infiltrator: [15622, 42151],
      'Acolyte of Chayula': [3781, 52395],
      Pathfinder: [16433, 57141],
      Assassin: [11312],
      Infernalist: [18158],
      Deadeye: [42416],
      'Gemling Legionnaire': [60287],
    };
    for (const [asc, expectedIds] of Object.entries(expectedByAscendancy)) {
      const parents = getPoe2AscendancyChoiceParents(shippedTree, asc);
      expect(parents.map(n => n.id), asc).toEqual(expectedIds);
      for (const parent of parents) {
        expect(parent.variantEffects?.length ?? 0, `node ${parent.id}`).toBeGreaterThanOrEqual(2);
        for (const effect of parent.variantEffects!) {
          expect(effect.name.en.trim().length, `effect ${effect.id} en`).toBeGreaterThan(0);
          expect(effect.name.zh, `effect ${effect.id} zh`).toMatch(/[\u4e00-\u9fff]/);
          expect(effect.name.zhTw ?? effect.name.zh, `effect ${effect.id} tw`).toMatch(/[\u4e00-\u9fff]/);
          for (const line of [...(effect.statsZh ?? []), ...(effect.statsZhTw ?? [])]) {
            expect(line, `effect ${effect.id} markup`).not.toMatch(/\[[^\]]*\|[^\]]*\]/);
          }
        }
      }
    }

    // Master at Arms 30726 Formative Years -> Pit Fighter (49529) trilingual search & preview
    const formative = shippedTree.nodes[30726]!;
    expect(formative.variantEffects?.map(v => v.id)).toEqual([19496, 49529, 52303]);
    for (const [locale, query] of [
      ['en', 'Pit Fighter'],
      ['en', 'Blood of the Arena'],
      ['zh-CN', '角斗士'],
      ['zh-CN', '斗场之血'],
      ['zh-TW', '巨坑鬥士'],
      ['zh-TW', '競技場之血'],
    ] as const) {
      const idx = buildPassiveSearchIndex([formative], locale);
      expect(filterPassiveSearchIndex(idx, query).map(m => m.id), `${locale}:${query}`).toEqual([30726]);
      expect(formatPassiveNodeDisplayStats(formative, locale, 'poe2').join('\n'), `${locale}:${query}`).toContain(query);
    }

    // Infiltrator 15622 Target: Cadigan's Forge disambiguates duplicate option names & deduplicates bulleted base lines
    const forge = shippedTree.nodes[15622]!;
    for (const locale of locales) {
      const labels = forge.variantEffects!.map(effect => formatAscendancyOptionLabel(forge, effect, locale));
      expect(new Set(labels).size, `distinct forge labels in ${locale}`).toBe(4);
      const previewLines = formatPassiveNodeDisplayStats(forge, locale, 'poe2');
      const wardBaseLines = previewLines.filter(line => /5 Armour and Evasion|5 点护甲和闪避|5 點護甲[和與]閃避/.test(line));
      expect(wardBaseLines, `deduplicated shared ward line in ${locale}`).toHaveLength(1);
      const previewResLines = previewLines.filter(line => /Reservation|保留/.test(line));
      expect(previewResLines, `deduplicated base reservation line in preview (${locale})`).toHaveLength(1);
      expect(previewResLines[0], `base reservation wording in preview (${locale})`).toMatch(/no base Reservation|基础保留|基礎保留/);
      const chosenLines = formatPassiveNodeDisplayStats(forge, locale, 'poe2', '53147');
      const chosenResLines = chosenLines.filter(line => /Reservation|保留/.test(line));
      expect(chosenResLines, `deduplicated base reservation line with choice 53147 (${locale})`).toHaveLength(1);
      expect(chosenResLines[0], `base reservation wording with choice 53147 (${locale})`).toMatch(/no base Reservation|基础保留|基礎保留/);
    }

    // Deduplication strips bulleted prefixes (including "- ") without stripping numeric minus signs.
    const signedNode: PassiveNode = {
      ...forge,
      id: 999998,
      stats: ['10% increased Damage', '- 5% increased Armour'],
      statsZh: ['伤害提高 10%', '- 护甲提高 5%'],
      statsZhTw: ['傷害提高 10%', '- 護甲提高 5%'],
      variantEffects: [
        {
          id: 1,
          name: { en: 'Signed Choice', zh: '负值选项', zhTw: '負值選項' },
          stats: ['-10% increased Damage', '5% increased Armour'],
          statsZh: ['-10% 伤害提高', '护甲提高 5%'],
          statsZhTw: ['-10% 傷害提高', '護甲提高 5%'],
        },
      ],
    };
    for (const locale of locales) {
      const lines = formatPassiveNodeDisplayStats(signedNode, locale, 'poe2', '1');
      expect(lines.some(l => l.startsWith('-10%')), `preserve numeric penalty in ${locale}: ${JSON.stringify(lines)}`).toBe(true);
      expect(lines.filter(l => /Armour|护甲|護甲/.test(l)), `dedup spaced hyphen bullet in ${locale}`).toHaveLength(1);
    }
  });
});

describe('in-place ascendancy choice popover and mobile list', () => {
  it('anchors beside the node, flips left near the right edge, and clamps inside container bounds', () => {
    const rightPos = computeAnchoredPopoverPosition({
      anchorX: 300, anchorY: 320, containerWidth: 1200, containerHeight: 800, popoverWidth: 312, popoverHeight: 340,
    });
    expect(rightPos.placement).toBe('right');
    expect(rightPos.left).toBe(328);
    expect(rightPos.top).toBeGreaterThanOrEqual(12);
    expect(rightPos.top + 340).toBeLessThanOrEqual(800 - 12);

    const leftFlip = computeAnchoredPopoverPosition({
      anchorX: 1050, anchorY: 320, containerWidth: 1200, containerHeight: 800, popoverWidth: 312, popoverHeight: 340,
    });
    expect(leftFlip.placement).toBe('left');
    expect(leftFlip.left).toBe(1050 - 312 - 28);
    expect(leftFlip.left).toBeGreaterThanOrEqual(12);

    const clampedEdge = computeAnchoredPopoverPosition({
      anchorX: 10, anchorY: 790, containerWidth: 400, containerHeight: 500, popoverWidth: 312, popoverHeight: 360,
    });
    expect(clampedEdge.left).toBeGreaterThanOrEqual(12);
    expect(clampedEdge.left + 312).toBeLessThanOrEqual(400 - 12);
    expect(clampedEdge.top).toBeGreaterThanOrEqual(12);
    expect(clampedEdge.top + clampedEdge.maxHeight).toBeLessThanOrEqual(500 - 12);

    // Long options (e.g. Defensive Styles 57008) near bottom of a short canvas must never clip the footer.
    const defensive = shippedTree.nodes[57008]!;
    const shortBottom = computeAnchoredPopoverPosition({
      anchorX: 500, anchorY: 350, containerWidth: 1000, containerHeight: 360, popoverWidth: 312, popoverHeight: 460,
    });
    expect(shortBottom.top).toBe(12);
    expect(shortBottom.top + shortBottom.maxHeight).toBeLessThanOrEqual(360 - 12);
    const shortHtml = renderToStaticMarkup(createElement(AscendancyChoicePopover, {
      parent: defensive,
      selectedId: '60964',
      allocated: true,
      locale: 'en',
      left: shortBottom.left,
      top: shortBottom.top,
      maxHeight: shortBottom.maxHeight,
      onSelect: () => {},
      onUnallocate: () => {},
      onClose: () => {},
    }));
    expect(shortHtml).toContain(`max-height:${shortBottom.maxHeight}px`);
    expect(shortHtml).toContain('flex-1 min-h-0');
    expect(shortHtml).toContain('shrink-0 border-t');
    expect(shortHtml).toContain('data-testid="poe2-ascendancy-unallocate-btn"');

    // Ultra-short canvases (<184px) must never exceed actual available height.
    for (const h of [150, 80, 32]) {
      const tiny = computeAnchoredPopoverPosition({
        anchorX: 500, anchorY: h - 10, containerWidth: 1000, containerHeight: h, popoverWidth: 312, popoverHeight: 460, margin: 12,
      });
      expect(tiny.top).toBeGreaterThanOrEqual(0);
      expect(tiny.maxHeight).toBeGreaterThanOrEqual(0);
      expect(tiny.top + tiny.maxHeight).toBeLessThanOrEqual(h);
      if (h === 150) {
        expect(tiny.top).toBe(12);
        expect(tiny.maxHeight).toBe(126);
      }
    }
  });

  it.each(locales)('renders desktop popover and mobile list cleanly in %s for Formative Years (30726) and Target: Cadigan\'s Forge (15622)', locale => {
    const formative = shippedTree.nodes[30726]!;
    const forge = shippedTree.nodes[15622]!;
    const popoverHtml = renderToStaticMarkup(createElement(AscendancyChoicePopover, {
      parent: formative,
      selectedId: '49529',
      allocated: true,
      locale,
      left: 120,
      top: 140,
      onSelect: () => {},
      onUnallocate: () => {},
      onClose: () => {},
    }));
    expect(popoverHtml).toContain('data-testid="poe2-ascendancy-choice-popover"');
    expect(popoverHtml).toContain('data-node-id="30726"');
    expect(popoverHtml).toContain('data-testid="poe2-ascendancy-option-19496"');
    expect(popoverHtml).toContain('data-testid="poe2-ascendancy-option-49529"');
    expect(popoverHtml).toContain('data-testid="poe2-ascendancy-option-52303"');
    expect(popoverHtml).toContain('data-testid="poe2-ascendancy-clear-choice-btn"');
    expect(popoverHtml).toContain('data-testid="poe2-ascendancy-unallocate-btn"');
    const pitLabel = locale === 'en' ? 'Pit Fighter' : locale === 'zh-CN' ? '角斗士' : '巨坑鬥士';
    const bloodSkill = locale === 'en' ? 'Blood of the Arena' : locale === 'zh-CN' ? '斗场之血' : '競技場之血';
    expect(popoverHtml).toContain(pitLabel);
    expect(popoverHtml).toContain(bloodSkill);

    const mobileHtml = renderToStaticMarkup(MobileAscendancyChoiceList({
      parent: forge,
      selectedId: String(forge.variantEffects![0]!.id),
      locale,
      onSelect: () => {},
    }));
    expect(mobileHtml).toContain('data-testid="mobile-ascendancy-choice-list"');
    expect(mobileHtml).toContain('data-testid="mobile-ascendancy-clear-choice-btn"');
    for (const effect of forge.variantEffects!) {
      expect(mobileHtml).toContain(`data-testid="mobile-ascendancy-option-${effect.id}"`);
      const stats = formatAscendancyOptionStats(forge, effect, locale);
      expect(stats.some(line => /5 Armour and Evasion|5 点护甲与闪避|5 點護甲與閃避/.test(line))).toBe(false);
    }
  });
});
