import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import type { Build } from '@webpob/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTimelessJewelItemText, listTimelessFinderJewels, listZorathAscendancyNotables } from '@webpob/calc';
import { parseItemText } from '@webpob/codec';
import { createEmptyBuild, hydrateCompactTree, registerTimelessJewelData, registerTreeData } from '@webpob/data';
import { TimelessJewelFinderModal } from '../../components/poe1/TimelessJewelFinderModal';
import { computeJewelSocketPointCost } from '../itemBuildTransition';
import { clearJewelWorkshopSession, getPoe1TimelessSessionDraft, savePoe1TimelessSessionDraft } from '../jewelWorkshopSession';
import {
  canApplyExactTimelessSeed,
  detectEquippedTimelessJewel,
  equipTimelessFinderItem,
  resolveTimelessFinderState,
} from './timelessFinderGuards';

const loadData = (file: string) => JSON.parse(readFileSync(new URL(`../../../public/data/${file}`, import.meta.url), 'utf8'));
registerTimelessJewelData('poe1', loadData('poe1-timeless-jewels.json'));
const tree = hydrateCompactTree(loadData('poe1-tree-3_30.json'));
registerTreeData(tree);
const jewels = listTimelessFinderJewels('en');
const sockets = [26725, 61834].map(nodeId =>
  ({ nodeId, label: '', allocated: true, allocatedNotableCount: 0, totalNotableCount: 1 }));

function buildWithSeed(seed: number) {
  const build = createEmptyBuild('poe1');
  build.classId = 'Witch';
  build.tree.treeVersion = '3_30';
  build.tree.allocatedNodeIds = [];
  return equipTimelessFinderItem(build, 26725, pride(seed));
}

function pride(seed: number) {
  const text = buildTimelessJewelItemText({ jewelKey: 'lethalPride', seed, conqueror: 'Kaom' });
  return parseItemText(text, `timeless-${seed}`, 'poe1')!;
}

describe('PoE 1 Timeless Finder hydration and direct edits', () => {
  beforeEach(clearJewelWorkshopSession);

  it('hydrates seed and conqueror on open and both devotion variants on socket change', () => {
    const build = buildWithSeed(12345);
    const text = buildTimelessJewelItemText({
      jewelKey: 'militantFaith', seed: 4100, conqueror: 'Dominus', devotionVariant1: 6, devotionVariant2: 3,
    });
    build.items.faith = parseItemText(text, 'faith', 'poe1')!;
    build.tree.socketedJewels = { ...build.tree.socketedJewels, 61834: 'faith' };
    expect(detectEquippedTimelessJewel(build, sockets, undefined, jewels)).toMatchObject({
      socketNodeId: 26725, jewelKey: 'lethalPride', seed: 12345, conqueror: 'Kaom',
    });
    const equipped = detectEquippedTimelessJewel(build, sockets, 61834, jewels);
    expect(resolveTimelessFinderState(61834, equipped, jewels)).toMatchObject({
      jewelKey: 'militantFaith', exactSeed: '4100', conqueror: 'Dominus', devotionVariant1: 6, devotionVariant2: 3,
    });
  });

  it('recovers the legacy seed from the matching line and requires a modern conqueror', () => {
    const build = buildWithSeed(10000);
    const id = build.tree.socketedJewels![26725]!;
    build.items[id] = { ...build.items[id]!, explicits: [],
      rawText: 'Item Level: 86\nCommanded leadership over 12000 warriors under Kiloava' };
    expect(detectEquippedTimelessJewel(build, sockets, 26725, jewels)).toMatchObject({
      seed: 12000, jewelKey: 'lethalPride', conqueror: 'any', legacyConqueror: 'Kiloava',
    });
  });

  it('recognizes a Zorath ascendancy line by localized name', () => {
    const build = createEmptyBuild('poe1');
    const text = buildTimelessJewelItemText({ jewelKey: 'reclaimedMalevolence', seed: 100, conqueror: 'Zorath' });
    const notable = listZorathAscendancyNotables('zh-TW')[1]!;
    build.items.eye = parseItemText(text, 'eye', 'poe1')!;
    build.items.eye.explicits.push(`配置「${notable.name}」`);
    build.tree.socketedJewels = { 26725: 'eye' };
    expect(detectEquippedTimelessJewel(build, sockets, 26725, jewels)).toMatchObject({
      seed: 100, conqueror: 'Zorath', requiredAscendancy: notable.id,
    });
  });

  it('uses the per-socket or last search draft only when no live jewel is detected', () => {
    const draft = {
      jewelKey: 'militantFaith', conqueror: 'Dominus', exactSeed: '4100',
      devotionVariant1: 6, devotionVariant2: 3, requiredAscendancy: '',
      desired: [{ modId: 100, weight: 2, minCount: 1 }], minimum: 2,
    };
    savePoe1TimelessSessionDraft(61834, draft);
    savePoe1TimelessSessionDraft(26725, { ...draft, exactSeed: '4300' });
    const build = buildWithSeed(12345);
    const empty = detectEquippedTimelessJewel(build, sockets, 61834, jewels);
    expect(resolveTimelessFinderState(61834, empty, jewels)).toMatchObject(draft);
    expect(resolveTimelessFinderState(1, null, jewels)?.exactSeed).toBe('4300');
    const equipped = detectEquippedTimelessJewel(build, sockets, 26725, jewels);
    expect(resolveTimelessFinderState(26725, equipped, jewels)).toMatchObject({
      jewelKey: 'lethalPride', conqueror: 'Kaom', exactSeed: '12345', desired: [], minimum: 0,
    });
  });

  it('guards exact seed range, step and conqueror, then updates without a search or stash duplicates', () => {
    const jewel = jewels.find(j => j.id === 'lethalPride')!;
    for (const seed of ['', '9999', '10000.5', '18001', '1e4']) {
      expect(canApplyExactTimelessSeed(jewel, 'Kaom', seed)).toBe(false);
    }
    expect(canApplyExactTimelessSeed(jewel, 'any', '10000')).toBe(false);
    expect(canApplyExactTimelessSeed(jewel, 'Dominus', '10000')).toBe(false);
    const hubris = jewels.find(j => j.id === 'elegantHubris')!;
    expect(canApplyExactTimelessSeed(hubris, hubris.conquerors[0]!.id, String(hubris.minSeed + 1))).toBe(false);
    let build = buildWithSeed(10000);
    const originalId = build.tree.socketedJewels![26725]!;
    for (const seed of [12345, 15000, 18000]) {
      expect(canApplyExactTimelessSeed(jewel, 'Kaom', ` ${seed} `)).toBe(true);
      build = equipTimelessFinderItem(build, 26725, pride(seed));
      expect(Object.keys(build.items)).toEqual([originalId]);
      expect(detectEquippedTimelessJewel(build, sockets, 26725, jewels)?.seed).toBe(seed);
    }
  });

  it('preserves imported Lethal Pride exactly on reapply and retains corruption and implicits on a new seed', () => {
    const imported = parseItemText([
      'Rarity: UNIQUE', 'Lethal Pride', 'Timeless Jewel', 'Limited to: 1 Historic', 'Radius: Large',
      'Item Level: 86', 'Quality: 12', 'Implicits: 1', 'Corrupted Blood cannot be inflicted on you',
      'Commanded leadership over 15000 warriors under Kaom', 'Passives in radius are Conquered by the Karui', 'Corrupted',
    ].join('\n'), 'imp_item_1', 'poe1')!;
    const source = { ...imported, league: 'Standard', corruptedImplicits: [...imported.implicits] };
    const build = createEmptyBuild('poe1');
    build.tree.treeVersion = '3_30';
    build.tree.allocatedNodeIds = [36634];
    const equipped = equipTimelessFinderItem(build, 36634, source);
    const saved = equipTimelessFinderItem(equipped, 36634, pride(15000));
    expect(saved.items).toEqual({ imp_item_1: source });
    expect(saved.tree.socketedJewels).toEqual({ 36634: source.id });

    const replacement = pride(12345);
    const edited = equipTimelessFinderItem(saved, 36634, replacement);
    const item = edited.items[source.id]!;
    expect(edited.tree.socketedJewels).toEqual({ 36634: source.id });
    const expected = { implicits: ['Corrupted Blood cannot be inflicted on you'], corrupted: true,
      quality: 12, itemLevel: 86, explicits: replacement.explicits };
    expect(item).toMatchObject({ ...expected, league: 'Standard', corruptedImplicits: source.implicits });
    expect(item.modLines).toEqual([...source.modLines!.filter(mod => mod.bucket !== 'explicit'),
      ...replacement.modLines!.filter(mod => mod.bucket === 'explicit')]);
    expect(item.rawText).toContain('Limited to: 1 Historic');
    expect(item.rawText).toContain('Implicits: 1\nCorrupted Blood cannot be inflicted on you');
    expect(item.rawText).not.toContain('15000');
    expect(parseItemText(item.rawText!, 'roundtrip', 'poe1')).toMatchObject(expected);
    expect(equipTimelessFinderItem(edited, 36634, pride(12345)).items).toEqual(edited.items);
  });

  it('applies changed devotion variants at the same seed while retaining double corruption', () => {
    const faith = (variant: number) => parseItemText(buildTimelessJewelItemText({
      jewelKey: 'militantFaith', seed: 4100, conqueror: 'Dominus', devotionVariant1: variant, devotionVariant2: 3,
    }), 'faith', 'poe1')!;
    const initial = equipTimelessFinderItem(buildWithSeed(12345), 26725,
      { ...faith(6), corrupted: true, doubleCorrupted: true });
    const next = equipTimelessFinderItem(initial, 26725, faith(5));
    const id = initial.tree.socketedJewels![26725]!;
    expect(next.items[id]).toMatchObject({ explicits: faith(5).explicits, doubleCorrupted: true, corrupted: true });
    expect(next.items[id]!.rawText).toContain('Twice Corrupted');
  });

  it('keeps Lethal Pride in the stash when switching to Militant Faith', () => {
    const build = buildWithSeed(12345);
    const id = build.tree.socketedJewels![26725]!;
    const faith = parseItemText(buildTimelessJewelItemText({
      jewelKey: 'militantFaith', seed: 4100, conqueror: 'Dominus',
    }), 'replacement', 'poe1')!;
    const next = equipTimelessFinderItem(build, 26725, faith);
    expect(next.tree.socketedJewels![26725]).toMatch(/^timeless-/);
    expect(next.tree.socketedJewels![26725]).not.toBe(id);
    expect(next.items[id]).toEqual(pride(12345));
    expect(detectEquippedTimelessJewel(next, sockets, 26725, jewels)).toMatchObject({
      jewelKey: 'militantFaith', conqueror: 'Dominus', seed: 4100,
    });
  });

  it.each([33753, 65536])('rejects Historic jewels at allocated nested socket #%i', id => {
    const build = buildWithSeed(12345);
    build.tree.allocatedNodeIds.push(id);
    expect(() => equipTimelessFinderItem(build, id, pride(15000))).toThrow(new RangeError('Invalid Timeless Jewel socket'));
  });

  it('mints a new ID when an inactive spec shares the original seed', () => {
    const build = buildWithSeed(10000);
    build.treeSpecs = [build.tree, { ...build.tree }];
    build.activeTreeSpecIndex = 0;
    const next = equipTimelessFinderItem(build, 26725, pride(12000));
    expect(next.tree.socketedJewels![26725]).not.toBe(build.tree.socketedJewels![26725]);
    expect(next.treeSpecs![1]).toEqual(build.tree);
    expect(next.items['timeless-10000']).toEqual(build.items['timeless-10000']);
    expect(next.treeSpecs![0]).toEqual(next.tree);
  });

  it('emits Limited to: 1 Historic exactly once in saved item rawText when updating an imported Lethal Pride seed (R4-7)', () => {
    const importedPride = parseItemText(
      [
        'Rarity: UNIQUE',
        'Lethal Pride',
        'Timeless Jewel',
        'Limited to: 1 Historic',
        'Radius: Large',
        'Implicits: 1',
        'Corrupted Blood cannot be inflicted on you',
        'Commanded leadership over 15000 warriors under Kaom',
        'Passives in radius are Conquered by the Karui',
        'Corrupted',
      ].join('\n'),
      'imp_pride_1',
      'poe1',
    )!;
    const build = createEmptyBuild('poe1');
    build.classId = 'Witch';
    build.tree.treeVersion = '3_30';
    build.tree.allocatedNodeIds = [26725];
    build.items = { imp_pride_1: importedPride };
    build.tree.socketedJewels = { 26725: 'imp_pride_1' };

    const next = equipTimelessFinderItem(build, 26725, pride(12345));
    const saved = next.items.imp_pride_1!;
    expect(saved.implicits).toEqual(['Corrupted Blood cannot be inflicted on you']);
    expect(saved.corrupted).toBe(true);
    expect((saved.rawText?.match(/Limited to:\s*1(?:\s+Historic)?/gi) ?? []).length).toBe(1);
  });
});

// Run the loaded modal's actual field handlers and synchronization effects across reopens.
const hooks = vi.hoisted(() => ({
  cursor: 0, slots: [] as unknown[], effects: [] as Array<() => void>,
}));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState(initial: unknown) {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = i === 0 ? true : initial; // metadata already registered
    return [hooks.slots[i], (value: unknown) => {
      hooks.slots[i] = typeof value === 'function' ? value(hooks.slots[i]) : value;
    }];
  },
  useRef(current: unknown) {
    return hooks.slots[hooks.cursor++] ??= { current };
  },
  useMemo: (factory: () => unknown) => factory(),
  useEffect(run: () => void, deps: unknown[]) {
    if (deps.length > 1) hooks.effects.push(run); // skip browser focus and metadata setup
  },
}));
let activeBuild: Build;
vi.mock('../../store/useWebPobStore', () => ({
  useWebPobStore: () => ({ build: activeBuild, locale: 'en', transformBuild: vi.fn() }),
}));

function openFinder(socketNodeId?: number) {
  hooks.slots = [];
  const onClose = vi.fn();
  function render() {
    hooks.cursor = 0;
    hooks.effects = [];
    const modal = TimelessJewelFinderModal({ socketNodeId, onClose });
    const fields = new Map<string, Record<string, any>>();
    function collect(node: unknown) {
      if (Array.isArray(node)) return node.forEach(collect);
      if (!node || typeof node !== 'object' || !('props' in node)) return;
      const { props } = node as ReactElement<Record<string, any>>;
      if (props['data-testid']) fields.set(props['data-testid'], props);
      if (props['aria-label'] === 'Close') fields.set('close', props);
      collect(props.children);
    }
    collect(modal);
    for (const effect of hooks.effects) effect();
    return fields;
  }
  render(); // hydrate the selected socket
  let fields = render();
  const field = (name: string) => fields.get('timeless-' + name)!;
  return {
    field,
    click(name: string) {
      field(name).onClick();
      fields = render();
    },
    change(name: string, value: string) {
      field(name).onChange({ target: { value } });
      fields = render();
    },
    close() {
      fields.get('close')!.onClick();
      expect(onClose).toHaveBeenCalledOnce();
    },
  };
}

describe('Timeless Finder unsent drafts', () => {
  beforeEach(() => {
    clearJewelWorkshopSession();
    activeBuild = createEmptyBuild('poe1');
    activeBuild.classId = 'Witch';
    activeBuild.tree.treeVersion = '3_30';
    activeBuild.tree.allocatedNodeIds = [36634];
  });

  it('persists unsent fields, restores empty toolbar opens, and keeps live inspection read-only', () => {
    const finder = openFinder(36634);
    finder.change('jewel-select', 'militantFaith');
    finder.change('jewel-select', 'lethalPride');
    finder.change('conqueror-select', 'Kaom');
    finder.change('min-score-input', '4');
    finder.change('exact-seed-input', '12345');
    finder.close();
    for (const socket of [36634, undefined]) {
      const restored = openFinder(socket);
      expect(restored.field('jewel-select').value).toBe('lethalPride');
      expect(restored.field('conqueror-select').value).toBe('Kaom');
      expect(restored.field('exact-seed-input').value).toBe('12345');
      expect(restored.field('min-score-input').value).toBe(4);
    }
    const draft = getPoe1TimelessSessionDraft(undefined, activeBuild.id);
    activeBuild = equipTimelessFinderItem(activeBuild, 36634, pride(15000));
    expect(openFinder(36634).field('exact-seed-input').value).toBe('15000');
    expect(openFinder().field('exact-seed-input').value).toBe('');
    expect(getPoe1TimelessSessionDraft(undefined, activeBuild.id)).toEqual(draft);
  });

  it('saves devotion variants, desired modifiers and the Zorath requirement as each field changes', () => {
    const finder = openFinder(36634);
    const draft = () => getPoe1TimelessSessionDraft(36634, activeBuild.id);
    finder.change('jewel-select', 'militantFaith');
    finder.change('conqueror-select', 'Dominus');
    finder.change('devotion-1', '6');
    expect(draft()).toMatchObject({ jewelKey: 'militantFaith', conqueror: 'Dominus', devotionVariant1: 6 });
    finder.change('devotion-2', '3');
    expect(draft()?.devotionVariant2).toBe(3);
    finder.click('mod-dropdown-toggle');
    finder.click('mod-option');
    expect(draft()?.desired).toHaveLength(1);
    finder.change('jewel-select', 'reclaimedMalevolence');
    const notable = listZorathAscendancyNotables('en')[1]!;
    finder.change('zorath-ascendancy', notable.id);
    expect(draft()).toMatchObject({ jewelKey: 'reclaimedMalevolence', requiredAscendancy: notable.id, desired: [] });
  });

  it('requires an explicit new target after a nested socket launch, even with an allocated Pride elsewhere', () => {
    activeBuild = buildWithSeed(15000);
    activeBuild.tree.allocatedNodeIds.push(33753);
    const finder = openFinder(33753);
    expect(finder.field('unsupported-socket-notice').children).toContain('#33753');
    expect(finder.field('socket-select').value).toBe(0);
    finder.change('exact-seed-input', '12345');
    expect(finder.field('socket-select').value).toBe(0);
    expect(finder.field('search-btn').disabled).toBe(true);
    expect(finder.field('apply-exact-seed').disabled).toBe(true);
    finder.change('socket-select', '26725');
    expect(finder.field('unsupported-socket-notice')).toBeUndefined();
    expect(finder.field('search-btn').disabled).toBe(false);
    expect(finder.field('apply-exact-seed').disabled).toBe(false);
    expect(openFinder(0).field('socket-select').value).toBe(26725);
    expect(openFinder().field('socket-select').value).toBe(26725);
  });

  it('excludes nested sockets and labels reachable sockets with the shared point cost', () => {
    activeBuild.tree.allocatedNodeIds.push(33753);
    const options = openFinder(36634).field('socket-select').children.flat().filter(Boolean) as ReactElement<{ value: number; children: string }>[];
    expect(options.some(option => option.props.value === 33753)).toBe(false);
    const { points } = computeJewelSocketPointCost(activeBuild, 26725, tree);
    expect(points).toBeGreaterThan(0);
    expect(options.find(option => option.props.value === 26725)?.props.children).toContain('+' + points + ' pts');
  });
});
