import { readFileSync } from 'node:fs';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '@webpob/core';
import type { Poe2TimelessMinimapModel } from '../../utils/poe2/poe2TimelessMinimap';
import type { TreeNodeSpriteManifest } from '../../utils/treeNodeSprites';
import { Poe2TimelessRadiusMinimap, type Poe2TimelessRadiusMinimapProps } from './Poe2TimelessRadiusMinimap';

const hook = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: () => [hook.current, (value: unknown) => { hook.current = value; }],
}));

const sprites: TreeNodeSpriteManifest = JSON.parse(readFileSync(
  new URL('../../../public/data/sprites/poe2-tree-sprites.json', import.meta.url), 'utf8',
));

const model: Poe2TimelessMinimapModel = {
  size: 320, centerX: 160, centerY: 160, radiusPx: 142, socketNodeId: 1,
  notableCount: 2, selectedNotableCount: 1, allocatedNotableCount: 1,
  edges: [{ fromId: 1, toId: 2, x1: 160, y1: 160, x2: 240, y2: 160, allocated: true }],
  nodes: [
    {
      nodeId: 1, kind: 'socket', x: 160, y: 160, xPct: 50, yPct: 50,
      allocated: true, selected: false, originalName: 'Jewel Socket', originalStats: [],
    },
    {
      nodeId: 2, kind: 'notable', x: 240, y: 160, xPct: 75, yPct: 50,
      allocated: true, selected: true, originalName: 'Original Notable', originalStats: ['12% increased Armour'],
      replacementName: 'Spiritkeeper', replacementStats: ['One\nTwo', 'Three', 'Four', 'Five'],
      matched: true, source: 'desecrated_override', overrideSlot: 1, iconKey: 'AbyssIntNotable',
    },
    {
      nodeId: 3, kind: 'notable', x: 80, y: 240, xPct: 25, yPct: 75,
      allocated: false, selected: false, originalName: 'Another Notable', originalStats: ['+10 to Strength'],
      replacementName: 'Unfiltered Brutality', replacementStats: ['8% increased Attack Damage per 10 Tribute'],
    },
    {
      nodeId: 4, kind: 'keystone', x: 240, y: 240, xPct: 75, yPct: 75,
      allocated: false, selected: false, originalName: 'Original Keystone', originalStats: [],
      replacementName: 'New Keystone', replacementStats: ['New Keystone effect'], iconKey: 'KalguuranIntKeystone',
    },
  ],
};

const activeMatch = {
  seed: 1234, totalScore: 22, matchedCounts: { spiritkeeper: 3, other: 1, raw_internal_key: 2 }, notableChanges: [],
  impact: { dpsDeltaPct: 37.6, dpsDelta: 332200, ehpDeltaPct: -0.7, lifeDelta: 40, strDexIntDelta: { str: 1, dex: 2, int: 3 } },
};

function props(overrides: Partial<Poe2TimelessRadiusMinimapProps> = {}): Poe2TimelessRadiusMinimapProps {
  return {
    model, sprites, locale: 'en', activeMatch: null, onToggleNode: vi.fn(),
    onSelectAll: vi.fn(), onSelectAllocated: vi.fn(), onClearNodes: vi.fn(),
    onToggleList: vi.fn(), listOpen: false, ...overrides,
  };
}

interface Props {
  'data-testid'?: string;
  children?: ReactNode;
  onClick?: () => void;
  onMouseEnter?: () => void;
  onFocus?: () => void;
}

function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  if (typeof node.type === 'function') {
    return elements((node.type as (props: Props) => ReactNode)(node.props));
  }
  return [node, ...elements(node.props.children)];
}

function render(props: Poe2TimelessRadiusMinimapProps) {
  const tree = Poe2TimelessRadiusMinimap(props);
  const nodes = elements(tree);
  const html = renderToStaticMarkup(tree);
  const find = (key: string) => {
    const node = nodes.find(element => element.props['data-testid'] === `poe2-timeless-${key}`);
    if (!node) throw new Error(`Missing minimap element ${key}`);
    return node;
  };
  return { html, find, nodes };
}

beforeEach(() => { hook.current = null; });

describe('PoE 2 Timeless Radius Minimap', () => {
  it('renders the search scope, inspects and toggles notables, and wires the selection controls', () => {
    const input = props();
    const view = render(input);
    expect(view.html).toContain('Your Passives in Radius');
    expect(view.html).toContain('1 allocated notable');
    expect(view.html).toContain('1 / 2');
    expect(view.html).toContain('Select a passive to see its effects.');
    expect(view.html).not.toContain('poe2-timeless-icons.jpg');
    expect(view.find('minimap-node-2').props).toMatchObject({
      'aria-label': 'Original Notable', 'aria-pressed': true, style: { left: '75%', top: '50%' },
    });
    expect(view.find('minimap-node-3').props).toMatchObject({ 'aria-pressed': false });
    expect(view.find('minimap-node-4').props).toMatchObject({ 'aria-pressed': false });
    view.find('minimap-node-2').props.onClick!();
    expect(input.onToggleNode).toHaveBeenCalledExactlyOnceWith(2);
    const focused = render(input);
    expect(renderToStaticMarkup(focused.find('minimap-detail'))).toContain('12% increased Armour');
    focused.find('minimap-node-4').props.onFocus!();
    expect(renderToStaticMarkup(render(input).find('minimap-detail'))).toContain('Original Keystone');
    expect(input.onToggleNode).toHaveBeenCalledTimes(1);
    for (const [label, callback] of [['Select all', input.onSelectAll], ['Allocated only', input.onSelectAllocated], ['Clear', input.onClearNodes]] as const) {
      focused.nodes.find(node => node.type === 'button' && node.props.children === label)!.props.onClick!();
      expect(callback).toHaveBeenCalledOnce();
    }
    focused.find('minimap-list-btn').props.onClick!();
    expect(input.onToggleList).toHaveBeenCalledOnce();
    expect(focused.find('minimap-list-btn').props).toMatchObject({ 'aria-expanded': false });
    expect(render({ ...input, listOpen: true }).find('minimap-list-btn').props).toMatchObject({ 'aria-expanded': true });
  });

  it('renders official sprite art and the impact and matched summaries with seed navigation and actions', () => {
    const input = props({
      activeMatch, activeMatchIndex: 1, totalMatches: 3, isPicked: true, canEquip: true,
      onPrevMatch: vi.fn(), onNextMatch: vi.fn(), onTogglePick: vi.fn(), onCopySeedText: vi.fn(), onEquipSeed: vi.fn(),
      modLookup: new Map([['spiritkeeper', { displayName: '[Spirit|Spiritkeeper]', icon: 'AbyssIntNotable' }]]),
    });
    const view = render(input);
    expect(view.html).toContain('Seed #1234');
    expect(view.html).toContain('+37.6%');
    expect(view.html).toContain('(+332.2k)');
    expect(view.html).toContain('−0.7%');
    expect(view.html).toContain('+40');
    expect(view.html).toContain('×3');
    expect(view.html).not.toMatch(/raw_internal_key|\[Spirit\||violet-/);
    const node = view.find('minimap-node-2');
    expect(node.props).toMatchObject({ 'aria-label': 'Original Notable → Spiritkeeper' });
    expect(node.props).toHaveProperty('aria-pressed', undefined);
    expect(renderToStaticMarkup(node)).toContain('poe2-timeless-icons.jpg');
    const detail = renderToStaticMarkup(view.find('minimap-detail'));
    expect(detail).toContain('poe2-timeless-icons.jpg');
    expect(detail).toContain('Desecrated override');
    expect(detail).toContain('Matched target');
    expect(detail).toContain('Allocated');
    expect(detail).toContain('<li>Four</li>');
    expect(detail).not.toContain('Five');

    node.props.onClick!();
    expect(input.onToggleNode).not.toHaveBeenCalled();
    view.find('minimap-node-3').props.onMouseEnter!();
    expect(renderToStaticMarkup(render(input).find('minimap-detail'))).toContain('Unfiltered Brutality');
    expect(renderToStaticMarkup(render({ ...input, activeMatch: { ...activeMatch, seed: 2345 } }).find('minimap-detail'))).toContain('Spiritkeeper');

    for (const [action, expected] of [
      ['prev', input.onPrevMatch], ['next', input.onNextMatch], ['pick', input.onTogglePick],
      ['copy', input.onCopySeedText], ['equip', input.onEquipSeed],
    ] as const) {
      const button = view.find(`preview-${action}`);
      expect(button.props).toMatchObject({ disabled: false });
      button.props.onClick!();
      expect(expected).toHaveBeenCalledExactlyOnceWith(...(action === 'prev' || action === 'next' ? [] : [1234]));
    }
    expect(view.find('preview-pick').props).toMatchObject({ 'aria-pressed': true });
    const first = render({ ...input, activeMatchIndex: 0, canEquip: false, copiedSeed: 1234 });
    expect(first.find('preview-prev').props).toMatchObject({ disabled: true });
    expect(first.find('preview-equip').props).toMatchObject({ disabled: true });
    expect(first.html).toContain('Copied');
    const last = render({ ...input, activeMatchIndex: 2 });
    expect(last.find('preview-next').props).toMatchObject({ disabled: true });
  });

  it.each([
    ['en', 'Your Passives in Radius', 'Seed #1234', 'Est. DPS', 'Est. EHP', 'Copy', 'Equip'],
    ['zh-CN', '当前插槽天赋范围', '种子 #1234', '预估秒伤', '预估生存', '复制', '装备'],
    ['zh-TW', '目前插槽天賦範圍', '種子 #1234', '預估秒傷', '預估生存', '複製', '裝備'],
  ] as const)('uses localized control text in %s', (locale: Locale, title, ...labels) => {
    expect(render(props({ locale })).html).toContain(title);
    const preview = render(props({ locale, activeMatch })).html;
    for (const label of labels) expect(preview).toContain(label);
    expect(preview).not.toContain('violet-');
  });

  it('renders official AbyssJewelNode sprite and inspectable Tribute details for Undying Hate small passives', () => {
    const withSmalls: Poe2TimelessMinimapModel = {
      ...model,
      nodes: [
        ...model.nodes,
        {
          nodeId: 32964, kind: 'small', x: 120, y: 120, xPct: 37.5, yPct: 37.5,
          allocated: true, selected: false, originalName: 'Small Passive', originalStats: ['8% increased Armour'],
          iconKey: 'AbyssJewelNode', source: 'tribute', replacementName: 'Tribute', replacementStats: ['+5 to Tribute'],
        },
        {
          nodeId: 46628, kind: 'small', x: 140, y: 120, xPct: 43.75, yPct: 37.5,
          allocated: true, selected: false, originalName: 'Attribute', originalStats: ['+5 to any Attribute'],
          source: 'tribute', replacementName: 'Attribute (+3 Tribute)', replacementStats: ['+5 to any Attribute', '+3 to Tribute'],
        },
      ],
    };
    const input = props({ model: withSmalls, activeMatch });
    const view = render(input);
    const smallNode = view.find('minimap-node-32964');
    expect(renderToStaticMarkup(smallNode)).toContain('poe2-timeless-icons.jpg');
    smallNode.props.onClick!();
    expect(renderToStaticMarkup(render(input).find('minimap-detail'))).toContain('+5 to Tribute');

    const attrNode = view.find('minimap-node-46628');
    attrNode.props.onClick!();
    const attrDetail = renderToStaticMarkup(render(input).find('minimap-detail'));
    expect(attrDetail).toContain('+3 to Tribute');
    expect(attrDetail).toContain('+5 to any Attribute');
  });
});
