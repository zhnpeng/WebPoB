import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSampleBuild } from '@webpob/data';

vi.hoisted(() => {
  vi.stubGlobal('__APP_VERSION__', '0.9.76');
  vi.stubGlobal('__GIT_SHA__', '0000000');
  vi.stubGlobal('__BUILT_AT__', '2026-01-01T00:00:00Z');
});

vi.mock('../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});

import { useWebPobStore } from '../store/useWebPobStore';
import { TopBar } from '../components/TopBar';
import { ImportExportTab } from '../components/ImportExportTab';
import { NotesTab } from '../components/NotesTab';

const webRoot = path.resolve(__dirname, '../..');

afterEach(() => {
  useWebPobStore.setState(useWebPobStore.getInitialState(), true);
});

describe('Scheme A (Obsidian & Champagne Gold Astrolabe) UI & Editor Contract', () => {
  it('defines Scheme A palette tokens, field states, and static assets without disabling SW', () => {
    const indexCss = fs.readFileSync(path.join(webRoot, 'src/index.css'), 'utf8');
    const workspaceCss = fs.readFileSync(path.join(webRoot, 'src/workspace.css'), 'utf8');
    const indexHtml = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(webRoot, 'public/manifest.webmanifest'), 'utf8'));

    expect(fs.existsSync(path.join(webRoot, 'public/webpob.svg'))).toBe(true);
    expect(fs.existsSync(path.join(webRoot, 'src/assets/tree-sky.webp'))).toBe(false);
    const treeCanvasTsx = fs.readFileSync(path.join(webRoot, 'src/components/PassiveTreeCanvas.tsx'), 'utf8');
    expect(treeCanvasTsx).not.toContain('tree-sky.webp');
    expect(treeCanvasTsx).toContain("ctx.fillStyle = '#0b0e14';");

    // Core surface & ink tokens
    expect(indexCss).toContain('--paper: #0b0e14;');
    expect(indexCss).toContain('--plate: #131822;');
    expect(indexCss).toContain('--high: #1a2130;');
    expect(indexCss).toContain('--line: #2b3343;');
    expect(indexCss).toContain('--ink: #eef0f5;');
    expect(indexCss).toContain('--muted: #a0aabc;');
    expect(indexCss).toContain('--soft: #8c98ac;');
    expect(indexCss).toContain('--accent: #e8bd7e;');
    expect(indexCss).toContain('--lit: #ffe4b9;');
    expect(indexCss).toContain('--cta: linear-gradient(#f4d6a5, #dcb278);');
    expect(indexCss).toContain('--deep: #201608;');

    // Field state tokens & rules (normal, hover, focus/expanded, invalid, readonly, disabled)
    expect(indexCss).toContain('--field: #0d1119;');
    expect(indexCss).toContain('--f-edge: #364155;');
    expect(indexCss).toContain('--f-over: #62718a;');
    expect(indexCss).toContain('--f-bg: #121924;');
    expect(indexCss).toContain('--error: #ff8c91;');
    expect(indexCss).toContain('aria-invalid="true"');
    expect(indexCss).toContain('[readonly]');
    expect(indexCss).toContain('.pob-input:disabled');

    // Compact TopBar level, elevated panel specificity, 36px tree search & 140px import editor rules
    expect(workspaceCss).toContain('appearance: textfield;');
    expect(workspaceCss).toContain('.pob-panel.pob-sidebar-hero');
    expect(workspaceCss).toContain('.pob-panel.pob-import-source');
    expect(workspaceCss).toContain('height: 30px;');
    expect(workspaceCss).toContain('height: 36px;');
    expect(workspaceCss).toContain('min-height: 140px;');
    expect(workspaceCss).toContain('line-height: 1.72;');

    // Boot HTML & manifest alignment
    expect(indexHtml).toContain('content="#0b0e14"');
    expect(indexHtml).toContain('href="/webpob.svg"');
    expect(manifest.background_color).toBe('#0b0e14');
    expect(manifest.theme_color).toBe('#0b0e14');
    expect(manifest.icons[0]?.src).toBe('/webpob.svg');
  });

  it.each(['poe1', 'poe2'] as const)('preserves TopBar breakpoints, level width, and editor tools for %s across locales', game => {
    for (const locale of ['zh-CN', 'zh-TW', 'en'] as const) {
      const sample = getSampleBuild(game);
      useWebPobStore.setState({ build: { ...sample, level: 100 }, locale });

      const topbarHtml = renderToStaticMarkup(createElement(() => TopBar({ onOpenCommandPalette: () => undefined })));
      expect(topbarHtml).toMatch(/^<header class="h-12 shrink-0 pob-header /);
      expect(topbarHtml).toContain('flex lg:hidden');
      expect(topbarHtml).toContain('hidden lg:flex');
      expect(topbarHtml).toContain('pob-meta');
      expect(topbarHtml).toContain('min-[1536px]:w-[52px]');
      expect(topbarHtml).toContain('value="100"');
      expect(topbarHtml).toContain('pob-primary');
      expect(topbarHtml).toContain('Ctrl/Cmd+K');
      expect(topbarHtml).toContain('Ctrl/Cmd+Z');
      expect(topbarHtml).toContain('Ctrl/Cmd+Y');

      const importHtml = renderToStaticMarkup(createElement(ImportExportTab));
      expect(importHtml).toContain('pob-import-source');
      expect(importHtml).toContain('pob-import-textarea');
      expect(importHtml).toContain('data-testid="main-build-import-input"');
      expect(importHtml).toMatch(/<textarea[^>]*\breadonly\b/i);

      const notesHtml = renderToStaticMarkup(createElement(NotesTab));
      expect(notesHtml).toContain('pob-notes-editor');
      expect(notesHtml).toContain('pob-notes-preview');
    }
  });
});
