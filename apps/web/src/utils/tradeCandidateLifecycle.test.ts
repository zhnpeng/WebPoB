import { createEmptyCalcOutput as emptyOutput } from './emptyCalcOutput';
import { withCandidateContext } from './testSupport/candidateContext';
const createEmptyCalcOutput = (build: Parameters<typeof emptyOutput>[0]) => withCandidateContext(emptyOutput(build), build);
vi.mock('@webpob/calc/localItem', () => import('../../../../packages/calc/src/localItem'));
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { createEmptyBuild } from '@webpob/data';
import { type Build, type CalcOutput, type Locale } from '@webpob/core';
import { GearSummaryDrawer } from '../components/GearSummaryDrawer';
import { ItemCompareModal } from '../components/ItemCompareModal';
import { calculateBatchInWorker } from '../workers/calcWorkerClient';
import fs from 'node:fs';
import { registerBaseItems, registerLocaleOverlay, getLocalizedBaseName, type CompactBaseItemsPayload, type LocaleOverlayPack } from '@webpob/data';

// Execute the actual modal's hook/effect lifecycle without a browser dependency.
// Effects run after render; callers can observe the intermediate render before cleanup.
const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as any[], effects: [] as Array<() => void>, dirty: false }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[index], (next: any) => {
      const value = typeof next === 'function' ? next(hooks.slots[index]) : next;
      if (!Object.is(value, hooks.slots[index])) { hooks.slots[index] = value; hooks.dirty = true; }
    }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.slots)) hooks.slots[index] = { current: initial }; return hooks.slots[index]; },
  useMemo: (factory: () => unknown, deps: unknown[]) => {
    const index = hooks.cursor++;
    const previous = hooks.slots[index];
    if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) hooks.slots[index] = { deps, value: factory() };
    return hooks.slots[index].value;
  },
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    const index = hooks.cursor++;
    const previous = hooks.slots[index];
    if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
      hooks.slots[index] = { deps, cleanup: previous?.cleanup };
      hooks.effects.push(() => { previous?.cleanup?.(); hooks.slots[index].cleanup = effect(); });
    }
  },
}));
const dialogFocus = vi.hoisted(() => ({ current: null as any }));
vi.mock('./tradeDialog', () => ({ useTradeDialogFocus: () => dialogFocus, handleTradeDialogKey: vi.fn() }));
vi.mock('../workers/calcWorkerClient', () => ({ calculateBatchInWorker: vi.fn() }));
const store = { build: createEmptyBuild('poe1'), locale: 'en' as Locale, calcReady: true, dataLoading: false, treeRevision: 0, calc: createEmptyCalcOutput(createEmptyBuild('poe1')), ensureSecondaryDataLoaded: vi.fn(), addItem: vi.fn(), socketJewel: vi.fn() };
const observers = new Set<(next: typeof store, previous: typeof store) => void>();
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: Object.assign(() => store, {
  getState: () => store,
  subscribe: (listener: (next: typeof store, previous: typeof store) => void) => { observers.add(listener); return () => observers.delete(listener); },
}) }));
function publish(patch: Partial<typeof store>) {
  const previous = { ...store };
  Object.assign(store, patch);
  for (const listener of observers) listener(store, previous);
}

type Props = Parameters<typeof ItemCompareModal>[0];
let props: Props;
let rendered: ReactElement | null;
let renderComponent: () => ReactElement | null;
const requests: Array<{ builds: Array<{ key: string; build: Build }>; resolve: (outputs: Record<string, CalcOutput>) => void; reject: (error: Error) => void }> = [];

function render(flushEffects = true) {
  do {
    hooks.dirty = false; hooks.cursor = 0;
    rendered = renderComponent();
    if (!flushEffects) break;
    for (const effect of hooks.effects.splice(0)) effect();
  } while (hooks.dirty);
  return rendered;
}
function elements(node: any): any[] {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  return [node, ...elements(node.props?.children ?? null)];
}
function text(node: any): string {
  if (Array.isArray(node)) return node.map(text).join(' ');
  if (node && typeof node === 'object') return text(node.props?.children ?? null);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
function edit(value: string) {
  elements(rendered).find(el => el.type === 'textarea' && el.props.rows === 6)!.props.onChange({ target: { value } });
}
function complete(index: number, gain: number) {
  const request = requests[index]!;
  const baseline = createEmptyCalcOutput(request.builds[0]!.build), candidate = createEmptyCalcOutput(request.builds[1]!.build);
  candidate.defence.life = baseline.defence.life + gain;
  request.resolve({ baseline, candidate });
}
function readyDelta() { return elements(rendered).filter(el => typeof el.type === 'function' && el.type.name === 'DeltaBadge'); }

beforeEach(() => {
  for (const slot of hooks.slots) slot?.cleanup?.();
  observers.clear();
  hooks.cursor = 0; hooks.slots = []; hooks.effects = []; hooks.dirty = false;
  requests.length = 0;
  dialogFocus.current = null;
  store.addItem.mockClear(); store.socketJewel.mockClear();
  store.build = createEmptyBuild('poe1'); store.locale = 'en'; store.calcReady = true; store.dataLoading = false; store.treeRevision = 0;
  store.build.items.source = { id: 'source', name: 'Example', baseName: 'Hubris Circlet', rarity: 'RARE', slotType: 'Helmet', quality: 20, implicits: [], explicits: ['+10 to maximum Life'] };
  store.build.equipped.Helmet = 'source';
  renderComponent = () => ItemCompareModal(props);
  props = { open: true, slot: 'Helmet', onClose: vi.fn() };
  vi.mocked(calculateBatchInWorker).mockImplementation(builds => new Promise((resolve, reject) => { requests.push({ builds, resolve, reject }); }));
});

describe('actual candidate modal lifecycle with deferred worker batches', () => {
  for (const game of ['poe1', 'poe2'] as const) for (const locale of ['zh-CN', 'zh-TW'] as const) {
    it.each(['empty', 'same base', 'different base'] as const)(`${game} ${locale} canonicalizes a direct localized base in an %s editor`, mode => {
      registerBaseItems(JSON.parse(fs.readFileSync(`apps/web/public/data/${game}-bases.json`, 'utf8')) as CompactBaseItemsPayload);
      registerLocaleOverlay(game, 'zh-TW', JSON.parse(fs.readFileSync(`apps/web/public/data/${game}-i18n-zh-TW.json`, 'utf8')) as LocaleOverlayPack);
      const canonical = game === 'poe1' ? 'Hubris Circlet' : 'Ancestral Tiara';
      const other = game === 'poe1' ? 'Iron Hat' : 'Twig Circlet';
      const target = mode === 'different base' ? other : canonical;
      const alias = getLocalizedBaseName(target, locale, game);
      expect(alias).toBeTruthy();
      expect(alias).not.toBe(target);
      store.locale = locale; store.build = createEmptyBuild(game);
      const source = { id: 'source', name: 'Example', nameZh: '示例', baseName: canonical, rarity: 'RARE' as const, slotType: 'Helmet' as const,
        quality: 20, implicits: [' +10 to maximum Mana\r\n+3 to Strength '], explicits: [' +20 to maximum Life '], localStatsPrecomputed: true, armourStats: { energyShield: 777 }, rawText: 'Energy Shield: 777' };
      if (mode !== 'empty') { store.build.items.source = source; store.build.equipped.Helmet = source.id; }
      render();
      const baseInput = elements(rendered).find(el => el.type === 'input' && el.props.list === 'compare-base-types');
      baseInput.props.onChange({ target: { value: ` ${alias} ` } }); render();
      const request = requests.at(-1)!;
      const preview = request.builds[1]!.build.items[request.builds[1]!.build.equipped.Helmet!]!;
      expect(preview.baseName).toBe(target);
      expect(preview.slotType).toBe('Helmet');
      if (mode === 'same base') expect(preview).toMatchObject({ localStatsPrecomputed: true, armourStats: source.armourStats, rawText: source.rawText,
        implicits: source.implicits, explicits: source.explicits });
      else { expect(preview.localStatsPrecomputed).toBe(false); expect(preview.rawText).toBeUndefined(); expect(preview.armourStats).toBeDefined(); }
      const save = elements(rendered).find(el => el.props['data-testid'] === 'candidate-save');
      expect(save.props.disabled).toBe(false); save.props.onClick();
      expect(store.addItem).toHaveBeenCalledWith(preview, 'Helmet');
      baseInput.props.onChange({ target: { value: 'Synthetic unknown base' } }); render();
      expect(readyDelta()).toHaveLength(0);
      expect(elements(rendered).find(el => el.props['data-testid'] === 'candidate-save').props.disabled).toBe(true);
    });
  }
  it.each(['  Example  ', '   ', '\tExample\n'])(`sends the exact materialized name to preview and save for %j`, name => {
    render();
    elements(rendered).find(el => el.props['data-candidate-name']).props.onChange({ target: { value: name } }); render();
    const candidateBuild = requests.at(-1)!.builds[1]!.build;
    const preview = candidateBuild.items[candidateBuild.equipped.Helmet!]!;
    expect(preview.name).toBe('Example');
    elements(rendered).find(el => el.props['data-testid'] === 'candidate-save').props.onClick();
    expect(store.addItem).toHaveBeenCalledWith(preview, 'Helmet');
  });
  for (const game of ['poe1', 'poe2'] as const) {
  for (const entry of ['equipment', 'jewel', 'drawer'] as const) {
    it.each(['missing', 'partial', 'unavailable', 'fallback', 'wrong game', 'output game', 'failed warning', 'wrong tree', 'unknown revision', 'different revision', 'missing asset', 'unversioned R2', 'nonfinite', 'overflow'] as const)(`${game} ${entry} rejects %s context without a caller guard and keeps compatible saving`, async failure => {
      store.build = { ...store.build, game };
      if (entry === 'jewel') props = { ...props, slot: undefined, jewelSocketNodeId: 2491 };
      if (entry === 'drawer') {
        renderComponent = () => GearSummaryDrawer({ open: true, selectedSlot: 'Helmet', onClose: vi.fn(), onSelectSlot: vi.fn() });
        render();
        const open = elements(rendered).find(el => el.type === 'button' && /Paste.*compare/i.test(text(el)));
        expect(open).toBeDefined(); open.props.onClick(); render();
        const nested = elements(rendered).find(el => el.type === ItemCompareModal);
        expect(nested).toBeDefined(); props = nested.props;
        for (const slot of hooks.slots) slot?.cleanup?.();
        hooks.slots = []; hooks.effects = []; hooks.cursor = 0;
        renderComponent = () => ItemCompareModal(props);
      }
      render();
      const request = requests.at(-1)!;
      expect(request).toBeDefined();
      const baseline = createEmptyCalcOutput(request.builds[0]!.build), candidate = createEmptyCalcOutput(request.builds[1]!.build);
      if (failure === 'missing') delete candidate.context;
      if (failure === 'partial') candidate.context!.status = 'partial';
      if (failure === 'unavailable') candidate.context!.status = 'unavailable';
      if (failure === 'fallback') candidate.context!.resolvedTreeVersion = 'unresolved';
      if (failure === 'wrong game') candidate.context!.resolvedGame = game === 'poe1' ? 'poe2' : 'poe1';
      if (failure === 'output game') candidate.game = game === 'poe1' ? 'poe2' : 'poe1';
      if (failure === 'failed warning') candidate.warnings.push({ code: 'TREE_FALLBACK', message: { en: 'Synthetic failure', zh: '合成失败' } });
      if (failure === 'wrong tree') baseline.context!.requestedTreeVersion = 'unresolved';
      if (failure === 'unknown revision') candidate.context!.dataRevision = null;
      if (failure === 'different revision') candidate.context!.dataRevision = 'another-synthetic-revision';
      if (failure === 'missing asset') candidate.context!.assets.pop();
      if (failure === 'unversioned R2') { candidate.context!.status = 'partial'; candidate.context!.reasons = ['DATA_REVISION_UNKNOWN']; candidate.context!.dataRevision = null; }
      if (failure === 'nonfinite') candidate.defence.life = NaN;
      if (failure === 'overflow') { baseline.defence.life = -Number.MAX_VALUE; candidate.defence.life = Number.MAX_VALUE; }
      request.resolve({ baseline, candidate });
      for (let i = 0; i < 5; i++) await Promise.resolve();
      render();
      expect(readyDelta()).toHaveLength(0);
      expect(text(rendered)).toMatch(/unavailable|unverified|incomplete/);
      expect(elements(rendered).find(el => el.type === 'button' && /Save & (Equip|Socket)/.test(text(el))).props.disabled).toBe(false);
    });
  }
  }

  it.each(['readiness', 'build', 'locale', 'revision', 'loading', 'tree', 'game'] as const)('monotonically invalidates a published and pending pair after synchronous %s round trips', async transition => {
    render(); complete(0, 10); await Promise.resolve(); render();
    expect(readyDelta().length).toBeGreaterThan(0);
    edit('+25 to maximum Life'); render();
    const original = { build: store.build, locale: store.locale, treeRevision: store.treeRevision, calcReady: store.calcReady, dataLoading: store.dataLoading };
    if (transition === 'readiness') publish({ calcReady: false });
    if (transition === 'build') publish({ build: structuredClone(store.build) });
    if (transition === 'locale') publish({ locale: 'zh-TW' });
    if (transition === 'revision') publish({ treeRevision: 2 });
    if (transition === 'loading') publish({ dataLoading: true });
    if (transition === 'tree') publish({ build: { ...store.build, tree: { ...store.build.tree, treeVersion: 'unresolved' } } });
    if (transition === 'game') publish({ build: createEmptyBuild('poe2') });
    publish(original);
    complete(1, 999); await Promise.resolve();
    render(false); expect(readyDelta()).toHaveLength(0);
    render(); expect(requests).toHaveLength(3);
    complete(2, 30); await Promise.resolve(); render();
    expect(readyDelta().find(el => el.props.label === 'Life')?.props.delta).toBe(30);
    const count = requests.length;
    render(); render(); expect(requests).toHaveLength(count);
  });
  it('does not publish a deferred old pair after the editor is cleared', async () => {
    render(); edit('+20 to maximum Life'); render(); edit(''); render(false);
    complete(1, 999); await Promise.resolve(); expect(readyDelta()).toHaveLength(0);
    render(); complete(2, 30); await Promise.resolve(); render();
    expect(readyDelta().find(el => el.props.label === 'Life')?.props.delta).toBe(30);
  });
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('localizes default rejection in %s and allows a compatible save without numeric readiness', async locale => {
    store.locale = locale;
    render();
    const r = requests[0]!;
    r.resolve({ baseline: emptyOutput(r.builds[0]!.build), candidate: emptyOutput(r.builds[1]!.build) });
    for (let i = 0; i < 5; i++) await Promise.resolve();
    render(); expect(readyDelta()).toHaveLength(0);
    expect(text(rendered)).toContain(locale === 'en' ? 'unverified' : locale === 'zh-CN' ? '上下文未验证' : '上下文未驗證');
    publish({ calcReady: false }); render();
    const save = elements(rendered).find(el => el.props['data-testid'] === 'candidate-save');
    expect(save.props.disabled).toBe(false); save.props.onClick(); expect(store.addItem).toHaveBeenCalledOnce();
  });

  for (const game of ['poe1', 'poe2'] as const) {
    it.each([
      { label: 'packed LF', implicit: ' +10 to maximum Mana\n+3 to Strength ', explicit: '100% increased Energy Shield\n+50 to maximum Life' },
      { label: 'packed CRLF', implicit: ' +10 to maximum Mana\r\n+3 to Strength ', explicit: '100% increased Energy Shield\r\n+50 to maximum Life' },
      { label: 'packed CR', implicit: ' +10 to maximum Mana\r+3 to Strength ', explicit: '100% increased Energy Shield\r+50 to maximum Life' },
      { label: 'leading/trailing whitespace', implicit: ' \t+10 to maximum Mana\t ', explicit: ' \t100% increased Energy Shield  ' },
    ])(`compares and saves an untouched ${game} unknown precomputed base with $label, then blocks a real edit`, async representation => {
      store.build = createEmptyBuild(game);
      const source = { id: 'source', name: 'Example Unknown Crown', baseName: 'Uncatalogued Circlet', rarity: 'RARE' as const,
        slotType: 'Helmet' as const, quality: 20, implicits: [representation.implicit, ''], explicits: [representation.explicit, '  '],
        localStatsPrecomputed: true, armourStats: { energyShield: 777 }, rawText: 'Energy Shield: 777' };
      store.build.items.source = source; store.build.equipped.Helmet = source.id;
      render();
      expect(requests).toHaveLength(1);
      const candidateBuild = requests[0]!.builds[1]!.build;
      const candidate = candidateBuild.items[candidateBuild.equipped.Helmet!]!;
      expect(candidate).toMatchObject({ armourStats: { energyShield: 777 }, localStatsPrecomputed: true, rawText: source.rawText,
        implicits: source.implicits, explicits: source.explicits });
      complete(0, 0); await Promise.resolve(); render();
      expect(readyDelta().length).toBeGreaterThan(0);
      const save = elements(rendered).find(el => el.type === 'button' && text(el).includes('Save & Equip'));
      expect(save.props.disabled).toBe(false); save.props.onClick();
      expect(store.addItem).toHaveBeenCalledWith(expect.objectContaining({ localStatsPrecomputed: true, rawText: source.rawText,
        armourStats: { energyShield: 777 }, implicits: source.implicits, explicits: source.explicits }), 'Helmet');
      edit(source.explicits.join('\n').replace(/\r\n?/g, '\n').replace('100%', '200%'));
      render(false);
      expect(readyDelta()).toHaveLength(0);
      expect(elements(rendered).find(el => el.type === 'button' && text(el).includes('Save & Equip')).props.disabled).toBe(true);
      render();
      expect(requests).toHaveLength(1);
      expect(text(rendered)).toContain('local edits on unknown bases require a fresh full paste');
    });
  }

  it('rejects A after B, immediately hides B on edit and clear, then recalculates against the same captured baseline', async () => {
    render(); expect(requests).toHaveLength(1);
    edit('+20 to maximum Life'); render(); expect(requests).toHaveLength(2);
    complete(1, 20); await Promise.resolve(); render();
    expect(readyDelta().find(el => el.props.label === 'Life')?.props.delta).toBe(20);
    complete(0, 999); await Promise.resolve(); render();
    expect(readyDelta().find(el => el.props.label === 'Life')?.props.delta).toBe(20);
    edit(''); render(false); expect(readyDelta()).toHaveLength(0);
    render(); expect(requests).toHaveLength(3);
    expect(requests[2]!.builds[0]!.build.items.source!.explicits).toEqual(['+10 to maximum Life']);
    const replacement = requests[2]!.builds[1]!.build;
    expect(replacement.items[replacement.equipped.Helmet!]!.explicits).toEqual([]);
  });

  it.each(['readiness', 'data', 'build edit', 'undo', 'game', 'slot', 'locale', 'data revision', 'close'] as const)('invalidates results immediately on %s and rejects obsolete completion', async cause => {
    render(); complete(0, 10); await Promise.resolve(); render(); expect(readyDelta().length).toBeGreaterThan(0);
    edit('+25 to maximum Life'); render();
    switch (cause) {
      case 'readiness': store.calcReady = false; break;
      case 'data': store.dataLoading = true; break;
      case 'build edit': store.build = { ...store.build, level: store.build.level + 1 }; break;
      case 'undo': store.build = structuredClone(requests[0]!.builds[0]!.build); break;
      case 'game': store.build = createEmptyBuild('poe2'); break;
      case 'slot': props.slot = 'Boots'; break;
      case 'locale': store.locale = 'zh-TW'; break;
      case 'data revision': store.treeRevision++; break;
      case 'close': props.open = false; break;
    }
    render(false); expect(readyDelta()).toHaveLength(0);
    render(); complete(1, 999); await Promise.resolve(); render();
    expect(readyDelta()).toHaveLength(0);
    if (cause === 'readiness' || cause === 'data') { expect(requests).toHaveLength(2); expect(text(rendered)).toMatch(/Waiting/); }
  });

  it('never subtracts editor calc while pending and preserves the worker error on screen', async () => {
    store.calcReady = false; render(); expect(requests).toHaveLength(0); expect(text(rendered)).toMatch(/Waiting for current build/);
    store.calcReady = true; render(); expect(requests).toHaveLength(1);
    requests[0]!.reject(new Error('worker timeout')); await Promise.resolve(); await Promise.resolve(); render();
    expect(text(rendered)).toMatch(/Comparison failed: worker timeout/);
    expect(readyDelta()).toHaveLength(0);
  });

  it('pastes authoritative metadata, rejects an incompatible base and preserves default versus paste-first entry', () => {
    props.pasteFirst = true; render();
    const paste = elements(rendered).find(el => el.type === 'textarea' && el.props.rows === 4);
    expect(paste).toBeDefined();
    paste.props.onChange({ target: { value: 'Rarity: Rare\nExample Crown\nHubris Circlet\n--------\nEnergy Shield: 250\n--------\n+50 to maximum Life' } }); render();
    const focusEditor = vi.fn();
    dialogFocus.current = { querySelector: vi.fn(() => ({ focus: focusEditor })) };
    elements(rendered).find(el => el.type === 'button' && text(el).includes('Parse & Replace')).props.onClick(); render();
    expect(dialogFocus.current.querySelector).toHaveBeenCalledWith('[data-candidate-name]');
    expect(focusEditor).toHaveBeenCalledOnce();
    const latest = requests.at(-1)!.builds[1]!.build;
    const pasted = latest.items[latest.equipped.Helmet!]!;
    expect(pasted.localStatsPrecomputed).toBe(true); expect(pasted.armourStats?.energyShield).toBe(250);
    const base = elements(rendered).find(el => el.type === 'input' && el.props.list === 'compare-base-types');
    base.props.onChange({ target: { value: 'Sorcerer Boots' } }); render();
    expect(elements(rendered).find(el => el.type === 'button' && text(el).includes('Save & Equip')).props.disabled).toBe(true);
    expect(readyDelta()).toHaveLength(0);
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('renders localized labels and passes %s to the worker', locale => {
    store.locale = locale; render();
    expect(vi.mocked(calculateBatchInWorker).mock.calls.at(-1)![1]).toBe(locale);
    expect(text(rendered)).toContain(locale === 'en' ? 'Candidate Item' : '候选装备'.replace('选', locale === 'zh-TW' ? '選' : '选').replace('装', locale === 'zh-TW' ? '裝' : '装').replace('备', locale === 'zh-TW' ? '備' : '备'));
    expect(elements(rendered).find(el => el.props.role === 'dialog').props['aria-modal']).toBe('true');
  });

  it.each(['poe1', 'poe2'] as const)('pastes and saves an actual %s jewel through the existing socket action', game => {
    store.build = createEmptyBuild(game);
    props = { open: true, jewelSocketNodeId: 2491, pasteFirst: true, onClose: vi.fn() };
    render();
    const baseName = game === 'poe1' ? 'Cobalt Jewel' : 'Sapphire';
    elements(rendered).find(el => el.type === 'textarea' && el.props.rows === 4).props.onChange({ target: { value: `Rarity: Rare\nExample Stone\n${baseName}\n--------\n+20 to maximum Mana` } }); render();
    elements(rendered).find(el => el.type === 'button' && text(el).includes('Parse & Replace')).props.onClick(); render();
    const save = elements(rendered).find(el => el.type === 'button' && text(el).includes('Save & Socket'));
    expect(save.props.disabled).toBe(false); save.props.onClick();
    expect(store.socketJewel).toHaveBeenCalledWith(2491, expect.objectContaining({ baseName, slotType: 'Any', explicits: ['+20 to maximum Mana'] }));
    expect(store.addItem).not.toHaveBeenCalled(); expect(props.onClose).toHaveBeenCalledOnce();
  });

  it('saves the pasted authoritative item contract instead of rebuilding it from the selected slot', () => {
    props.pasteFirst = true; render();
    elements(rendered).find(el => el.type === 'textarea' && el.props.rows === 4).props.onChange({ target: { value: 'Rarity: Rare\nExample Crown\nHubris Circlet\n--------\nQuality: +20%\nEnergy Shield: 250\nSockets: B-B-B\n--------\n+50 to maximum Life' } }); render();
    elements(rendered).find(el => el.type === 'button' && text(el).includes('Parse & Replace')).props.onClick(); render();
    elements(rendered).find(el => el.type === 'button' && text(el).includes('Save & Equip')).props.onClick();
    expect(store.addItem).toHaveBeenCalledWith(expect.objectContaining({ localStatsPrecomputed: true, armourStats: { energyShield: 250 }, socketCount: 3, rawText: expect.stringContaining('Energy Shield: 250') }), 'Helmet');
    expect(props.onClose).toHaveBeenCalledOnce();
  });
});


describe('actual drawer selection and criteria retention', () => {
  it('keeps user slot/criteria and league when the parent selection, calculation or game changes', () => {
    const drawerProps = { open: true, selectedSlot: 'Boots' as const, onClose: vi.fn(), onSelectSlot: vi.fn() };
    renderComponent = () => GearSummaryDrawer(drawerProps);
    render();
    const select = (label: string, value: string) => { elements(rendered).find(el => el.type === 'select' && el.props['aria-label'] === label).props.onChange({ target: { value } }); render(); };
    elements(rendered).find(el => el.type === 'input' && el.props.type === 'checkbox' && el.props['aria-label'] === 'Min Movement Speed').props.onChange({ target: { checked: true } }); render();
    select('Upgrade slot', 'Ring 1'); select('League', 'standard');
    expect(text(rendered)).toContain('Retained, unsupported');
    Object.assign(drawerProps, { selectedSlot: 'Helmet' }); store.treeRevision++; render();
    expect(elements(rendered).find(el => el.type === 'select' && el.props['aria-label'] === 'Upgrade slot').props.value).toBe('Ring 1');
    store.build = createEmptyBuild('poe2'); render(); select('Upgrade slot', 'Boots');
    expect(elements(rendered).find(el => el.type === 'input' && el.props.type === 'checkbox' && el.props['aria-label'] === 'Min Movement Speed').props.checked).toBe(true);
    expect(elements(rendered).find(el => el.type === 'select' && el.props['aria-label'] === 'League').props.value).toBe('standard');
  });
});
