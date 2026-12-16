import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Locale } from '@webpob/core';
import { createEmptyBuild, getGemById } from '@webpob/data';
import { createEmptyCalcOutput } from '../utils/emptyCalcOutput';
import { BuildOverview } from './BuildOverview';

const store = vi.hoisted(() => ({
  locale: 'en' as Locale,
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  calcReady: true,
  dataLoading: false,
  treeRevision: 0,
  setActiveTab: vi.fn(),
}));
const gemIconCalls = vi.hoisted(() => [] as Array<{ game: string; gemId: string }>);

vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => store }));
vi.mock('./BuildInspector', () => ({ useBuildInspector: () => vi.fn() }));
vi.mock('@webpob/calc/diagnostics', () => ({ analyzeBuildDiagnostics: () => [] }));
vi.mock('./GemIcon', () => ({
  GemIcon: (props: { game: string; gemId: string; name: string }) => {
    gemIconCalls.push({ game: props.game, gemId: props.gemId });
    return createElement('span', { 'data-mock-gem-icon': props.gemId }, props.name);
  },
}));

describe('BuildOverview gem icon canonical ID resolution', () => {
  beforeEach(() => {
    gemIconCalls.length = 0;
    store.locale = 'en';
    vi.stubGlobal('__APP_VERSION__', '0.0.0-test');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('passes canonical gem definition IDs to GemIcon even when a build stores an alias gemId', () => {
    const spark = getGemById('poe2', 'Spark');
    expect(spark?.id).toBe('poe2_spark');
    const build = createEmptyBuild('poe2');
    build.skills = [
      {
        id: 'sg-1',
        label: 'Main',
        enabled: true,
        gems: [
          {
            instanceId: 'g-1',
            gemId: 'Spark',
            nameSpec: 'Spark',
            level: 20,
            quality: 0,
            enabled: true,
          },
        ],
      },
    ];
    build.mainSkillGroupId = 'sg-1';
    store.build = build;
    store.calc = createEmptyCalcOutput(build);

    const html = renderToStaticMarkup(createElement(BuildOverview));
    expect(html).toContain('data-gem-slot="poe2_spark"');
    expect(gemIconCalls).toContainEqual({ game: 'poe2', gemId: 'poe2_spark' });
  });
});
