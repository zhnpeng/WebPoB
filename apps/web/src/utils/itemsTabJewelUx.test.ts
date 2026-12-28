import { readFileSync } from 'node:fs';
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, GameId, Item, Locale } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, hydrateCompactTree, registerTreeData } from '@webpob/data';
import { ItemsTab, getBuildStashItems } from '../components/ItemsTab';
import { ItemCompareModal } from '../components/ItemCompareModal';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { computeJewelSocketAllocationPath, normalizeActiveBuildSets, socketJewelInBuild } from './itemBuildTransition';
import { findJewelSocketNearestLandmark } from './jewelSocketDiscovery';
import { treeJewelHint, treeJewelRow } from './passiveTreeJewelRouting';

const state = {
  build: createEmptyBuild('poe2'),
  locale: 'en' as Locale,
  treeRevision: 1,
  calc: createEmptyCalcOutput(createEmptyBuild('poe2')),
  focusPassiveNode: vi.fn(),
  transformBuild: vi.fn((update: (build: Build) => Build) => { state.build = normalizeActiveBuildSets(update(state.build)); }),
  socketJewel: vi.fn((id: number, item: Item) => {
    state.build = normalizeActiveBuildSets(socketJewelInBuild(state.build, id, item, tree()));
  }),
};
vi.mock('../store/useWebPobStore', async original => ({
  ...await original<typeof import('../store/useWebPobStore')>(),
  useWebPobStore: () => state,
}));

// Initialize the comparison draft on the server without starting browser focus or worker effects.
const modal = vi.hoisted(() => ({ active: false }));
vi.mock('./tradeDialog', () => ({ useTradeDialogFocus: () => ({ current: null }) }));
vi.mock('./useCalculationEpoch', () => ({ useCalculationEpoch: () => ({ epoch: 0, current: { current: 0 } }) }));
vi.mock('react', async original => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useEffect(effect: () => void, deps: readonly unknown[]) {
      if (modal.active) react.useMemo(effect, deps);
      else react.useEffect(effect, deps);
    },
  };
});

for (const file of ['poe1-tree-3_30', 'poe2-tree-1_0']) {
  registerTreeData(hydrateCompactTree(JSON.parse(
    readFileSync(new URL(`../../public/data/${file}.json`, import.meta.url), 'utf8'),
  )));
}

function tree() {
  return getTreeForGame(state.build.game, state.build.tree.treeVersion);
}

function setup(game: GameId, locale: Locale = 'en') {
  const build = createEmptyBuild(game);
  build.tree.treeVersion = game === 'poe1' ? '3_30' : '1_0';
  build.classId = game === 'poe1' ? 'Witch' : 'Sorceress';
  build.tree.allocatedNodeIds = [];
  build.tree.socketedJewels = {};
  state.locale = locale;
  state.build = build;
  state.calc = createEmptyCalcOutput(build);
}

function jewel(id: string, limited = false): Item {
  const poe1 = state.build.game === 'poe1';
  return {
    id, name: limited ? poe1 ? 'Lethal Pride' : 'Controlled Metamorphosis' : 'Test Jewel',
    nameZh: '测试珠宝', nameZhTw: '測試珠寶',
    baseName: poe1 ? limited ? 'Timeless Jewel' : 'Cobalt Jewel' : 'Diamond',
    rarity: limited ? 'UNIQUE' : 'RARE', slotType: 'Any', quality: 0, implicits: [],
    explicits: limited ? [poe1 ? 'Limited to: 1 Historic' : 'Limited to: 1'] : ['+10 to maximum Life'],
  };
}

type Element = ReactElement<Record<string, any>>;
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, any>>(node)) return [];
  return [node, ...elements(node.props.children)];
}

// Capture controls while React renders the actual component and child markup.
function render(component: () => ReactNode, interact?: (controls: Element[]) => void) {
  let controls: Element[] = [];
  let interacted = false;
  function Probe() {
    const result = component();
    controls = elements(result);
    if (interact && !interacted) {
      interacted = true;
      interact(controls);
    }
    // Inspect the lazy modal's input before resolving the other workshop bundles.
    return controls.some(el => 'socketNodeId' in el.props && el.props.onClose) ? null : result;
  }
  const html = renderToStaticMarkup(createElement(Probe));
  return { html, controls, byId: (id: string) => byId(controls, id) };
}

function byId(controls: Element[], id: string) {
  const control = controls.find(el => el.props['data-testid'] === id);
  expect(control, id).toBeDefined();
  return control!.props;
}

function picker(tab: ReturnType<typeof render>, targetId?: number) {
  const picker = tab.controls.find(el => el.props.item?.id === 'stash' && el.props.sockets)!;
  return render(() => (picker.type as (props: Element['props']) => ReactNode)(picker.props), controls => {
    if (targetId) byId(controls, 'stash-jewel-target-select-stash').onChange({ target: { value: String(targetId) } });
  });
}

function compare(nodeId: number, initialItem?: Item, pasteText?: string) {
  modal.active = true;
  try {
    let edited = false;
    return render(() => {
      const result = ItemCompareModal({ open: true, onClose: vi.fn(), jewelSocketNodeId: nodeId, initialItem });
      const controls = elements(result);
      if (!edited && !initialItem && !byId(controls, 'candidate-save').disabled) {
        if (pasteText) {
          const input = controls.find(el => el.type === 'textarea' && el.props.rows === 4);
          if (!input) byId(controls, 'candidate-paste-toggle').onClick();
          else if (!input.props.value) input.props.onChange({ target: { value: pasteText } });
          else {
            edited = true;
            byId(controls, 'candidate-parse').onClick();
          }
        } else {
          edited = true;
          controls.find(el => el.type === 'textarea' && el.props.rows === 6)!.props.onChange({ target: { value: '+20 to maximum Life' } });
        }
      }
      return result;
    });
  } finally {
    modal.active = false;
  }
}

beforeEach(() => vi.clearAllMocks());

it.each(['weaponSet1NodeIds', 'weaponSet2NodeIds'] as const)('shows +1 in Items and Tree and promotes the full Sorceress path from %s', lane => {
  setup('poe2');
  const travel = [44871, 56216, 9485, 60685, 1826, 39037, 11672, 40783, 15358, 10320, 14548, 3443, 55180];
  state.build.activeWeaponSet = 1;
  state.build.tree.allocatedNodeIds = [54447];
  state.build.tree[lane] = travel;
  const row = treeJewelRow(state.build, tree(), tree().nodes[28544]!, false, 'en');
  expect(row).toMatchObject({ points: 1, status: '+1 pts' });
  expect(treeJewelHint('en', row.occupied, row.points)).toContain('(+1 pts)');
  render(ItemsTab, controls => {
    const button = byId(controls, 'items-allocate-jewel-socket-28544');
    expect(button.children).toContain('+1 pts');
    button.onClick();
  });
  expect(state.transformBuild).toHaveBeenCalledTimes(1);
  expect(state.build.tree.allocatedNodeIds).toEqual([54447, ...travel, 28544]);
  expect(state.build.tree.weaponSet1NodeIds).toEqual([]);
  expect(state.build.tree.weaponSet2NodeIds).toEqual([]);
});

function watchersEye(id: string): Item {
  return { ...jewel(id), name: "Watcher's Eye", baseName: 'Prismatic Jewel', rarity: 'UNIQUE', explicits: ['Limited to: 1'] };
}

it.each(['UNIQUE', 'RARE'] as const)('keeps the socketed %s in the stash after Parse & Replace with a rare Cobalt Jewel', rarity => {
  setup('poe1');
  const original = rarity === 'UNIQUE' ? watchersEye('imp_item_1') : jewel('imp_item_1');
  state.build.tree.allocatedNodeIds = [36634];
  state.build.tree.socketedJewels = { 36634: original.id };
  state.build.items[original.id] = original;
  const editor = compare(36634, undefined, 'Rarity: Rare\nStorm Spark\nCobalt Jewel\n--------\n7% increased maximum Life');
  const save = editor.byId('candidate-save');
  expect(save.disabled).toBe(false);
  save.onClick();
  const savedId = state.build.tree.socketedJewels![36634]!;
  expect(savedId).not.toBe(original.id);
  expect(state.build.items[savedId]).toMatchObject({ name: 'Storm Spark', baseName: 'Cobalt Jewel', rarity: 'RARE' });
  expect(getBuildStashItems(state.build).map(row => row.item)).toEqual([original]);
});

it.each([
  ['en', 'Limited to 1: socketing will automatically unsocket #36634.'],
  ['zh-CN', '此传奇珠宝仅限镶嵌 1 颗：镶嵌后将自动取下插槽 #36634 中的同名珠宝。'],
  ['zh-TW', '此傳奇珠寶僅限鑲嵌 1 顆：鑲嵌後將自動取下插槽 #36634 中的同名珠寶。'],
] as const)('warns about the other Watcher’s Eye before socketing in %s', (locale, warning) => {
  setup('poe1', locale);
  state.build.tree.allocatedNodeIds = [36634, 41263];
  state.build.tree.socketedJewels = { 36634: 'old' };
  state.build.items.old = watchersEye('old');
  state.build.items.stash = watchersEye('stash');
  const choice = picker(render(ItemsTab));
  expect(choice.byId('stash-jewel-eviction-hint-stash').children).toContain(warning);
  choice.byId('stash-socket-jewel-btn-stash').onClick();
  expect(state.build.tree.socketedJewels).toEqual({ 41263: 'stash' });
  expect(state.build.items.old).toBeDefined();
});

it('targets a nested Medium socket with the Builder and excludes it from Timeless actions and stash targets', () => {
  setup('poe1');
  state.build.tree.allocatedNodeIds = [32763];
  state.build = socketJewelInBuild(state.build, 32763, {
    ...jewel('host'), baseName: 'Large Cluster Jewel',
    implicits: ['Adds 8 Passive Skills', '2 Added Passive Skills are Jewel Sockets',
      'Added Small Passive Skills grant: 12% increased Fire Damage'],
  }, tree());
  state.build.items.normal = jewel('normal');
  state.build.items.stash = jewel('stash', true);
  const tab = render(ItemsTab);
  tab.byId('jewel-socket-row-32763');
  tab.byId('jewel-socket-row-33753');
  expect(tab.html).not.toContain('jewel-socket-endgame-btn-32763');
  expect(tab.html).not.toContain('jewel-socket-timeless-btn-33753');
  const normal = tab.controls.find(el => el.props.item?.id === 'normal' && el.props.sockets)!;
  expect(normal.props.sockets).toContainEqual(expect.objectContaining({ nodeId: 33753, depth: 1 }));
  expect(picker(tab).html).not.toContain('value="33753"');
  const builder = render(ItemsTab, controls => byId(controls, 'jewel-socket-endgame-btn-33753').onClick());
  expect(builder.controls.find(el => el.props.onClose && el.props.socketNodeId)?.props.socketNodeId).toBe(33753);
  const finder = render(ItemsTab, controls => {
    byId(controls, 'jewel-socket-row-33753').onClick();
    byId(controls, 'items-open-poe1-timeless-btn').onClick();
  });
  const finderModal = finder.controls.find(el => el.props.onClose && 'socketNodeId' in el.props);
  expect(finderModal!.props.socketNodeId).toBeUndefined();
});

for (const game of ['poe1', 'poe2'] as const) describe(`${game} jewel entrypoints`, () => {
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('offers reachable paths and setup at 0/0 in %s', locale => {
    setup(game, locale);
    state.build.items.stash = jewel('stash');
    const tab = render(ItemsTab);
    const jump = tab.byId('jump-to-jewels-btn');
    expect(jump.className).toContain('ring-amber');
    expect(tab.html).toContain('0/0');
    expect(tab.html).toContain('data-testid="paperdoll-jewel-empty-cta"');
    expect(tab.html).toContain({ en: 'Passive Jewel Sockets (0 allocated · Set up)', 'zh-CN': '天赋珠宝槽 (0 已点亮 · 点击选配)', 'zh-TW': '天賦珠寶槽 (0 已點亮 · 點擊選配)' }[locale]);
    expect(tab.controls.some(el => el.props.onOpenJewelSection === jump.onClick)).toBe(true);
    tab.byId('items-jewel-empty-onboarding');
    const choices = [...tab.html.matchAll(/data-testid="items-allocate-jewel-socket-(\d+)"/g)].map(match => Number(match[1]));
    expect(choices).toHaveLength(5);
    const paths = choices.map(id => computeJewelSocketAllocationPath(state.build, id, tree())!);
    const costs = paths.map(path => path.length);
    expect(costs).toEqual([...costs].sort((a, b) => a - b));
    const id = choices[0]!;
    const landmark = findJewelSocketNearestLandmark(tree(), id, locale)!;
    expect(landmark).toBeTruthy();
    expect(tab.html).toContain(landmark);
    expect(tab.html).toContain(`+${costs[0]} ${locale === 'en' ? 'pts' : locale === 'zh-CN' ? '点' : '點'}`);
    if (locale === 'zh-TW') {
      const section = tab.html.slice(tab.html.indexOf('items-jewel-sockets-section'), tab.html.indexOf('items-workspace-split'));
      expect(section).not.toMatch(/[宝点镶选赋调开击换]|\[[^\]]*\|/);
    }
    if (game === 'poe2') {
      tab.byId('items-open-poe2-workshop-btn');
      tab.byId('items-empty-open-poe2-workshop');
    } else {
      tab.byId('items-open-poe1-timeless-btn');
      tab.byId('items-open-poe1-endgame-btn');
    }
    tab.byId(`items-focus-jewel-socket-${id}`).onClick();
    expect(state.focusPassiveNode).toHaveBeenCalledWith(id);
    const allocated = render(ItemsTab, controls => byId(controls, `items-allocate-jewel-socket-${id}`).onClick());
    expect(state.build.tree.allocatedNodeIds).toEqual(paths[0]);
    allocated.byId('active-jewel-compare-btn');
    expect(allocated.html).toContain(`paperdoll-jewel-${id}`);
    expect(allocated.html).toContain(landmark);
    allocated.byId(`jewel-socket-compare-btn-${id}`);
    for (const tool of game === 'poe1' ? ['timeless', 'endgame'] : ['workshop']) {
      allocated.byId(`jewel-socket-${tool}-btn-${id}`);
    }
  });

  it('passes the nearest setup socket and the exact selected row to the jewel tools', () => {
    setup(game);
    const first = game === 'poe2' ? 'items-empty-open-poe2-workshop' : 'items-open-poe1-timeless-btn';
    const setupTool = render(ItemsTab, controls => byId(controls, first).onClick());
    const ids = setupTool.controls
      .map(el => /^items-allocate-jewel-socket-(\d+)$/.exec(el.props['data-testid'])?.[1])
      .filter(Boolean).map(Number);
    expect(ids).toHaveLength(5);
    expect(setupTool.controls.find(el => el.props.onClose && el.props.socketNodeId)?.props.socketNodeId).toBe(ids[0]);
    expect(state.transformBuild).not.toHaveBeenCalled();
    state.build.tree.allocatedNodeIds = ids.slice(0, 2);
    for (const tool of game === 'poe2' ? ['workshop'] : ['timeless', 'endgame']) {
      const tab = render(ItemsTab, controls => byId(controls, `jewel-socket-${tool}-btn-${ids[1]}`).onClick());
      expect(tab.controls.find(el => el.props.onClose && el.props.socketNodeId)?.props.socketNodeId).toBe(ids[1]);
    }
  });

  it('allocates and sockets the chosen reachable target in one transition', () => {
    setup(game);
    state.build.items.stash = jewel('stash');
    const tab = render(ItemsTab);
    const choices = [...tab.html.matchAll(/data-testid="items-allocate-jewel-socket-(\d+)"/g)].map(match => Number(match[1]));
    expect(picker(tab).byId('stash-jewel-target-select-stash').value).toBe(choices[0]);
    const target = choices[1]!;
    const path = computeJewelSocketAllocationPath(state.build, target, tree())!;
    const chosen = picker(tab, target);
    expect(chosen.html).toContain(`Allocate &amp; Socket (+${path.length} pts)`);
    chosen.byId('stash-socket-jewel-btn-stash').onClick();
    expect(state.transformBuild).toHaveBeenCalledTimes(1);
    expect(state.build.tree.allocatedNodeIds).toEqual(path);
    expect(state.build.tree.socketedJewels?.[target]).toBe('stash');
  });

  function occupied(limited = false) {
    setup(game);
    const [id, other] = game === 'poe1' ? [36634, 41263] as const : [28544, 25970] as const;
    state.build.tree.allocatedNodeIds = [id];
    state.build.items.old = jewel('old', limited);
    state.build.tree.socketedJewels = { [id]: 'old' };
    return { id, other };
  }

  it('enables an occupied replacement, but defaults to an empty socket unless a row was selected', () => {
    const { id, other } = occupied();
    state.build.items.stash = jewel('stash');
    const full = picker(render(ItemsTab));
    expect(full.byId('stash-jewel-target-select-stash').value).toBe(id);
    expect(full.byId('stash-socket-jewel-btn-stash').disabled).toBe(false);
    expect(full.html).toContain('Replace Jewel');
    expect(full.html).toContain(`Replaces the jewel in #${id}`);
    state.build.tree.allocatedNodeIds.push(other);
    expect(picker(render(ItemsTab)).byId('stash-jewel-target-select-stash').value).toBe(other);
    const selected = render(ItemsTab, controls => byId(controls, `jewel-socket-row-${id}`).onClick());
    const replace = picker(selected);
    expect(replace.byId('stash-jewel-target-select-stash').value).toBe(id);
    replace.byId('stash-socket-jewel-btn-stash').onClick();
    expect(state.build.tree.socketedJewels?.[id]).toBe('stash');
    expect(state.build.items.old).toBeDefined();
  });

  it('previews the other socket evicted by a limited jewel in both stash and comparison', () => {
    const { id, other } = occupied(true);
    state.build.tree.allocatedNodeIds.push(other);
    state.build.items.stash = jewel('stash', true);
    const choice = picker(render(ItemsTab));
    expect(choice.byId('stash-jewel-target-select-stash').value).toBe(other);
    choice.byId('stash-jewel-eviction-hint-stash');
    expect(choice.html).toContain(`automatically unsocket #${id}`);
    const editor = compare(other, state.build.items.stash);
    expect(editor.byId('compare-jewel-eviction-hint').children).toContain(`automatically unsocket #${id}`);
    choice.byId('stash-socket-jewel-btn-stash').onClick();
    expect(state.build.tree.socketedJewels?.[id]).toBeUndefined();
    expect(state.build.tree.socketedJewels?.[other]).toBe('stash');
  });

  it.each([false, true])('saves edited rolls with copy-on-write when shared = %s', shared => {
    const { id } = occupied();
    if (shared) {
      state.build.treeSpecs = [state.build.tree, structuredClone(state.build.tree)];
      state.build.activeTreeSpecIndex = 0;
    }
    const save = compare(id).byId('candidate-save');
    expect(save.disabled).toBe(false);
    save.onClick();
    const savedId = state.build.tree.socketedJewels![id]!;
    expect(state.build.items[savedId]?.explicits).toEqual(['+20 to maximum Life']);
    if (shared) {
      expect(savedId).toMatch(/^crafted-/);
      expect(state.build.treeSpecs?.[1]?.socketedJewels?.[id]).toBe('old');
      expect(state.build.items.old?.explicits).toEqual(['+10 to maximum Life']);
    } else {
      expect(savedId).toBe('old');
      expect(getBuildStashItems(state.build)).toHaveLength(0);
    }
  });

  it('keeps a separate stash source and original jewel when saving a copy', () => {
    const { id } = occupied();
    state.build.items.stash = jewel('stash');
    compare(id, state.build.items.stash).byId('candidate-save').onClick();
    expect(Object.keys(state.build.items)).toHaveLength(3);
    expect(state.build.tree.socketedJewels?.[id]).not.toBe('old');
    expect(state.build.tree.socketedJewels?.[id]).not.toBe('stash');
  });
});

it('does not offer a special workshop on restricted PoE 2 sockets', () => {
  setup('poe2');
  state.build.tree.allocatedNodeIds = [17788, 11184];
  state.build.items.stash = jewel('stash', true);
  const tab = render(ItemsTab);
  for (const id of [17788, 11184]) {
    tab.byId(`jewel-socket-row-${id}`);
    expect(tab.html).not.toContain(`jewel-socket-workshop-btn-${id}`);
    expect(picker(tab).html).not.toContain(`value="${id}"`);
  }
});
