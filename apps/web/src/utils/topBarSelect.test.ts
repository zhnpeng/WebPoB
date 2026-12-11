import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GameId, Locale } from '@webpob/core';
import { getClassesForGame } from '@webpob/data';
import { localizeText, t } from '@webpob/i18n';
import {
  TopBarSelect,
  computeTopBarMenuPosition,
  getTopBarOptionTestId,
  isTopBarSelectFocusWithin,
  resolveTopBarSelectKeyAction,
  resolveTopBarSelectNextIndex,
  type TopBarSelectOption,
} from '../components/TopBarSelect';
import {
  HOVER_NODE_POWER_DEBOUNCE_MS,
  resolveCanvasHoverMoveAction,
} from './canvasHoverPolicy';

describe('TopBarSelect positioning, keyboard navigation, focus scope & trilingual SSR', () => {
  it('places popover below trigger and clamps within desktop and mobile viewports', () => {
    const desktop = computeTopBarMenuPosition(
      { left: 380, top: 12, bottom: 40, width: 88 },
      1440,
      860,
      { minWidth: 248 },
    );
    expect(desktop.placement).toBe('bottom');
    expect(desktop.top).toBe(44);
    expect(desktop.bottom).toBeUndefined();
    expect(desktop.left).toBe(380);
    expect(desktop.width).toBe(248);
    expect(desktop.left + desktop.width).toBeLessThanOrEqual(1440 - 8);

    const rightEdge = computeTopBarMenuPosition(
      { left: 1180, top: 12, bottom: 40, width: 92 },
      1280,
      800,
      { minWidth: 248 },
    );
    expect(rightEdge.left).toBe(1280 - 248 - 8);
    expect(rightEdge.left + rightEdge.width).toBeLessThanOrEqual(1280 - 8);

    const mobileRightEdge = computeTopBarMenuPosition(
      { left: 260, top: 180, bottom: 212, width: 120 },
      390,
      844,
      { minWidth: 240 },
    );
    expect(mobileRightEdge.left).toBe(390 - 240 - 8);
    expect(mobileRightEdge.width).toBe(240);
    expect(mobileRightEdge.left + mobileRightEdge.width).toBeLessThanOrEqual(390 - 8);
  });

  it('flips popover above trigger when space below is tight', () => {
    const flipped = computeTopBarMenuPosition(
      { left: 24, top: 720, bottom: 752, width: 160 },
      390,
      844,
      { minWidth: 224 },
    );
    expect(flipped.placement).toBe('top');
    expect(flipped.top).toBeUndefined();
    expect(flipped.bottom).toBe(844 - 720 + 4);
    expect(flipped.maxHeight).toBe(360);
  });

  it('navigates keyboard indices with wrap-around, Home, and End', () => {
    expect(resolveTopBarSelectNextIndex(0, 7, 'ArrowDown')).toBe(1);
    expect(resolveTopBarSelectNextIndex(6, 7, 'ArrowDown')).toBe(0);
    expect(resolveTopBarSelectNextIndex(0, 7, 'ArrowUp')).toBe(6);
    expect(resolveTopBarSelectNextIndex(-1, 7, 'ArrowDown')).toBe(0);
    expect(resolveTopBarSelectNextIndex(-1, 7, 'ArrowUp')).toBe(6);
    expect(resolveTopBarSelectNextIndex(3, 7, 'Home')).toBe(0);
    expect(resolveTopBarSelectNextIndex(3, 7, 'End')).toBe(6);
    expect(resolveTopBarSelectNextIndex(0, 0, 'ArrowDown')).toBeNull();
    expect(resolveTopBarSelectNextIndex(2, 7, 'KeyA')).toBeNull();
  });

  it('scopes keyboard handling to trigger/menu and dismisses without stealing focus on shortcuts or palette focus', () => {
    const optionChild = { id: 'opt-1' } as unknown as Node;
    const paletteInput = { id: 'palette-input' } as unknown as Node;
    const trigger = { contains: (node: Node | null) => node === (trigger as unknown as Node) };
    const menu = {
      contains: (node: Node | null) =>
        node === (menu as unknown as Node) || node === optionChild,
    };

    expect(isTopBarSelectFocusWithin(trigger as unknown as EventTarget, trigger, menu)).toBe(true);
    expect(isTopBarSelectFocusWithin(optionChild as unknown as EventTarget, trigger, menu)).toBe(true);
    expect(isTopBarSelectFocusWithin(paletteInput as unknown as EventTarget, trigger, menu)).toBe(false);
    expect(isTopBarSelectFocusWithin(null, trigger, menu)).toBe(false);

    // Ctrl+K / Cmd+K while open must dismiss without preventing default or stealing focus
    expect(
      resolveTopBarSelectKeyAction({
        open: true,
        key: 'k',
        ctrlKey: true,
        focusWithin: true,
      }),
    ).toEqual({ type: 'close', restoreFocus: false, preventDefault: false });
    expect(
      resolveTopBarSelectKeyAction({
        open: true,
        key: 'k',
        metaKey: true,
        focusWithin: true,
      }),
    ).toEqual({ type: 'close', restoreFocus: false, preventDefault: false });

    // Space typed in an external focused input (e.g. Command Palette) must NEVER commit or steal focus
    expect(
      resolveTopBarSelectKeyAction({
        open: true,
        key: ' ',
        focusWithin: false,
      }),
    ).toEqual({ type: 'close', restoreFocus: false, preventDefault: false });

    // Focused combobox trigger opens cleanly on ArrowDown/ArrowUp (mixed pointer -> keyboard flow)
    expect(
      resolveTopBarSelectKeyAction({
        open: false,
        key: 'ArrowDown',
        focusWithin: true,
      }),
    ).toEqual({ type: 'open', direction: 'down' });
    expect(
      resolveTopBarSelectKeyAction({
        open: true,
        key: 'Enter',
        focusWithin: true,
      }),
    ).toEqual({ type: 'commit' });
    expect(
      resolveTopBarSelectKeyAction({
        open: true,
        key: 'Escape',
        focusWithin: true,
      }),
    ).toEqual({ type: 'close', restoreFocus: true, preventDefault: true });
    expect(
      resolveTopBarSelectKeyAction({
        open: true,
        key: 'Tab',
        focusWithin: true,
      }),
    ).toEqual({ type: 'close', restoreFocus: false, preventDefault: false });
  });

  it('generates stable option test IDs including empty none value', () => {
    expect(getTopBarOptionTestId('topbar-class-select', 'Ranger')).toBe(
      'topbar-class-select-option-Ranger',
    );
    expect(getTopBarOptionTestId('topbar-ascendancy-select', '')).toBe(
      'topbar-ascendancy-select-option-none',
    );
    expect(getTopBarOptionTestId('bloodline-ascendancy-select', 'bloodline_aul')).toBe(
      'bloodline-ascendancy-select-option-bloodline_aul',
    );
  });

  it('renders accessible custom combobox button with clickable label across both games and all three locales (zero native select)', () => {
    const games: GameId[] = ['poe1', 'poe2'];
    const locales: Locale[] = ['en', 'zh-CN', 'zh-TW'];

    for (const game of games) {
      const classes = getClassesForGame(game);
      expect(classes.length).toBeGreaterThanOrEqual(6);
      const firstClass = classes[0]!;
      for (const locale of locales) {
        const options: TopBarSelectOption[] = classes.map((c) => ({
          value: c.id,
          label: localizeText(c.name, locale),
          sublabel: c.ascendancies.map((a) => localizeText(a.name, locale)).join(' · '),
        }));
        const html = renderToStaticMarkup(
          createElement(TopBarSelect, {
            testId: 'topbar-class-select',
            ariaLabel: t(locale, 'topbar.class'),
            prefixLabel: t(locale, 'topbar.class'),
            value: firstClass.id,
            options,
            onChange: () => {},
          }),
        );
        expect(html).not.toContain('<select');
        expect(html).toContain('role="combobox"');
        expect(html).toContain('aria-haspopup="listbox"');
        expect(html).toContain('aria-expanded="false"');
        expect(html).toContain('data-testid="topbar-class-select"');
        expect(html).toContain(`data-value="${firstClass.id}"`);
        expect(html).toContain('<label');
        expect(html).toContain(`>${t(locale, 'topbar.class')}</label>`);
        expect(html).toContain(localizeText(firstClass.name, locale));
        // Must never leak PoE 2 markup tags in Chinese locales
        expect(html).not.toMatch(/\[[^|\]]+\|[^\]]+\]/);
      }
    }
  });
});

describe('PassiveTreeCanvas hover mousemove & worker debounce policy', () => {
  it('uses a non-zero debounce window for worker node power calculation', () => {
    expect(HOVER_NODE_POWER_DEBOUNCE_MS).toBeGreaterThanOrEqual(50);
    expect(HOVER_NODE_POWER_DEBOUNCE_MS).toBeLessThanOrEqual(150);
  });

  it('never updates mousePos on empty canvas space or canvas dragging', () => {
    const emptyIdle = resolveCanvasHoverMoveAction({
      isDragging: false,
      hasClusterHit: false,
      hitNodeId: null,
      tooltipOverflowing: false,
      currentHoveredNodeId: null,
    });
    expect(emptyIdle).toEqual({
      updateMousePos: false,
      mode: 'empty',
      clearHoveredNode: false,
    });

    const emptyLeavingNode = resolveCanvasHoverMoveAction({
      isDragging: false,
      hasClusterHit: false,
      hitNodeId: null,
      tooltipOverflowing: false,
      currentHoveredNodeId: 12345,
    });
    expect(emptyLeavingNode).toEqual({
      updateMousePos: false,
      mode: 'empty',
      clearHoveredNode: true,
    });

    const dragging = resolveCanvasHoverMoveAction({
      isDragging: true,
      hasClusterHit: false,
      hitNodeId: 12345,
      tooltipOverflowing: false,
      currentHoveredNodeId: 12345,
    });
    expect(dragging).toEqual({
      updateMousePos: false,
      mode: 'drag',
      clearHoveredNode: false,
    });
  });

  it('updates mousePos only when hovering an active node or cluster node, and freezes during overflow grace', () => {
    expect(
      resolveCanvasHoverMoveAction({
        isDragging: false,
        hasClusterHit: false,
        hitNodeId: 4203,
        tooltipOverflowing: false,
        currentHoveredNodeId: null,
      }),
    ).toEqual({
      updateMousePos: true,
      mode: 'node',
      clearHoveredNode: false,
    });

    expect(
      resolveCanvasHoverMoveAction({
        isDragging: false,
        hasClusterHit: true,
        hitNodeId: null,
        tooltipOverflowing: false,
        currentHoveredNodeId: 4203,
      }),
    ).toEqual({
      updateMousePos: true,
      mode: 'cluster',
      clearHoveredNode: true,
    });

    expect(
      resolveCanvasHoverMoveAction({
        isDragging: false,
        hasClusterHit: false,
        hitNodeId: null,
        tooltipOverflowing: true,
        currentHoveredNodeId: 4203,
      }),
    ).toEqual({
      updateMousePos: false,
      mode: 'grace',
      clearHoveredNode: false,
    });
  });
});
