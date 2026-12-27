import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import { parseWeGamePoe2BuildWithDiagnostics } from "@webpob/codec";
import { importWeGameBuildInWorker } from "../workers/importPobWorkerClient";
import type { Build, CalcOutput } from "@webpob/core";
import { getSampleBuild, getTreeForGame, registerTreeData } from "@webpob/data";
import { createEmptyCalcOutput } from "./emptyCalcOutput";
import { consumePendingCompareHandoff, handoffBuildToCompare, resetCompareHandoffForTests } from "./compareHandoff";
import { BuildCompare } from "../components/BuildCompare";
import { CompareCalcsView } from "../components/CompareCalcsView";
import { CompareItemsView } from "../components/CompareItemsView";
import { ComparePowerReport } from "../components/ComparePowerReport";
import { CompareSkillsView } from "../components/CompareSkillsView";
import { CompareTreeView } from "../components/CompareTreeView";
import { CalcsTab } from "../components/CalcsTab";
import { CalculationCoveragePanel } from '../components/CalculationCoveragePanel';

// Controlled React hook scheduler: renders the actual component, batching store
// publications until render() exactly as the reported pre-flush race requires.
const hooks = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as Array<{
    value?: unknown;
    deps?: readonly unknown[];
    cleanup?: () => void;
  }>,
  effects: [] as Array<() => void>,
}));
const mock = vi.hoisted(() => ({
  state: undefined as unknown,
  subscribe: undefined as unknown,
  parse: vi.fn(),
  batch: vi.fn(),
}));
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    useState: <T>(initial: T | (() => T)) => {
      const index = hooks.cursor++;
      if (!hooks.slots[index])
        hooks.slots[index] = {
          value:
            typeof initial === "function" ? (initial as () => T)() : initial,
        };
      return [
        hooks.slots[index]!.value,
        (next: T | ((old: T) => T)) => {
          hooks.slots[index]!.value =
            typeof next === "function"
              ? (next as (old: T) => T)(hooks.slots[index]!.value as T)
              : next;
        },
      ];
    },
    useRef: <T>(value: T) => {
      const index = hooks.cursor++;
      if (!hooks.slots[index])
        hooks.slots[index] = { value: { current: value } };
      return hooks.slots[index]!.value;
    },
    useMemo: <T>(factory: () => T, deps: readonly unknown[]) => {
      const index = hooks.cursor++,
        previous = hooks.slots[index];
      if (
        !previous ||
        deps.some((value, i) => !Object.is(value, previous.deps?.[i]))
      )
        hooks.slots[index] = { value: factory(), deps };
      return hooks.slots[index]!.value;
    },
    useEffect: (
      effect: () => void | (() => void),
      deps: readonly unknown[],
    ) => {
      const index = hooks.cursor++,
        previous = hooks.slots[index];
      if (
        !previous ||
        deps.some((value, i) => !Object.is(value, previous.deps?.[i]))
      ) {
        hooks.slots[index] = { deps };
        hooks.effects.push(() => {
          previous?.cleanup?.();
          const cleanup = effect();
          if (cleanup) hooks.slots[index]!.cleanup = cleanup;
        });
      }
    },
  };
});
vi.mock("../store/useWebPobStore", () => ({
  useWebPobStore: Object.assign(() => mock.state, {
    getState: () => mock.state,
    subscribe: (...args: unknown[]) =>
      (mock.subscribe as (...args: unknown[]) => unknown)(...args),
  }),
}));
vi.mock("../storage/buildLibrary", () => ({ listSavedBuilds: async () => [] }));
vi.mock("../workers/importPobWorkerClient", () => ({
  importBuildInWorker: (...args: unknown[]) => mock.parse(...args),
  importWeGameBuildInWorker: vi.fn(),
  importMaxrollPoe2PlannerInWorker: vi.fn(),
}));
vi.mock("../workers/calcWorkerClient", () => ({
  calculateBatchInWorker: (...args: unknown[]) => mock.batch(...args),
}));
vi.mock("../components/BuildInspector", () => ({
  useBuildInspector: () => () => {},
}));

type Element = {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
};
function find(
  tree: unknown,
  predicate: (element: Element) => boolean,
): Element | undefined {
  if (Array.isArray(tree)) {
    for (const entry of tree) {
      const result = find(entry, predicate);
      if (result) return result;
    }
    return;
  }
  if (!tree || typeof tree !== "object" || !("props" in tree)) return;
  const element = tree as Element;
  return predicate(element) ? element : find(element.props.children, predicate);
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}
const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
function render(active = true) {
  hooks.cursor = 0;
  const tree = BuildCompare({ active });
  const effects = hooks.effects.splice(0);
  effects.forEach((effect) => effect());
  return tree;
}
const byId = (tree: unknown, id: string) =>
  find(tree, (element) => element.props["data-testid"] === id);
function setup() {
  const build = structuredClone(getSampleBuild("poe1"));
  build.tree.treeVersion = "lifecycle";
  registerTreeData({
    ...getTreeForGame("poe1"),
    version: "lifecycle",
    isOfficialFull: true,
  });
  const calc = createEmptyCalcOutput(build);
  calc.breakdowns = [
    {
      label: "Maximum Life",
      labelZh: "最大生命",
      base: 1,
      incPct: 0,
      moreMultiplier: 1,
      total: 1,
      sources: [],
    },
  ];
  calc.context = {
    requestedGame: "poe1",
    resolvedGame: "poe1",
    requestedTreeVersion: "lifecycle",
    resolvedTreeVersion: "lifecycle",
    status: "ready",
    reasons: [],
    dataRevision: JSON.stringify(['manifest-v1', 1, [['tree', 'synthetic-hash']]]),
    assets: [{ file: "tree", hash: 'synthetic-hash', required: true, status: "ready" }],
  };
  const store = createStore(() => ({
    build,
    calc,
    locale: "en" as import("@webpob/core").Locale,
    activeTab: "compare",
    calcReady: true,
    dataLoading: false,
    treeRevision: 1,
    corsProxyUrl: "/api/proxy",
    updateConfig: vi.fn(),
    transformBuild: vi.fn(),
  }));
  mock.state = store.getState();
  mock.subscribe = store.subscribe;
  store.subscribe((state) => {
    mock.state = state;
  });
  mock.parse.mockResolvedValue({ build, game: "poe1" });
  mock.batch.mockResolvedValue({ current: calc, reference: calc });
  render();
  const submit = (value = "code") => {
    let tree = render();
    (byId(tree, "reference-input")!.props.onChange as (event: unknown) => void)(
      { target: { value } },
    );
    tree = render();
    (byId(tree, "reference-import")!.props.onClick as () => void)();
  };
  return { build, calc, store, submit };
}
beforeEach(() => {
  hooks.cursor = 0;
  hooks.slots = [];
  hooks.effects = [];
  vi.clearAllMocks();
  vi.stubGlobal("Worker", class {});
  vi.stubGlobal("window", { location: { origin: "https://example.test" } });
});
afterEach(() => {
  hooks.slots.forEach((slot) => slot.cleanup?.());
  resetCompareHandoffForTests();
  vi.unstubAllGlobals();
});

describe("actual BuildCompare controlled-hook lifecycle", () => {
  it.each(["readiness", "identity", "revision"])(
    "settles cancelled busy state and rejects deferred import after a %s round trip before render",
    async (kind) => {
      const { build, calc, store, submit } = setup();
      const old = deferred<{ build: Build; game: "poe1" }>();
      mock.parse.mockReturnValueOnce(old.promise);
      submit();
      expect(byId(render(), "reference-import")!.props.disabled).toBe(true);
      if (kind === "readiness") {
        store.setState({ calcReady: false });
        store.setState({ calcReady: true });
      }
      if (kind === "identity") {
        store.setState({ build: structuredClone(build) });
        store.setState({ build });
      }
      if (kind === "revision") {
        store.setState({ treeRevision: 2 });
        store.setState({ treeRevision: 1 });
      }
      expect(byId(render(), "reference-import")!.props.disabled).toBe(false);
      submit();
      await settle();
      expect(byId(render(), "reference-numbers")).toBeDefined();
      old.resolve({ build: { ...build, name: "obsolete" }, game: "poe1" });
      await settle();
      expect(byId(render(), "reference-numbers")).toBeDefined();
      expect(mock.batch.mock.calls.at(-1)![0][0].build).toEqual(build);
      expect(store.getState().calc).toBe(calc);
    },
  );
  it.each(["items", "skills", "tree", "config"])("hides a published pair after a readiness round trip and retains the exact reference through %s/edit", async (route) => {
    const { build, store, submit } = setup();
    submit();
    await settle();
    expect(byId(render(), "reference-numbers")).toBeDefined();
    const reference = mock.batch.mock.calls[0]![0][1].build;
    store.setState({ calcReady: false });
    store.setState({ calcReady: true });
    expect(byId(render(), "reference-numbers")).toBeUndefined();
    expect(byId(render(), "reference-result")).toBeDefined();
    store.setState({ activeTab: route });
    expect(render(false)).toBeNull();
    store.setState({ build: { ...build, level: build.level + 1 } });
    store.setState({ activeTab: "compare" });
    const tree = render(true);
    expect(byId(tree, "reference-result")).toBeDefined();
    expect(byId(tree, "reference-numbers")).toBeUndefined();
    await settle();
    expect(byId(render(), "reference-numbers")).toBeDefined();
    expect(mock.batch.mock.calls.at(-1)![0][0].build.level).toBe(build.level + 1);
    const again = find(
      tree,
      (element) =>
        element.type === "button" &&
        String(element.props.children).includes("Compare again"),
    )!;
    (again.props.onClick as () => void)();
    expect(byId(render(), "reference-numbers")).toBeUndefined();
    await settle();
    expect(byId(render(), "reference-numbers")).toBeDefined();
    expect(mock.batch.mock.calls.at(-1)![0][1].build).toEqual(reference);
    expect(
      Object.isFrozen(mock.batch.mock.calls.at(-1)![0][1].build.tree),
    ).toBe(true);
    expect(store.getState().build.level).toBe(build.level + 1);
  });
  it("shows reference minus current, uses full DPS and rewards lower mana cost", async () => {
    const { calc, submit } = setup();
    const reference = structuredClone(calc);
    Object.assign(calc.offence, { totalDps: 12, fullDps: 100, manaCost: 10 });
    Object.assign(reference.offence, { totalDps: 8, fullDps: 150, manaCost: 7, igniteDps: 0.6 });
    mock.batch.mockResolvedValueOnce({ current: calc, reference });
    submit();
    await settle();
    const table = byId(render(), "reference-numbers");
    const row = (label: string) => find(table, element => element.type === "tr" &&
      Boolean(find(element.props.children, cell => cell.props.children === label)));
    const cells = (label: string) => row(label)!.props.children as Element[];
    const dps = cells("Total / Full DPS");
    expect(dps.slice(1, 3).map(cell => cell.props.children)).toEqual(["100", "150"]);
    expect(JSON.stringify(dps[3])).toContain("+50.0%");
    const cost = cells("Mana Cost")[3]!;
    expect(JSON.stringify(cost)).toContain("-30.0%");
    expect(cost.props.className).toContain("text-emerald-300");
    expect(row("Ignite DPS")).toBeDefined();
    expect(row("Poison DPS")).toBeUndefined();
  });

  it("retains verified numbers across an unedited tab switch without a second batch", async () => {
    const { store, submit } = setup();
    submit();
    await settle();
    expect(byId(render(), "reference-numbers")).toBeDefined();
    store.setState({ activeTab: "items" });
    render(false);
    store.setState({ activeTab: "compare" });
    expect(byId(render(), "reference-numbers")).toBeDefined();
    expect(mock.batch).toHaveBeenCalledTimes(1);
  });

  it("consumes a pending handoff, remembers overrides per entry and copies only the original config", async () => {
    const { build, store } = setup();
    render(false);
    const reference = structuredClone(build);
    reference.config.enemyLevel = 1;
    handoffBuildToCompare(reference);
    render();
    expect(consumePendingCompareHandoff()).toBeNull();
    render();
    await settle();
    const change = (id: string, target: unknown) =>
      (byId(render(), id)!.props.onChange as (event: unknown) => void)({ target });
    const click = (id: string) => (byId(render(), id)!.props.onClick as () => void)();
    expect(byId(render(), "reference-numbers")).toBeDefined();
    change("reference-normalize-config", { checked: true });
    expect(byId(render(), "reference-numbers")).toBeUndefined();
    await settle();
    expect(mock.batch.mock.calls.at(-1)![0][1].build.config).toEqual(build.config);
    click("compare-subtab-config");
    click("compare-copy-reference-config");
    expect(store.getState().updateConfig).toHaveBeenCalledWith(reference.config);
    expect(store.getState().updateConfig.mock.calls[0]![0]).not.toBe(reference.config);
    handoffBuildToCompare(build);
    render();
    await settle();
    expect(byId(render(), "reference-entry-select")!.props.value).toBe("2");
    expect(byId(render(), "reference-normalize-config")!.props.checked).toBe(false);
    change("reference-weapon-set-select", { value: "2" });
    render();
    await settle();
    expect(mock.batch.mock.calls.at(-1)![0][1].build.activeWeaponSet).toBe(2);
    change("reference-entry-select", { value: "1" });
    render();
    await settle();
    expect(byId(render(), "reference-normalize-config")!.props.checked).toBe(true);
    expect(byId(render(), "reference-weapon-set-select")!.props.value).toBe(1);
    click("reference-remove");
    expect(byId(render(), "reference-entry-select")!.props.value).toBe("2");
    click("reference-clear");
    expect(byId(render(), "reference-result")).toBeUndefined();
    expect(store.getState().build).toBe(build);
  });

  it.each([undefined, {}, { enemyLevel: NaN }])("guards rendering and copying a malformed config %j", async config => {
    const { build, store } = setup();
    const reference = structuredClone(build);
    Object.assign(reference, { config });
    handoffBuildToCompare(reference);
    render();
    await settle();
    expect(find(render(), element => element.props.role === "alert")).toBeDefined();
    (byId(render(), "compare-subtab-config")!.props.onClick as () => void)();
    const button = byId(render(), "compare-copy-reference-config")!;
    expect(button.props.disabled).toBe(true);
    (button.props.onClick as () => void)();
    expect(store.getState().updateConfig).not.toHaveBeenCalled();
    expect(mock.batch).not.toHaveBeenCalled();
    expect(store.getState().build).toBe(build);
  });

  describe.each(["structured", "notes"])("direct WeGame reference with %s diagnostics", source => {
    it.each([
      ["en", "Incomplete reference import. Unrecognized passive nodes: 0. Unrecognized gems: 2."],
      ["zh-CN", "参考导入不完整。未识别的天赋节点数为 0，宝石数为 2。"],
      ["zh-TW", "參考匯入不完整。未識別的天賦節點數為 0，寶石數為 2。"],
    ] as const)("keeps the %s warning on its entry across tab and entry changes", async (locale, warning) => {
      const { store, submit } = setup();
      const current = getSampleBuild("poe2");
      store.setState({ build: current, locale });
      render();
      const { build, skippedGems } = parseWeGamePoe2BuildWithDiagnostics({ skills: { skills: [
        { baseType: "Unknown Skill" }, { baseType: "Spark", socketedItems: [{ baseType: "Unknown Support", support: true }] },
      ] } });
      expect(skippedGems).toHaveLength(2);
      vi.mocked(importWeGameBuildInWorker).mockResolvedValueOnce(source === "structured"
        ? { build: { ...build, notes: "" }, game: "poe2", skippedGemsCount: 2 }
        : { build, game: "poe2" });
      submit("https://www.wegame.com.cn/helper/poe2/#/share/Example123");
      const message = () => byId(render(), "reference-import-incomplete-warning")?.props.children;
      await vi.waitFor(() => expect(message()).toBe(warning));
      store.setState({ activeTab: "items" });
      expect(render(false)).toBeNull();
      store.setState({ activeTab: "compare" });
      expect(message()).toBe(warning);
      handoffBuildToCompare(current);
      expect(message()).toBeUndefined();
      (byId(render(), "reference-entry-select")!.props.onChange as (event: unknown) => void)({ target: { value: "1" } });
      await settle();
      expect(message()).toBe(warning);
      expect(importWeGameBuildInWorker).toHaveBeenCalledOnce();
    });
  });

  it.each(["en", "zh-CN", "zh-TW"] as const)("localizes set labels and keeps incomplete warnings on their entry in %s", async locale => {
    const { build, store } = setup();
    store.setState({ locale });
    const ref = structuredClone(build);
    ref.treeSpecs = [{ ...ref.tree, title: undefined as never }, { ...ref.tree, title: "Spec 2" }];
    ref.itemSets = [{ id: "A", title: 42 as never, equipped: {} }, { id: "B", title: "Set 2", equipped: {} }];
    ref.skillSets = ["[Key|效果]", "Skill Set 2"].map(title => ({
      id: title, title, skills: ref.skills, mainSkillGroupId: ref.mainSkillGroupId,
    }));
    const group = ref.skills[0]!;
    group.label = undefined as never;
    group.gems.unshift({ ...group.gems[0]!, instanceId: "off", gemId: "poe1_wrath", enabled: false });
    handoffBuildToCompare(ref, undefined, { skippedPassivesCount: 3, skippedGemsCount: 7 });
    render();
    await settle();
    const tree = render();
    const warning = byId(tree, "reference-import-incomplete-warning")!;
    expect(warning.props.role).toBe("status");
    expect(warning.props.children).toMatch(/3.*7/);
    const labels = JSON.stringify(byId(tree, "reference-result"));
    expect(labels).not.toContain("[Key|");
    expect(labels).toContain("效果");
    if (locale !== "en") expect(labels).not.toMatch(/Default|Spec 2|Set 2/);
    else expect(JSON.stringify(byId(tree, "reference-main-skill-select"))).toContain("Arc");
    expect(JSON.stringify(byId(tree, "reference-weapon-set-select"))).not.toContain("III");
    handoffBuildToCompare(build);
    expect(byId(render(), "reference-import-incomplete-warning")).toBeUndefined();
    (byId(render(), "reference-entry-select")!.props.onChange as (event: unknown) => void)({ target: { value: "1" } });
    expect(byId(render(), "reference-import-incomplete-warning")).toBeDefined();
  });

  it("suspends normalization and copy when the active game changes", async () => {
    const { build, store } = setup();
    const ref = structuredClone(build);
    ref.config.pantheonMajor = "Lunaris";
    handoffBuildToCompare(ref);
    render();
    await settle();
    (byId(render(), "reference-normalize-config")!.props.onChange as (event: unknown) => void)({ target: { checked: true } });
    render();
    await settle();
    expect(byId(render(), "reference-normalize-config")!.props.checked).toBe(true);
    store.setState({ build: getSampleBuild("poe2") });
    render();
    await settle();
    expect(byId(render(), "reference-normalize-config")!.props).toMatchObject({ checked: false, disabled: true });
    (byId(render(), "compare-subtab-config")!.props.onClick as () => void)();
    const copy = byId(render(), "compare-copy-reference-config")!;
    expect(copy.props.disabled).toBe(true);
    (copy.props.onClick as () => void)();
    expect(store.getState().updateConfig).not.toHaveBeenCalled();
  });

  it("does not let an obsolete batch finally settle a newer pending request", async () => {
    const { calc, store, submit } = setup();
    const old = deferred<Record<string, CalcOutput>>(),
      fresh = deferred<Record<string, CalcOutput>>();
    mock.batch
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(fresh.promise);
    submit();
    await settle();
    store.setState({ dataLoading: true });
    store.setState({ dataLoading: false });
    render();
    submit();
    await settle();
    old.resolve({ current: calc, reference: calc });
    await settle();
    expect(byId(render(), "reference-import")!.props.disabled).toBe(true);
    expect(byId(render(), "reference-numbers")).toBeUndefined();
    fresh.resolve({ current: calc, reference: calc });
    await settle();
    expect(byId(render(), "reference-numbers")).toBeDefined();
    expect(byId(render(), "reference-import")!.props.disabled).toBe(false);
  });

  it.each(["reference-clear", "reference-remove", "reference-entry-select"])(
    "rejects a captured tree transform after %s", async action => {
      const { store, submit } = setup();
      submit();
      await settle();
      if (action === "reference-entry-select") {
        submit("second");
        await settle();
      }
      (byId(render(), "compare-subtab-tree")!.props.onClick as () => void)();
      const tree = render();
      const view = find(tree, el => el.type === CompareTreeView)!;
      const transform = view.props.onTransformBuild as (updater: (cur: Build) => Build) => boolean;
      const control = byId(tree, action)!;
      if (action === "reference-entry-select") {
        (control.props.onChange as (event: unknown) => void)({ target: { value: "1" } });
        expect(byId(render(), action)?.props.value).toBe("1");
      } else {
        (control.props.onClick as () => void)();
        expect(byId(render(), "reference-result")).toBeUndefined();
      }
      const updater = vi.fn((cur: Build) => ({ ...cur, level: cur.level + 1 }));
      expect(transform(updater)).toBe(false);
      expect(updater).not.toHaveBeenCalled();
      expect(store.getState().transformBuild).not.toHaveBeenCalled();
    },
  );

  it("mounts all six sub-tabs and guards build transforms against no-ops and stale epochs", async () => {
    const { build, store, submit } = setup();
    submit();
    await settle();
    let tree = render();
    expect(find(tree, el => el.type === ComparePowerReport)).toBeDefined();
    for (const [id, component] of [
      ["compare-subtab-tree", CompareTreeView],
      ["compare-subtab-items", CompareItemsView],
      ["compare-subtab-skills", CompareSkillsView],
      ["compare-subtab-calcs", CompareCalcsView],
    ] as const) {
      (byId(render(), id)!.props.onClick as () => void)();
      tree = render();
      expect(find(tree, el => el.type === component)).toBeDefined();
    }
    (byId(render(), "compare-subtab-tree")!.props.onClick as () => void)();
    const treeView = find(render(), el => el.type === CompareTreeView)!;
    const onTransform = treeView.props.onTransformBuild as (updater: (cur: Build) => Build) => boolean;
    expect(onTransform(cur => cur)).toBe(false);
    expect(store.getState().transformBuild).not.toHaveBeenCalled();
    expect(onTransform(cur => ({ ...cur, level: cur.level + 1 }))).toBe(true);
    expect(store.getState().transformBuild).toHaveBeenCalledTimes(1);
    // Simulate a pre-render store build change invalidating the captured closure
    store.setState({ build: structuredClone(build) });
    expect(onTransform(cur => ({ ...cur, level: cur.level + 2 }))).toBe(false);
    expect(store.getState().transformBuild).toHaveBeenCalledTimes(1);
  });
});

for (const game of ['poe1', 'poe2'] as const) it.each(['en', 'zh-CN', 'zh-TW'] as const)(`omits top CalculationCoveragePanel on ${game} CalcsTab while keeping pending readiness guard in %s`, locale => {
  const { calc, store } = setup();
  hooks.slots.forEach(slot => slot.cleanup?.()); hooks.slots = []; hooks.effects = [];
  calc.coverage = { totalLines: 1, parsedLines: 0, unparsedMods: [], details: { entries: [], omittedKnownEntries: 0, limitations: ['recognition-not-application'] } };
  store.setState({ build: structuredClone(getSampleBuild(game)), locale, calc, calcReady: false } as never);
  hooks.cursor = 0;
  const pendingView = CalcsTab();
  expect(find(pendingView, e => e.type === CalculationCoveragePanel)).toBeUndefined();
  expect(pendingView.props['data-testid']).toBe('calcs-pending-view');
  expect(pendingView.props['aria-busy']).toBe('true');
  store.setState({ calcReady: true }); hooks.cursor = 0;
  const ready = CalcsTab();
  expect(find(ready, e => e.type === CalculationCoveragePanel)).toBeUndefined();
  expect(byId(ready, 'calcs-main-skill-damage')).toBeDefined();
  expect(byId(ready, 'calcs-mod-coverage')).toBeDefined();
});

it("invalidates Calcs scenario/progression publications for pre-render readiness round trips", async () => {
  const { build, calc, store } = setup();
  hooks.slots.forEach((slot) => slot.cleanup?.());
  hooks.slots = [];
  hooks.effects = [];
  mock.batch.mockClear();
  const pending: Array<
    ReturnType<typeof deferred<Record<string, CalcOutput>>>
  > = [];
  mock.batch.mockImplementation(() => {
    const task = deferred<Record<string, CalcOutput>>();
    pending.push(task);
    return task.promise;
  });
  const renderCalcs = () => {
    hooks.cursor = 0;
    const tree = CalcsTab();
    hooks.effects.splice(0).forEach((effect) => effect());
    return tree;
  };
  renderCalcs();
  expect(pending).toHaveLength(2);
  const results = (call: number) =>
    Object.fromEntries(
      mock.batch.mock.calls[call]![0].map((entry: { key: string }) => [
        entry.key,
        {
          ...calc,
          defence: { ...calc.defence, life: 918273645 },
          offence: { ...calc.offence, totalDps: 918273645, fullDps: 918273645 },
        },
      ]),
    );
  pending[0]!.resolve(results(0));
  pending[1]!.resolve(results(1));
  await settle();
  expect(JSON.stringify(byId(renderCalcs(), "calcs-scenarios"))).toContain(
    "918",
  );
  store.setState({ calcReady: false });
  store.setState({ calcReady: true });
  let tree = renderCalcs();
  expect(JSON.stringify(byId(tree, "calcs-scenarios"))).not.toContain("918");
  expect(JSON.stringify(byId(tree, "calcs-progression"))).not.toContain("918");
  expect(pending).toHaveLength(4);
  store.setState({ build: structuredClone(build) });
  store.setState({ build });
  renderCalcs();
  pending[2]!.resolve(results(2));
  pending[3]!.resolve(results(3));
  await settle();
  tree = renderCalcs();
  expect(JSON.stringify(byId(tree, "calcs-scenarios"))).not.toContain("918");
  expect(JSON.stringify(byId(tree, "calcs-progression"))).not.toContain("918");
});
