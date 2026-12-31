import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { encodeBuildToPobCode, importBuildFromCode, parseWeGamePoe2BuildWithDiagnostics } from "@webpob/codec";
import { calculateBuild, resolveGroupActiveCandidates, runCalcSetup } from "@webpob/calc";
import { createStore } from "zustand/vanilla";
import { getSampleBuild, registerTreeData, getTreeForGame, getGemsForGame, registerGemsData, setRegisteredGems } from "@webpob/data";
import { showGemSkillPart } from "./combatControls";
import type { Build } from "@webpob/core";
import { createEmptyCalcOutput } from "./emptyCalcOutput";
import {
  ReferenceComparisonController,
  bindReferenceInvalidation,
  deriveEffectiveReferenceBuild,
  defaultReferenceServices,
  extractWeGameImportDiagnostics,
  referenceActiveSkill,
  type ReferenceServices,
} from "./referenceComparison";
import {
  buildDifferences,
  comparisonCompatibility,
  deltaPercent,
  frozenBuild,
  hasComparisonContextDiff,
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
  it("prefers WeGame worker counts, including zero, over arrays and generated notes", () => {
    const decoded = parseWeGamePoe2BuildWithDiagnostics({ skills: { skills: [
      { baseType: "Unknown Skill" }, { baseType: "Spark", socketedItems: [{ baseType: "Unknown Support", support: true }] },
    ] } });
    expect(decoded.skippedGems).toHaveLength(2);
    expect(extractWeGameImportDiagnostics({ build: decoded.build })).toEqual({ skippedGemsCount: 2 });
    expect(extractWeGameImportDiagnostics({ ...decoded, skippedGems: [{}] })).toEqual({ skippedGemsCount: 1 });
    expect(extractWeGameImportDiagnostics({ ...decoded, skippedGemsCount: 0 })).toBeUndefined();
  });

  it("retains worker counts through direct WeGame imports with and without numerical results", async () => {
    const build = structuredClone(getSampleBuild("poe2"));
    build.tree.treeVersion = "wegame_test";
    registerTreeData({ ...getTreeForGame("poe2"), version: "wegame_test", isOfficialFull: true });
    const { controller, api } = setup(build);
    api.remote = defaultReferenceServices.remote;
    vi.stubGlobal("Worker", class {
      onmessage?: (event: unknown) => void;
      postMessage({ id }: { id: number }) {
        this.onmessage?.({ data: { id, ok: true, build, game: "poe2", skippedGemsCount: 2 } });
      }
      terminate() {}
    });
    try {
      const url = "https://www.wegame.com.cn/helper/poe2/#/share/Example123";
      for (const current of [build, getSampleBuild("poe1")]) {
        const result = await controller.resolve(url, current, "en", "/api/proxy");
        expect(result?.importDiagnostics).toEqual({ skippedGemsCount: 2 });
        expect(Object.isFrozen(result?.importDiagnostics)).toBe(true);
        expect(Boolean(result?.pair)).toBe(current.game === "poe2");
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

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
  it("recalculates a PoE 2 1_0 reference with an explicit NaN Festering Wounds override", async () => {
    const build = structuredClone(getSampleBuild("poe2"));
    build.tree.treeVersion = "1_0";
    registerTreeData({ ...getTreeForGame("poe2", "1_0"), version: "1_0", isOfficialFull: true });
    const { controller, api, output } = setup(build);
    const reference = structuredClone(build);
    reference.config.festeringWoundsStacks = NaN;
    reference.config.rawInputs = { multiplierFesteringWounds: 15 };
    vi.mocked(api.batch).mockImplementation(async entries => Object.fromEntries(entries.map(({ key, build }) => [
      key, { ...calculateBuild(build), context: output.context },
    ])));

    const result = await controller.resolve(reference, build, "en", "");
    expect(api.batch).toHaveBeenCalledOnce();
    expect(result?.pair).toBeTruthy();
    const evaluated = vi.mocked(api.batch).mock.calls[0]![0].find(entry => entry.key === "reference")!.build;
    expect(runCalcSetup(evaluated).auraEnemyDb.getEvalContext().multipliers.FesteringWounds).toBe(0);
  });
  it("does not silently normalize enemy, multipart/stage/stat-set/minion or weapon context", async () => {
    const { build, controller, api } = setup();
    const reference = structuredClone(build);
    reference.config.enemyFireResist = 123;
    reference.skills[0]!.gems[0]!.stageCount = 7;
    reference.activeWeaponSet = 2;
    const result = await controller.resolve(reference, build, "en", "");
    expect(result?.compatibility).toBe("compatible");
    expect(result?.pair).toBeTruthy();
    expect(hasComparisonContextDiff(build, reference)).toBe(true);
    expect(hasComparisonContextDiff(build, frozenBuild(build))).toBe(false);
    expect(result!.reference).toEqual(reference);
    expect(vi.mocked(api.batch).mock.calls[0]![0][1]!.build).toEqual(reference);
    const normalized = await controller.resolve(reference, build, "en", "", { normalizeConfigToCurrent: true });
    expect(normalized?.pair).toBeTruthy();
    expect(normalized?.reference.config.enemyFireResist).toBe(123);
    expect(normalized?.effectiveReference.config).toEqual(build.config);
    expect(normalized?.effectiveReference.config).not.toBe(build.config);
    expect(vi.mocked(api.batch).mock.calls[1]![0][1]!.build).toBe(normalized?.effectiveReference);
  });
  it("applies spec, skill, part and item selections only to the evaluation copy", () => {
    const build = fixture();
    const ref = structuredClone(build);
    ref.treeSpecs = [ref.tree, { ...ref.tree, title: "Other spec", allocatedNodeIds: [17] }];
    ref.skillSets = [{ id: "skills", title: "Other skills", skills: ref.skills, mainSkillGroupId: ref.skills[1]!.id }];
    ref.itemSets = [{ id: "gear", title: "Gear", equipped: {}, activeFlaskSlots: {}, weaponSet: 2 }];
    const before = structuredClone(ref);
    const overrides = { treeSpecIndex: 1, skillSetIndex: 0, itemSetIndex: 0 };
    const auto = deriveEffectiveReferenceBuild(ref, build, overrides);
    expect(auto.tree).toEqual(ref.treeSpecs[1]);
    expect(auto.mainSkillGroupId).toBe(ref.skills[1]!.id);
    expect(auto.activeWeaponSet).toBe(2);
    expect(auto.equipped).toEqual({});
    expect(auto.activeFlaskSlots).toEqual({});
    const explicit = deriveEffectiveReferenceBuild(ref, build, {
      ...overrides, activeWeaponSet: 3, mainSkillGroupId: ref.skills[0]!.id, mainGemSkillPart: 2,
    });
    expect(explicit).toMatchObject({
      activeTreeSpecIndex: 1, activeItemSetIndex: 0, activeSkillSetIndex: 0,
      activeWeaponSet: 1, mainSkillGroupId: ref.skills[0]!.id,
    });
    expect(explicit.skills[0]!.gems[0]!.skillPart).toBe(2);
    expect(explicit.skills[0]!.gems[1]!.skillPart).toBeUndefined();
    expect(Object.isFrozen(explicit.config)).toBe(true);
    expect(ref).toEqual(before);
    expect(deriveEffectiveReferenceBuild(ref, build, {
      treeSpecIndex: -1, skillSetIndex: 20, itemSetIndex: 10, mainSkillGroupId: "missing",
    })).toEqual(ref);
  });
  it("accepts independent verified historical trees but rejects fallback and skips blank versions", async () => {
    const { controller, api, build, output } = setup();
    const ref = structuredClone(build);
    ref.tree.treeVersion = "different";
    expect(await controller.resolve(ref, build, "en", "")).toMatchObject({ compatibility: "tree", pair: null });
    const historical = structuredClone(output);
    historical.context!.requestedTreeVersion = historical.context!.resolvedTreeVersion = "3_26";
    ref.treeSpecs = [ref.tree, { ...ref.tree, treeVersion: "3_26" }];
    vi.mocked(api.batch).mockResolvedValue({ current: output, reference: historical });
    const result = await controller.resolve(ref, build, "en", "", { treeSpecIndex: 1 });
    expect(result?.pair).toBeTruthy();
    expect(result?.reference.tree.treeVersion).toBe("different");
    ref.tree.treeVersion = "";
    expect((await controller.resolve(ref, build, "en", ""))?.pair).toBeNull();
    expect(api.batch).toHaveBeenCalledTimes(2);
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
  it("includes secondary ascendancy, tattoos/Timeless, full skill selectors, subsockets and inactive sets", () => {
    const a = fixture(),
      b = structuredClone(a);
    b.secondaryAscendancyId = "bloodline_test";
    b.tree.nodeOverrides = { 1: { name: "Tattoo", stats: ["+5 to Strength"] } };
    b.tree.socketedJewels = { 2: "timeless" };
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

describe("reference input routing", () => {
  it("never sends local fragments or malformed local links to the proxy", async () => {
    const { build, controller, api } = setup();
    const code = encodeBuildToPobCode(build);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    try {
      for (const prefix of ["https://example.test/#pob=", "http://example.test/?lang=zh-CN#pob=", "#pob=", "pob="]) {
        const input = prefix + encodeURIComponent(code);
        await controller.resolve(input, build, "en", "/api/proxy");
        expect(api.import).toHaveBeenLastCalledWith(code);
        expect(await defaultReferenceServices.remote(input, "/api/proxy", () => true)).toBe(code);
        for (const invalid of ["", "bad", "%", "https://pobb.in/example"]) {
          await expect(controller.resolve(prefix + invalid, build, "en", "")).rejects.toThrow();
          await expect(defaultReferenceServices.remote(prefix + invalid, "", () => true)).rejects.toThrow();
        }
      }
      await expect(controller.resolve("https://pobb.in/example#pob", build, "en", "")).rejects.toThrow();
      expect(api.remote).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(["https://pobb.in/example", "https://poe.ninja/poe1/pob/example",
    "https://www.wegame.com.cn/helper/poe2/#/share/Example123", "https://maxroll.gg/poe2/planner/abcd"])(
    "keeps remote routing for %s", async url => {
      const { build, controller, api } = setup();
      await controller.resolve(url, build, "en", "");
      expect(api.remote).toHaveBeenCalledTimes(1);
      expect(vi.mocked(api.remote).mock.calls[0]![0]).toBe(url);
    });
});

describe("PoE 1 reference skill expansion", () => {
  const original = getGemsForGame("poe1");
  beforeAll(() => {
    registerGemsData("poe1", JSON.parse(readFileSync("apps/web/public/data/poe1-gems.json", "utf8")));
  });
  afterAll(() => setRegisteredGems("poe1", original));

  it.each([
    [true, true, ["Vaal Arc", "Arc", "Fireball"]],
    [false, true, ["Arc", "Fireball"]],
    [true, false, ["Vaal Arc", "Arc", "Fireball"]],
    [false, false, ["Arc", "Fireball"]],
  ] as const)("aligns mainActiveSkill 2 with Vaal Arc toggles %s / %s", (first, second, expected) => {
    const { build } = importBuildFromCode(`<PathOfBuilding>
      <Build level="92" className="Witch" ascendClassName="Elementalist" mainSocketGroup="1" />
      <Skills activeSkillSet="1"><SkillSet id="1">
        <Skill enabled="true" mainActiveSkill="2" mainActiveSkillCalcs="2" label="Main 6L Arc" slot="Body Armour">
          <Gem gemId="poe1_vaalarc" nameSpec="Vaal Arc" level="20" quality="20" enabled="true" enableGlobal1="${first}" enableGlobal2="${second}" />
          <Gem gemId="poe1_fireball" nameSpec="Fireball" level="20" quality="20" enabled="true" />
        </Skill>
      </SkillSet></Skills>
    </PathOfBuilding>`);
    const group = build.skills.find(g => g.id === build.mainSkillGroupId)!;
    const { effectiveActiveCandidates } = resolveGroupActiveCandidates(build, group);
    expect(effectiveActiveCandidates.map(candidate => candidate.def.name.en)).toEqual(expected);
    const selected = referenceActiveSkill(build, group)!;
    const offence = calculateBuild(build).offence;
    expect(offence.mainSkillName?.en).toBe(expected[1]);
    expect(selected.def.name.en).toBe(offence.mainSkillName?.en);
    expect(selected.inst.instanceId).toBe(offence.mainSkillGemInstanceId);
    expect(referenceActiveSkill(build, group, selected.inst.instanceId)?.def.id).toBe(selected.def.id);
    expect(showGemSkillPart(selected.def)).toBe(expected[1] === "Fireball");
    const withPart = (mainGemInstanceId?: string) =>
      deriveEffectiveReferenceBuild(build, build, { mainGemInstanceId, mainGemSkillPart: 2 }).skills[0]!.gems;
    if (expected[1] === "Arc") {
      expect(selected.def.parts).toBeUndefined();
      expect(withPart(group.gems[1]!.instanceId)).toEqual(group.gems);
      expect(withPart(selected.inst.instanceId)[1]).toEqual(group.gems[1]);
      expect(withPart()[1]).toEqual(group.gems[1]);
    } else {
      expect(withPart().map(gem => gem.skillPart)).toEqual([undefined, 2]);
    }
  });

  it.each(["shockwave", "voidshockwave", "windburst"])("leaves %s support untouched when its granted effect is selected", name => {
    const build = fixture();
    const group = build.skills[0]!;
    group.gems = [{ ...group.gems[0]!, gemId: "poe1_support" + name }];
    const selected = referenceActiveSkill(build, group);
    expect(selected?.supportInstanceId).toBe(group.gems[0]!.instanceId);
    expect(deriveEffectiveReferenceBuild(build, build, { mainGemSkillPart: 2 }).skills[0]!.gems).toEqual(group.gems);
  });
});

describe.each(["poe1", "poe2"] as const)("reference evaluation for %s", game => {
  it("targets one enabled active instance, ignoring supports, disabled gems and stale selections", () => {
    const build = structuredClone(getSampleBuild(game));
    const group = build.skills[0]!;
    const [first, support] = group.gems;
    group.gems = [{ ...first!, instanceId: "disabled", enabled: false }, support!, first!,
      { ...first!, instanceId: "second", skillPart: 1 }];
    group.mainActiveSkillIndex = 2;
    expect(referenceActiveSkill(build, group)?.inst.instanceId).toBe("second");
    const overrides = { mainSkillGroupId: group.id, mainGemSkillPart: 2 };
    const evaluate = (mainGemInstanceId?: string) =>
      deriveEffectiveReferenceBuild(build, build, { ...overrides, mainGemInstanceId }).skills[0]!.gems;
    expect(evaluate().map(gem => gem.skillPart)).toEqual([undefined, undefined, undefined, 2]);
    expect(evaluate()[3]!.statSetIndex).toBe(game === "poe2" ? 2 : undefined);
    for (const id of [first!.instanceId, "disabled", "removed", support!.instanceId]) expect(evaluate(id)).toEqual(group.gems);
    const other = { ...group, id: "other" };
    build.skillSets = [{ id: "B", title: "B", mainSkillGroupId: other.id, skills: [other] }];
    const switched = deriveEffectiveReferenceBuild(build, build, { ...overrides, skillSetIndex: 0 });
    expect(switched.mainSkillGroupId).toBe(other.id);
    expect(switched.skills[0]).toEqual(other);
  });

  it("rejects unsupported parts when the gem has part metadata", () => {
    const build = structuredClone(getSampleBuild(game));
    const gem = build.skills[0]!.gems[0]!;
    const catalog = getGemsForGame(game);
    try {
      setRegisteredGems(game, catalog.map(def => def.id === gem.gemId
        ? { ...def, parts: [{ index: 1, name: "First" }, { index: 2, name: "Second" }] } : def));
      const evaluate = (mainGemSkillPart: number) => deriveEffectiveReferenceBuild(build, build,
        { mainGemSkillPart }).skills[0]!.gems[0]!.skillPart;
      expect(evaluate(2)).toBe(2);
      for (const part of [0, 1.5, 3, Infinity]) expect(evaluate(part)).toBe(gem.skillPart);
    } finally {
      setRegisteredGems(game, catalog);
    }
  });

  it("checks weapon availability after switching specs and synchronizes bloodlines", () => {
    const build = structuredClone(getSampleBuild(game));
    const third = { activeWeaponSet: 3 as const };
    expect(deriveEffectiveReferenceBuild(build, build, third).activeWeaponSet).toBe(1);
    build.secondaryAscendancyId = "bloodline_aul";
    build.treeSpecs = [{ ...build.tree, weaponSet3NodeIds: [1], secondaryAscendancyId: "bloodline_other" },
      { ...build.tree, secondaryAscendancyId: undefined }];
    const a = deriveEffectiveReferenceBuild(build, build, { ...third, treeSpecIndex: 0 });
    const b = deriveEffectiveReferenceBuild(build, build, { ...third, treeSpecIndex: 1 });
    expect(a.activeWeaponSet).toBe(game === "poe2" ? 3 : 1);
    expect(b.activeWeaponSet).toBe(1);
    if (game === "poe1") {
      expect(a.secondaryAscendancyId).toBe("bloodline_other");
      expect(b.secondaryAscendancyId).toBeUndefined();
    }
  });

  it("suspends normalization on game changes or malformed configuration", () => {
    const build = getSampleBuild(game);
    const overrides = { normalizeConfigToCurrent: true };
    const other = getSampleBuild(game === "poe1" ? "poe2" : "poe1");
    const ref = structuredClone(build);
    ref.config.enemyLevel = 21;
    expect(deriveEffectiveReferenceBuild(ref, other, overrides).config).toEqual(ref.config);
    expect(deriveEffectiveReferenceBuild(ref, build, overrides).config).toEqual(build.config);
    expect(deriveEffectiveReferenceBuild(ref, { ...build, config: {} as Build["config"] }, overrides).config).toEqual(ref.config);
  });
});
