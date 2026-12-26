import { Children, createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Locale, PassiveTreeData } from '@webpob/core';
import {
  CRAFT_RUNE_CATALOG, createBlankCraftingItem, type CraftDataContext, type CraftDecisionTreeNode, type CraftRuneDef,
} from '@webpob/craft';
import {
  CraftingDecisionTreeView, collectDecisionTreeStopLossWarnings, countDecisionTreeNodes, formatTreeCostLabel,
} from '../../components/poe2/CraftingDecisionTreeView';
import {
  CraftingEndgameToolsPanel, filterAnointOptions, getVaalInfuserRiskTier, groupCraftRunesByCategory,
  areRecombineDonorsDistinct, isHinekoraPreviewFresh, Recombinator, RuneTools,
  type CraftAnointOption, type CraftingEndgameToolsPanelProps,
} from '../../components/poe2/CraftingEndgameToolsPanel';
import { getCraftAnointOptions } from '../../components/poe2/CraftingSimulatorTab';

const ctx: CraftDataContext = {
  bases: {}, mods: [], modById: new Map(), essences: [], essenceById: new Map(),
  meta: {
    game: 'poe2', schemaVersion: 1, patchTarget: '1.0', source: 'test', generatedAt: '',
    defaultNormalWeight: 1, familyWeights: {}, omens: [], catalysts: [], bones: [], fluxes: [],
    currencies: [{
      id: 'ExaltedOrb', operation: 'exalt', tier: 'normal', minLevel: 1,
      en: '[Orb|Exalted Orb]', zh: '[Orb|崇高石]', zhTw: '[Orb|崇高石]',
      descEn: '', descZh: '', descZhTw: '',
    }],
  },
};

function node(depth: number): CraftDecisionTreeNode {
  return {
    id: String(depth), stateKey: String(depth), depth,
    titleEn: '[Item|Armour]', titleZh: '[Item|护甲]', titleZhTw: '[Item|防具]',
    actionLabelEn: 'Try again', actionLabelZh: '重试', actionLabelZhTw: '重試',
    materialIds: ['ExaltedOrb'], attemptCostEx: 1, expectedRemainingCostEx: 125,
    isGoal: depth === 2,
    branches: depth < 2 ? [{
      id: 'hit', outcome: 'hit', probability: 0.12345, labelEn: 'Success', labelZh: '成功', labelZhTw: '成功',
      nextNode: node(depth + 1),
    }, {
      id: 'stop', outcome: 'stop_loss', probability: 0.87655, labelEn: 'Stop', labelZh: '停止', labelZhTw: '停止',
    }] : [],
    ...(depth === 1 && {
      stopLossWarningEn: 'Save [Currency|currency]', stopLossWarningZh: '节省[Currency|通货]',
      stopLossWarningZhTw: '節省[Currency|通貨]',
    }),
  };
}

const aldur: CraftRuneDef = {
  id: 'aldur', en: 'Aldur', zh: '奥杜尔之热情', zhTw: '奧杜爾之熱情',
  classes: ['weapon'], category: 'elemental_convert', irreversible: true,
  effectEn: 'Enable [Fire|fire]', effectZh: '激活[Fire|火焰]', effectZhTw: '激活[Fire|火焰]',
};
const anoint: CraftAnointOption = {
  passiveId: '55', en: '[Life|Vitality]', zh: '[Life|活力]', zhTw: '[Life|活力]',
  oils: ['LiquidIre', 'LiquidGreed', 'ConcentratedLiquidIsolation'],
};

function toolProps(locale: Locale, overrides = {}): CraftingEndgameToolsPanelProps {
  return {
    locale, ctx, applicableRunes: [aldur], anointOptions: [anoint],
    craftState: {
      ...createBlankCraftingItem('Test', ctx, { rarity: 'RARE' }),
      socketCount: 2, runes: [aldur.id], lockedRunes: [aldur.id], ...overrides,
    },
    onApplyAction: vi.fn(), onPreviewHinekora: vi.fn(), onPreviewRecombine: vi.fn(),
    onExecuteRecombine: vi.fn(), onLoadRecombinedItem: vi.fn(),
  };
}

function tools(locale: Locale, overrides = {}) {
  return renderToStaticMarkup(createElement(CraftingEndgameToolsPanel, toolProps(locale, overrides)));
}

type Button = { children: ReactNode; onClick: () => void; disabled?: boolean };
function buttons(view: ReactNode): Button[] {
  return Children.toArray(view).flatMap(child => {
    if (!isValidElement<Button>(child)) return [];
    return child.type === 'button' ? [child.props] : buttons(child.props.children);
  });
}

function button(view: ReactNode, name: string) {
  const match = buttons(view).find(b => Children.toArray(b.children).join('') === name);
  if (!match) throw new Error(`Missing button ${name}`);
  return match;
}

describe('Conditional crafting paths', () => {
  it('formats small, large and unavailable costs without rounding a nonzero cost to zero', () => {
    expect(formatTreeCostLabel(125, 100)).toBe('125 Ex (≈ 1.25 Div)');
    expect(formatTreeCostLabel(0.1, 200, 'zh-CN')).toBe('0.1 Ex (≈ <0.01 Div)');
    expect(formatTreeCostLabel(1200, 200, 'zh-TW')).toBe('1,200 Ex (≈ 6 Div)');
    expect(formatTreeCostLabel(0, 0)).toBe('0 Ex');
    expect(formatTreeCostLabel(Infinity, 100)).toBe('—');
  });

  it('counts nested nodes and skips terminal branches without children', () => {
    expect(countDecisionTreeNodes(node(0))).toBe(3);
    expect(countDecisionTreeNodes(node(2))).toBe(1);
    expect(collectDecisionTreeStopLossWarnings(node(2))).toEqual([]);
    expect(collectDecisionTreeStopLossWarnings({ ...node(0), stopLossWarningEn: 'Buy' }))
      .toEqual(['Buy', 'Save currency']);
  });

  it.each([
    ['en', 'Armour', 'Exalted Orb', 'Save currency', 'Goal reached', 'Buy now'],
    ['zh-CN', '护甲', '崇高石', '节省通货', '目标达成', '购买'],
    ['zh-TW', '防具', '崇高石', '節省通貨', '目標達成', '購買'],
  ] as const)('renders two expanded levels, warnings, costs and outcomes in %s', (locale, title, orb, warning, goal, buy) => {
    const root = node(0);
    expect(collectDecisionTreeStopLossWarnings(root, locale)).toEqual([warning]);
    const html = renderToStaticMarkup(createElement(CraftingDecisionTreeView, {
      root, locale, ctx, divineToExalt: 100,
      buyVsCraftAlert: { shouldBuy: true, lightWipeWarning: true, en: '[Buy|Buy now]', zh: '购买', zhTw: '購買' },
    }));
    for (const text of [title, orb, warning, goal, buy, 'craft-buy-vs-craft-alert', 'craft-decision-tree',
      '12.3%', '87.7%', '125 Ex (≈ 1.25 Div)', 'craft-material-icon']) expect(html).toContain(text);
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(2);
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(1);
    expect(html).not.toMatch(/\[[^\]]+\|/);
  });
});

describe('Endgame workbench tools', () => {
  it('invalidates Hinekora previews on changes to omens, seed or item, ignoring omen order', () => {
    const item = createBlankCraftingItem('Test', ctx);
    const preview = { item, omenKey: 'A,B', seed: 5 };
    expect(isHinekoraPreviewFresh(preview, item, ['B', 'A'], 5)).toBe(true);
    expect(isHinekoraPreviewFresh(preview, item, ['A', 'C'], 5)).toBe(false);
    expect(isHinekoraPreviewFresh(preview, item, [], 5)).toBe(false);
    expect(isHinekoraPreviewFresh(preview, item, ['A', 'B'], 6)).toBe(false);
    expect(isHinekoraPreviewFresh(preview, { ...item }, ['A', 'B'], 5)).toBe(false);
  });

  it('sends the canonical rune name when the socket button is clicked', () => {
    const props = toolProps('en', { runes: [], lockedRunes: [] });
    const rune = CRAFT_RUNE_CATALOG.find(r => r.en === "Astrid's Creativity")!;
    renderToStaticMarkup(createElement(function TestSocket() {
      const view = RuneTools({ ...props, applicableRunes: [rune] });
      const socket = button(view, 'Socket');
      expect(socket.disabled).toBeFalsy();
      socket.onClick();
      return view;
    }));
    expect(props.onApplyAction).toHaveBeenCalledWith({ kind: 'socket_rune', runeName: rune.en });
  });

  it('keeps the quality cap rune socketed while quality exceeds 30%', () => {
    const state = { itemClass: 'One Hand Mace', runes: ["Legacy of Serle's Grit"], lockedRunes: [] };
    expect(tools('en', { ...state, quality: 31 })).toMatch(/<button[^>]*disabled=""[^>]*>Unsocket<\/button>/);
    expect(tools('en', { ...state, quality: 30 })).not.toMatch(/<button[^>]*disabled=""[^>]*>Unsocket<\/button>/);
  });

  it('compares recombination donors by item ID across cloned snapshots', () => {
    const item = createBlankCraftingItem('Test', ctx);
    expect(areRecombineDonorsDistinct(item, structuredClone(item))).toBe(false);
    expect(areRecombineDonorsDistinct(item, { ...item, id: 'other' })).toBe(true);
  });

  it.each([true, false])('blocks duplicate donors and consumes both items on a completed roll (success = %s)', succeeded => {
    const props = toolProps('en');
    const second = { ...props.craftState, id: 'other' };
    const preview = vi.fn().mockReturnValue({ valid: true, successProbability: 0.5 });
    const logEn = succeeded ? 'Recombined' : 'Both items destroyed';
    const execute = vi.fn().mockReturnValue({ ok: true, succeeded, resultItem: succeeded ? second : undefined, logEn });
    // Each state-changing click triggers the next React render, with the actual donor snapshots retained.
    let step = 0;
    const html = renderToStaticMarkup(createElement(function TestRecombine() {
      const view = Recombinator({
        ...props, craftState: step < 2 ? props.craftState : second,
        onPreviewRecombine: preview, onExecuteRecombine: execute,
      });
      switch (step++) {
        case 0: button(view, 'Set as item A').onClick(); break;
        case 1: button(view, 'Set as item B').onClick(); break;
        case 2:
          expect(preview).not.toHaveBeenCalled();
          expect(button(view, 'Recombine').disabled).toBe(true);
          button(view, 'Set as item B').onClick();
          break;
        case 3:
          expect(button(view, 'Recombine').disabled).toBe(false);
          button(view, 'Recombine').onClick();
          break;
        case 4:
          for (const label of ['Clear A', 'Clear B', 'Recombine']) expect(button(view, label).disabled).toBe(true);
      }
      return view;
    }));
    expect(step).toBe(5);
    expect(execute).toHaveBeenCalledOnce();
    expect(props.onLoadRecombinedItem).toHaveBeenCalledTimes(succeeded ? 1 : 0);
    expect(html).toContain(logEn);
  });

  it('ignores the sample tree and non-notables even when their IDs have recipes', () => {
    const tree: PassiveTreeData = {
      game: 'poe2', version: '1_0', classStartNodeIds: {},
      nodes: {
        7302: { id: 7302, kind: 'small', name: { en: 'Small', zh: '小天赋' }, stats: [], adjacent: [], x: 0, y: 0 },
        55: { id: 55, kind: 'notable', name: { en: 'Notable', zh: '核心天赋' }, stats: [], adjacent: [], x: 1, y: 0 },
      },
    };
    const oils: [string, string, string] = ['LiquidIre', 'LiquidGreed', 'LiquidIsolation'];
    const recipes = { 7302: oils, 55: oils };
    expect(getCraftAnointOptions(tree, recipes)).toEqual([]);
    for (let id = 100; id < 600; id++) tree.nodes[id] = { ...tree.nodes[7302]!, id };
    expect(getCraftAnointOptions(tree, recipes).map(o => o.passiveId)).toEqual(['55']);
  });

  it('matches names, effects and categories without changing the rune list', () => {
    const combat: CraftRuneDef = { ...aldur, id: 'combat', en: 'Shield', category: 'combat' };
    const runes = [aldur, combat];
    expect(groupCraftRunesByCategory(runes)).toEqual({ craft_rule: [], elemental_convert: [aldur], combat: [combat] });
    expect(groupCraftRunesByCategory(runes, 'ALDUR fire').combat).toEqual([]);
    expect(groupCraftRunesByCategory(runes, '奧杜爾 啟用 火焰').elemental_convert).toEqual([aldur]);
    expect(groupCraftRunesByCategory(runes, 'absent').combat).toEqual([]);
  });

  it('searches localized passive and reagent names and keeps the original oil IDs', () => {
    for (const query of ['  ', 'viTaLity', '活力', 'Distilled Ire', '贪婪', '憤怒', '濃縮的孤獨']) {
      expect(filterAnointOptions([anoint], query)[0]).toBe(anoint);
    }
    expect(filterAnointOptions([anoint], 'missing')).toEqual([]);
  });

  it('distinguishes the minimum quality, escalating risk and cap', () => {
    expect([19, 20, 24, 25, 29, 30, 31].map(getVaalInfuserRiskTier))
      .toEqual(['ineligible', 'medium', 'medium', 'high', 'high', 'capped', 'capped']);
  });

  it.each([
    ['en', 'Irreversible', 'Enable fire', 'Sanctified amulets cannot be anointed!', 'Vitality'],
    ['zh-CN', '不可拆卸', '激活火焰', '已圣化装备不可涂油！', '活力'],
    ['zh-TW', '不可拆卸', '啟用火焰', '已聖化裝備不可塗油！', '活力'],
  ] as const)('localizes locked runes and sanctified amulets in %s', (locale, locked, effect, warning, passive) => {
    const html = tools(locale, { itemClass: 'Amulet', sanctified: true, anoint });
    for (const tab of ['tools-panel', 'runes', 'hinekora', 'vaal-anoint', 'recombinator']) {
      expect(html).toContain(`data-testid="craft-endgame-${tab}"`);
    }
    for (const text of [locked, effect, warning, passive, '1 / 2']) expect(html).toContain(text);
    expect(html).not.toMatch(/\[[^\]]+\||>Unsocket<|>拆卸</);
    if (locale === 'zh-TW') expect(html).not.toContain('激活');
  });

  it('keeps an imported locked rune localized when it is absent from the applicable list', () => {
    const html = tools('zh-CN', { runes: ['Breath of Aldur'], lockedRunes: ['Breath of Aldur'] });
    expect(html).toContain('奥杜尔之呼吸');
    expect(html).not.toMatch(/Breath of Aldur|>拆卸</);
  });

  it('disables infusion outside eligible classes and qualities and for locked items', () => {
    const disabled = (state: object) => /<button[^>]* disabled=""[^>]*>Use Vaal Infuser<\/button>/.test(tools('en', state));
    expect(disabled({ quality: 20 })).toBe(false);
    expect(disabled({ quality: 19 })).toBe(true);
    expect(disabled({ quality: 30 })).toBe(true);
    expect(disabled({ quality: 20, itemClass: 'Ring' })).toBe(true);
    expect(disabled({ quality: 20, corrupted: true })).toBe(true);
    expect(disabled({ quality: 20, sanctified: true })).toBe(true);
  });
});

describe('Endgame impact previews', () => {
  it.each([
    ['en', 'Raises quality to 40%'], ['zh-CN', '提升品质至 40%'], ['zh-TW', '提升品質至 40%'],
  ] as const)('uses the rune-adjusted unique infuser cap in %s', (locale, copy) => {
    const html = tools(locale, { rarity: 'UNIQUE', quality: 25, runes: ["Legacy of Serle's Grit"] });
    expect(html).toContain('25% / 40%');
    expect(html).toContain(copy);
    expect(html).not.toContain('hinekora-delta-');
    expect(html).not.toContain('recombine-delta');
  });

  it('renders signed build impacts only after a calculation is available', async () => {
    const { CraftDeltaBadge } = await import('../../components/poe2/CraftingEndgameToolsPanel');
    const testId = 'hinekora-delta-exalt';
    expect(renderToStaticMarkup(createElement(CraftDeltaBadge, { testId }))).toBe('');
    const html = renderToStaticMarkup(createElement(CraftDeltaBadge, {
      testId, delta: { dpsDelta: 12, dpsDeltaPct: 1.25, ehpDelta: -1, ehpDeltaPct: -0.5 },
    }));
    expect(html).toContain(`data-testid="${testId}"`);
    expect(html).toContain('ΔDPS +1.25%');
    expect(html).toContain('ΔEHP -0.50%');
  });
});
