import { describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import { getSampleBuild, registerTreeData, getTreeForGame } from "@webpob/data";
import type { Build } from "@webpob/core";
import { createEmptyCalcOutput } from "./emptyCalcOutput";
import {
  ReferenceComparisonController,
  bindReferenceInvalidation,
  type ReferenceServices,
} from "./referenceComparison";
import {
  buildDifferences,
  comparisonCompatibility,
  deltaPercent,
  frozenBuild,
  inspectorRow,
} from "./buildExperience";

function fixture(): Build {
  const build = structuredClone(getSampleBuild("poe1"));
  build.tree.treeVersion = "experience_test";
  registerTreeData({
    ...getTreeForGame("poe1"),
    version: "experience_test",
    isOfficialFull: true,
  });
  return build;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}
function setup(build = fixture()) {
  const output = createEmptyCalcOutput(build);
  output.context = {
    requestedGame: build.game,
    resolvedGame: build.game,
    requestedTreeVersion: build.tree.treeVersion,
    resolvedTreeVersion: build.tree.treeVersion,
    dataRevision: JSON.stringify(['manifest-v1', 1, [['synthetic-tree.json', 'synthetic-hash']]]),
    status: "ready",
    reasons: [],
    assets: [{ file: "synthetic-tree.json", hash: 'synthetic-hash', required: true, status: "ready" }],
  };
  output.breakdowns = [
    {
      label: "Maximum Life",
      labelZh: "最大生命",
      base: 100,
      incPct: 0,
      moreMultiplier: 1,
      total: 100,
      sources: [],
    },
  ];
  const api: ReferenceServices = {
    import: vi.fn(async () => ({ build, game: build.game })),
    remote: vi.fn(async () => "resolved-code"),
    batch: vi.fn(async () => ({ current: output, reference: output })),
    available: () => true,
    verifiedContext: () => true,
  };
  return {
    build,
    output,
    api,
    controller: new ReferenceComparisonController(api),
  };
}
describe("reference comparison service lifecycle", () => {
  it.each([
    "edit",
    "game",
    "pending",
    "loading",
    "revision",
    "locale",
    "undo-redo",
  ])(
    "invalidates %s synchronously through the actual store subscription before deferred import resolves",
    async (change) => {
      const { build, controller, api } = setup();
      const store = createStore(() => ({
        build,
        locale: "en" as const as import("@webpob/core").Locale,
        calcReady: true,
        dataLoading: false,
        treeRevision: 1,
      }));
      const invalidate = vi.fn(() => controller.invalidate());
      const unsubscribe = bindReferenceInvalidation(
        store.subscribe,
        invalidate,
      );
      const remote = deferred<string>();
      api.remote = vi.fn(() => remote.promise);
      const task = controller.resolve(
        "https://pobb.in/example",
        build,
        "en",
        "",
      );
      if (change === "edit")
        store.setState({ build: { ...build, activeWeaponSet: 2 } });
      if (change === "game") store.setState({ build: getSampleBuild("poe2") });
      if (change === "pending") {
        store.setState({ calcReady: false });
        store.setState({ calcReady: true });
      }
      if (change === "loading") store.setState({ dataLoading: true });
      if (change === "revision") store.setState({ treeRevision: 2 });
      if (change === "locale") store.setState({ locale: "zh-CN" });
      if (change === "undo-redo") {
        store.setState({ build: structuredClone(build) });
        store.setState({ build });
      }
      expect(invalidate).toHaveBeenCalled();
      remote.resolve("obsolete-code");
      expect(await task).toBeNull();
      expect(api.import).not.toHaveBeenCalled();
      expect(api.batch).not.toHaveBeenCalled();
      unsubscribe();
    },
  );
  it("resolves a link through import then calculates a frozen captured pair without mutating editor or reference", async () => {
    const { build, controller, api } = setup();
    const before = JSON.stringify(build);
    const result = await controller.resolve(
      "https://pobb.in/example",
      build,
      "zh-CN",
      "/api/proxy",
    );
    expect(api.import).toHaveBeenCalledWith("resolved-code");
    const pair = vi.mocked(api.batch).mock.calls[0]![0];
    expect(pair.map((entry) => entry.key)).toEqual(["current", "reference"]);
    expect(pair[0]!.build).not.toBe(build);
    expect(Object.isFrozen(pair[0]!.build.config)).toBe(true);
    expect(Object.isFrozen(result!.reference.skills[0]!.gems)).toBe(true);
    expect(result!.pair).not.toBeNull();
    expect(JSON.stringify(build)).toBe(before);
  });
  it("invalidates remote completion before parsing after clear, game change, edit or unmount", async () => {
    const { controller, api, build } = setup();
    const remote = deferred<string>();
    api.remote = vi.fn(() => remote.promise);
    const task = controller.resolve(
      "https://pobb.in/example",
      build,
      "en",
      "/api/proxy",
    );
    controller.invalidate();
    remote.resolve("late-code");
    expect(await task).toBeNull();
    expect(api.import).not.toHaveBeenCalled();
    expect(api.batch).not.toHaveBeenCalled();
  });
  it("rejects stale import A after import B supersedes it", async () => {
    const { controller, api, build } = setup();
    const first = deferred<{ build: Build; game: "poe1" }>();
    vi.mocked(api.import).mockImplementationOnce(() => first.promise);
    const a = controller.resolve("A", build, "en", "");
    const b = await controller.resolve("B", build, "en", "");
    first.resolve({ build, game: "poe1" });
    expect(await a).toBeNull();
    expect(b!.pair).not.toBeNull();
    expect(api.batch).toHaveBeenCalledTimes(1);
  });
  it("rejects a late batch result after invalidation", async () => {
    const { controller, api, build, output } = setup();
    const batch = deferred<Record<string, typeof output>>();
    api.batch = vi.fn(() => batch.promise);
    const pending = controller.resolve(build, build, "en", "");
    controller.invalidate();
    batch.resolve({ current: output, reference: output });
    expect(await pending).toBeNull();
  });
  it("preserves a cross-game reference for structural comparison without running calculation", async () => {
    const { controller, api, build } = setup();
    const result = await controller.resolve(
      getSampleBuild("poe2"),
      build,
      "en",
      "",
    );
    expect(result).toMatchObject({ compatibility: "game", pair: null });
    expect(api.batch).not.toHaveBeenCalled();
  });
  it("does not silently normalize enemy, multipart/stage/stat-set/minion or weapon context", async () => {
    const { build, controller, api } = setup();
    const reference = structuredClone(build);
    reference.config.enemyFireResist = 123;
    reference.skills[0]!.gems[0]!.stageCount = 7;
    const result = await controller.resolve(reference, build, "en", "");
    expect(result).toMatchObject({ compatibility: "context", pair: null });
    expect(result!.reference.config.enemyFireResist).toBe(123);
    expect(api.batch).not.toHaveBeenCalled();
  });
  it("returns structural only for empty, partial or failed worker output and unavailable Worker", async () => {
    const { build, controller, api, output } = setup();
    output.warnings = [
      { code: "DATA_INCOMPLETE", message: { en: "Incomplete", zh: "不完整" } },
    ];
    expect((await controller.resolve(build, build, "en", ""))!.pair).toBeNull();
    api.available = () => false;
    expect((await controller.resolve(build, build, "en", ""))!.pair).toBeNull();
    await expect(controller.resolve("code", build, "en", "")).rejects.toThrow(
      "REFERENCE_WORKER_UNAVAILABLE",
    );
  });
  it("propagates genuine import failure instead of a successful empty result", async () => {
    const { build, controller, api } = setup();
    api.import = vi.fn(async () => {
      throw new Error("Invalid XML");
    });
    await expect(
      controller.resolve("invalid", build, "en", ""),
    ).rejects.toThrow("Invalid XML");
    expect(api.batch).not.toHaveBeenCalled();
  });
  it("does not infer resolved worker context from the main-thread tree or successful batch", async () => {
    const { build, controller, api } = setup();
    delete api.verifiedContext;
    expect((await controller.resolve(build, build, "en", ""))!.pair).toBeNull();
  });
  it("retains structural reference on batch failure and rejects mismatched data revisions", async () => {
    const { build, controller, api, output } = setup();
    api.batch = vi.fn(async () => {
      throw new Error("Worker failed");
    });
    expect((await controller.resolve(build, build, "en", ""))!.pair).toBeNull();
    const changed = structuredClone(output);
    changed.context!.dataRevision = "other-revision";
    api.batch = vi.fn(async () => ({ current: output, reference: changed }));
    expect((await controller.resolve(build, build, "en", ""))!.pair).toBeNull();
  });
});
describe("current-schema comparison and display", () => {
  it("requires an exact loaded historical tree, rejecting fallback and unspecified versions", () => {
    const a = fixture(),
      b = structuredClone(a);
    a.tree.treeVersion = b.tree.treeVersion = "not_loaded_historical";
    expect(comparisonCompatibility(a, b)).toBe("unresolved");
    b.tree.treeVersion = "different";
    expect(comparisonCompatibility(a, b)).toBe("tree");
    a.tree.treeVersion = b.tree.treeVersion = "";
    expect(comparisonCompatibility(a, b)).toBe("tree");
  });
  it("includes secondary ascendancy, tattoos/jewel sockets, full skill selectors, subsockets and inactive sets", () => {
    const a = fixture(),
      b = structuredClone(a);
    b.secondaryAscendancyId = "bloodline_test";
    b.tree.nodeOverrides = { 1: { name: "Tattoo", stats: ["+5 to Strength"] } };
    b.tree.socketedJewels = { 2: "jewel-1" };
    Object.assign(b.skills[0]!.gems[0]!, {
      skillPart: 2,
      statSetIndex: 3,
      stageCount: 4,
      skillMinion: "SyntheticMinion",
      skillMinionSkill: 2,
      skillMinionItemSet: "guardian",
    });
    b.items.synthetic = {
      id: "synthetic",
      name: "Synthetic",
      baseName: "Test",
      rarity: "RARE",
      quality: 0,
      slotType: "Weapon 1",
      implicits: [],
      explicits: [],
      runes: ["RuneA", "RuneB"],
    };
    b.itemSets = [
      { id: "second", title: "Second", equipped: { "Weapon 1": "synthetic" } },
    ];
    b.config.enemyColdResist = 42;
    expect(buildDifferences(a, b)).toEqual([
      "character",
      "tree",
      "skills",
      "equipment",
      "sets",
      "config",
    ]);
    expect(buildDifferences(a, frozenBuild(a))).toEqual([]);
  });
  it("never substitutes another metric for unsupported aggregate DPS or EHP", () => {
    const { output } = setup();
    expect(inspectorRow(output, "life")?.label).toBe("Maximum Life");
    expect(inspectorRow(output, "dps")).toBeUndefined();
    expect(inspectorRow(output, "ehp")).toBeUndefined();
    expect(inspectorRow(output, "constructor")).toBeUndefined();
  });
  it("has no invented percentage on a zero/nonfinite baseline", () => {
    expect(deltaPercent(100, 0)).toBeNull();
    expect(deltaPercent(0, 0)).toBeNull();
    expect(deltaPercent(Infinity, 1)).toBeNull();
    expect(deltaPercent(50, 100)).toBe(-50);
  });
});
