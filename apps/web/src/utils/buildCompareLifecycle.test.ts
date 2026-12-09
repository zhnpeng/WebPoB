import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import type { Build, CalcOutput } from "@webpob/core";
import { getSampleBuild, getTreeForGame, registerTreeData } from "@webpob/data";
import { createEmptyCalcOutput } from "./emptyCalcOutput";
import { BuildCompare } from "../components/BuildCompare";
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
    locale: "en" as const,
    activeTab: "compare",
    calcReady: true,
    dataLoading: false,
    treeRevision: 1,
    corsProxyUrl: "/api/proxy",
  }));
  mock.state = store.getState();
  mock.subscribe = store.subscribe;
  store.subscribe((state) => {
    mock.state = state;
  });
  mock.parse.mockResolvedValue({ build, game: "poe1" });
  mock.batch.mockResolvedValue({ current: calc, reference: calc });
  render();
  const submit = () => {
    let tree = render();
    (byId(tree, "reference-input")!.props.onChange as (event: unknown) => void)(
      { target: { value: "code" } },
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
    const again = find(
      tree,
      (element) =>
        element.type === "button" &&
        String(element.props.children).includes("Compare again"),
    )!;
    (again.props.onClick as () => void)();
    await settle();
    expect(byId(render(), "reference-numbers")).toBeDefined();
    expect(mock.batch.mock.calls.at(-1)![0][1].build).toEqual(reference);
    expect(
      Object.isFrozen(mock.batch.mock.calls.at(-1)![0][1].build.tree),
    ).toBe(true);
    expect(store.getState().build.level).toBe(build.level + 1);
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
