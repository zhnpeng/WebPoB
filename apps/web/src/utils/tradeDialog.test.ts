import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KeyboardEvent } from 'react';
import { handleTradeDialogKey } from './tradeDialog';

afterEach(() => vi.unstubAllGlobals());
describe('scoped trade dialog keyboard routing', () => {
  function fixture(key: string, shiftKey = false) {
    const first = { focus: vi.fn(), closest: () => null }, last = { focus: vi.fn(), closest: () => null };
    const root = { querySelectorAll: () => [first, last], focus: vi.fn() };
    const event = { key, shiftKey, currentTarget: root, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    return { first, last, root, event, keydown: (close = vi.fn()) => handleTradeDialogKey(event as unknown as KeyboardEvent<HTMLElement>, close) };
  }
  it('closes only the active dialog on Escape and contains unrelated app shortcuts', () => {
    const escape = fixture('Escape'), close = vi.fn();
    escape.keydown(close); expect(close).toHaveBeenCalledOnce(); expect(escape.event.stopPropagation).toHaveBeenCalledOnce();
    expect(escape.event.preventDefault).toHaveBeenCalledOnce();
    const shortcut = fixture('k'); shortcut.keydown(close);
    expect(close).toHaveBeenCalledOnce(); expect(shortcut.event.stopPropagation).toHaveBeenCalledOnce();
    expect(shortcut.event.preventDefault).not.toHaveBeenCalled();
  });
  it('wraps forward/backward Tab without leaving the active dialog', () => {
    const forward = fixture('Tab'); vi.stubGlobal('document', { activeElement: forward.last }); forward.keydown();
    expect(forward.first.focus).toHaveBeenCalledOnce(); expect(forward.event.preventDefault).toHaveBeenCalledOnce();
    const backward = fixture('Tab', true); vi.stubGlobal('document', { activeElement: backward.first }); backward.keydown();
    expect(backward.last.focus).toHaveBeenCalledOnce(); expect(backward.event.preventDefault).toHaveBeenCalledOnce();
  });
});
