import { createElement, isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeBuildToPobCode } from '@webpob/codec';
import { createEmptyBuild } from '@webpob/data';
import { t } from '@webpob/i18n';
import { ImportExportTab } from '../components/ImportExportTab';
import { ItemsTab } from '../components/ItemsTab';
import { NotesTab } from '../components/NotesTab';
import { useWebPobStore } from '../store/useWebPobStore';

// Retain parent state between server renders to exercise the actual form handlers in Node.
const hooks = vi.hoisted(() => ({ cursor: 0, values: [] as unknown[] }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState(initial: unknown) {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: unknown) => {
      hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value;
    }];
  },
}));

afterEach(() => {
  hooks.values = [];
  vi.unstubAllGlobals();
});

type Control = ReactElement<Record<string, any>>;
function renderControls(Tab: () => ReactElement) {
  const controls: Control[] = [];
  function collect(node: unknown) {
    if (Array.isArray(node)) node.forEach(collect);
    if (isValidElement<Control['props']>(node)) {
      controls.push(node);
      collect(node.props.children);
    }
  }
  renderToStaticMarkup(createElement(() => {
    hooks.cursor = 0;
    collect(Tab());
    return null;
  }));
  return controls;
}

const { locale } = useWebPobStore.getInitialState();
function importForm() {
  const controls = renderControls(ImportExportTab);
  const byId = (id: string) => controls.find(el => el.props['data-testid'] === id)?.props;
  return {
    input: byId('main-build-import-input')!,
    submit: controls.find(el => el.type === 'button' && String(el.props.className || '').includes('pob-primary'))?.props,
    paste: byId('import-paste-clipboard-btn')!,
    badge: byId('import-input-kind-badge'),
    alert: controls.find(el => el.props.role === 'alert')?.props.children,
  };
}

describe('build import feedback', () => {
  it('keeps the three instructions beside a muted gold rule', () => {
    const guide = renderControls(ImportExportTab).find(el => el.props['data-testid'] === 'poe-ninja-import-guide')!;
    expect(guide.props.className).toContain('border-l-2 border-[#6d5b41]');
    expect(guide.props.className).not.toContain('bg-sky-950');
    const html = renderToStaticMarkup(guide);
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(html).toContain('Copy PoB code');
    expect(html).toContain('marker:text-[#cfb083]');
  });

  it.each(['denied', 'empty'])('reports a %s clipboard without invalidating a valid code', async reason => {
    const code = encodeBuildToPobCode(createEmptyBuild('poe2'));
    const readText = reason === 'denied' ? vi.fn().mockRejectedValue(new Error('Blocked')) : vi.fn().mockResolvedValue('  ');
    vi.stubGlobal('navigator', { clipboard: { readText } });
    importForm().input.onChange({ target: { value: code } });
    importForm().paste.onClick();
    await vi.waitFor(() => expect(importForm().alert).toBeTruthy());
    const { input, badge } = importForm();
    expect(readText).toHaveBeenCalledOnce();
    expect(input.value).toBe(code);
    expect(badge?.children).toContain('PoB');
    expect(input['aria-invalid']).toBeUndefined();
  });

  it.each(['denied', 'empty'])('preserves aria-invalid on a known parse error across repeated %s clipboard reads', async reason => {
    const readText = reason === 'denied' ? vi.fn().mockRejectedValue(new Error('Blocked')) : vi.fn().mockResolvedValue('  ');
    vi.stubGlobal('navigator', { clipboard: { readText } });
    importForm().input.onChange({ target: { value: 'invalid code!' } });
    importForm().submit!.onClick();
    await vi.waitFor(() => expect(importForm().input['aria-invalid']).toBe(true));
    for (const call of [1, 2]) {
      importForm().paste.onClick();
      await vi.waitFor(() => expect(readText).toHaveBeenCalledTimes(call));
      expect(importForm().input.value).toBe('invalid code!');
      expect(importForm().input['aria-invalid']).toBe(true);
    }
    importForm().input.onChange({ target: { value: '' } });
    expect(importForm().input['aria-invalid']).toBeUndefined();
  });

  it.each(['  ', 'invalid code!'])('marks empty or unparseable content invalid (%s)', async text => {
    vi.stubGlobal('navigator', { clipboard: { readText: async () => text } });
    importForm().paste.onClick();
    await vi.waitFor(() => expect(importForm().input['aria-invalid']).toBe(true));
    if (text.trim()) expect(importForm().alert).toContain(t(locale, 'import.error'));
  });
});

it.each(['items.loadExampleZh', 'items.loadExampleEn'] as const)('%s clears the failed item paste', example => {
  const button = (label: string) => renderControls(ItemsTab).find(el => el.type === 'button' && el.props.children === label)!;
  const input = () => renderControls(ItemsTab).find(el => el.props.placeholder === t(locale, 'items.pastePlaceholder'))!;
  button(t(locale, 'items.parseOnly')).props.onClick();
  expect(input().props['aria-invalid']).toBe(true);
  button(t(locale, example)).props.onClick();
  expect(input().props.value).toBeTruthy();
  expect(input().props['aria-invalid']).toBeUndefined();
  expect(renderControls(ItemsTab).some(el => el.props.children === t(locale, 'items.parseError'))).toBe(false);
});

it('allows both split notes panes to shrink and long URLs to wrap inside the preview', () => {
  const html = renderToStaticMarkup(createElement(NotesTab));
  expect(html.match(/flex-1 flex flex-col min-h-0 min-w-0/g)).toHaveLength(2);
  expect(html).not.toContain('min-h-[260px]');
  expect(html).toMatch(/pob-notes-preview[^"]*min-w-0[^"]*overflow-y-auto min-h-0 \[overflow-wrap:anywhere\]/);
  expect(html).toMatch(/pob-notes-editor[^"]*min-h-0[^"]*md:text-\[14px\]/);
});
