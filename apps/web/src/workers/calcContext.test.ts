import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Build, CalcOutput, PassiveTreeData } from "@webpob/core";
import { getSampleBuild, POE1_TREE, type DataManifest } from "@webpob/data";
import {
  resolveWorkerContext,
  verifiedOutputContext,
  type WorkerCoreEvidence,
} from "./calcContext";

const state = vi.hoisted(() => ({
  tree: null as PassiveTreeData | null,
  manifest: null as DataManifest | null,
  matcher: true,
  gemsFallback: false,
  coreLoads: 0,
}));
vi.mock("@webpob/data", async (original) => {
  const actual = await original<typeof import("@webpob/data")>();
  return {
    ...actual,
    getTreeForGame: vi.fn(() => state.tree!),
    hasRegisteredClasses: () => true,
    loadDataManifest: vi.fn(async () => {
      state.coreLoads++;
      return state.manifest;
    }),
    loadOfficialTree: vi.fn(async () => state.tree!),
    loadOfficialClasses: vi.fn(async () => actual.getClassesForGame("poe1")),
    loadOfficialGems: vi.fn(async () =>
      state.gemsFallback ? actual.POE1_GEMS : [...actual.POE1_GEMS],
    ),
    loadOfficialBaseItems: vi.fn(async () => 1),
    loadOfficialClusterNotables: vi.fn(async () => 1),
    loadOfficialStatMatcher: vi.fn(async () =>
      state.matcher ? { rules: [{}] } : null,
    ),
    loadOfficialPassiveMods: vi.fn(async () => ({
      defs: [[]],
      nodes: { 1: [] },
    })),
    fetchVersionedDataJson: vi.fn(async () => []),
  };
});
vi.mock("@webpob/i18n", async (original) => ({
  ...(await original<typeof import("@webpob/i18n")>()),
  loadOfficialItemTemplates: vi.fn(async () => 1),
}));
vi.mock("@webpob/calc", async (original) => {
  const { createEmptyCalcOutput } = await import("../utils/emptyCalcOutput");
  return {
    ...(await original<typeof import("@webpob/calc")>()),
    calculateBuild: vi.fn((build: Build) => createEmptyCalcOutput(build)),
  };
});

function fixture() {
  const build = structuredClone(getSampleBuild("poe1"));
  build.tree.treeVersion = "3_30";
  build.tree.socketedJewels = {};
  build.treeSpecs = [];
  const tree = { ...POE1_TREE, isOfficialFull: true, version: "3_30" };
  const files = {
    classes: "classes.json",
    gems: "gems.json",
    bases: "bases.json",
    uniques: "uniques.json",
    statMatcher: "matcher.json",
    passiveMods: "passives.json",
    clusters: "clusters.json",
  };
  const manifest: DataManifest = {
    schemaVersion: 1,
    generatedAt: "synthetic",
    source: "synthetic",
    games: {
      poe1: {
        ...files,
        latestTreeVersion: "3_30",
        trees: { "3_30": "tree.json" },
      },
      poe2: {
        ...files,
        latestTreeVersion: "0_5",
        trees: { "0_5": "tree2.json" },
      },
    },
    hashes: Object.fromEntries(
      [...Object.values(files), "tree.json", "i18n-item-templates.json"].map(
        (file) => [file, "synthetic-hash"],
      ),
    ),
  };
  const core: WorkerCoreEvidence = {
    manifest,
    classes: true,
    bases: true,
    matcher: true,
    passives: true,
    clusters: true,
    runes: false,
    templates: true,
  };
  return { build, tree, core, manifest };
}

describe("resolved worker data context", () => {
  it("records exact resolution with stable asset revisions and explicit optional/inapplicable data", () => {
    const { build, tree, core } = fixture();
    const context = resolveWorkerContext(build, { core, tree, gems: true });
    expect(context.status).toBe("ready");
    expect(context.reasons).toEqual([]);
    expect(
      context.assets.find((asset) => asset.file === "clusters.json"),
    ).toMatchObject({ required: false, status: "ready" });
    expect(
      context.assets.find((asset) => asset.file === "i18n-item-templates.json")
        ?.required,
    ).toBe(false);
    expect(context.dataRevision).toBe(
      resolveWorkerContext(structuredClone(build), { core, tree, gems: true })
        .dataRevision,
    );
  });
  it("rejects a historical fallback, unknown tree alias or missing revision", () => {
    const { build, tree, core } = fixture();
    expect(
      resolveWorkerContext(build, {
        core,
        tree: { ...tree, version: "3_29" },
        gems: true,
      }).reasons,
    ).toContain("TREE_UNRESOLVED");
    build.tree.treeVersion = "3_99";
    expect(
      resolveWorkerContext(build, {
        core,
        tree: { ...tree, version: "3_99" },
        gems: true,
      }).status,
    ).toBe("partial");
    build.tree.treeVersion = "3_30";
    delete core.manifest!.hashes!["gems.json"];
    expect(
      resolveWorkerContext(build, { core, tree, gems: true }),
    ).toMatchObject({ status: "partial", dataRevision: null });
  });
  it("marks missing required datasets and unversioned Timeless/R2 dependencies partial", () => {
    const { build, tree, core } = fixture();
    core.matcher = false;
    expect(
      resolveWorkerContext(build, { core, tree, gems: true }).reasons,
    ).toContain("REQUIRED_DATA_UNAVAILABLE");
    core.matcher = true;
    expect(
      resolveWorkerContext(build, { core, tree, gems: true }, [
        { file: "r2:gv/socket-1.bin", required: true, status: "ready" },
      ]),
    ).toMatchObject({ status: "partial", dataRevision: null });
  });
  it("fails closed for absent metadata or a mismatched requested/resolved tree", () => {
    const { build, tree, core } = fixture();
    const output = {
      context: resolveWorkerContext(build, { core, tree, gems: true }),
    } as CalcOutput;
    expect(verifiedOutputContext({} as CalcOutput, build)).toBe(false);
    expect(verifiedOutputContext(output, build)).toBe(true);
    output.context!.resolvedTreeVersion = "3_29";
    expect(verifiedOutputContext(output, build)).toBe(false);
  });
});

describe("actual calc worker message publication", () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.resetModules();
    Object.assign(state, {
      tree: null,
      manifest: null,
      matcher: true,
      gemsFallback: false,
      coreLoads: 0,
    });
  });
  async function worker() {
    const { build, tree, manifest } = fixture();
    state.tree = tree;
    state.manifest = manifest;
    const host = {
      postMessage: vi.fn(),
      onmessage: null as null | ((event: { data: unknown }) => Promise<void>),
    };
    vi.stubGlobal("self", host);
    await import("./calc.worker");
    return { build, host };
  }
  it("attaches real observed context to CALC_BUILD and both CALC_BATCH entries", async () => {
    const { host, build } = await worker();
    await host.onmessage!({
      data: { type: "CALC_BUILD", requestId: 1, build },
    });
    expect(host.postMessage.mock.calls[0]![0]).toMatchObject({
      type: "CALC_BUILD_RESULT",
      output: {
        context: {
          status: "ready",
          requestedTreeVersion: "3_30",
          resolvedTreeVersion: "3_30",
        },
      },
    });
    await host.onmessage!({
      data: {
        type: "CALC_BATCH",
        requestId: 2,
        builds: [
          { key: "a", build },
          { key: "b", build: structuredClone(build) },
        ],
      },
    });
    const result = host.postMessage.mock.calls[1]![0];
    expect(result.outputs.a.context.dataRevision).toBe(
      result.outputs.b.context.dataRevision,
    );
    expect(result.outputs.b.context.status).toBe("ready");
  });
  it("publishes null-success matcher as partial and retries its loader on the next request", async () => {
    const { host, build } = await worker();
    state.matcher = false;
    await host.onmessage!({
      data: { type: "CALC_BUILD", requestId: 1, build },
    });
    expect(host.postMessage.mock.calls[0]![0].output.context).toMatchObject({
      status: "partial",
      reasons: ["REQUIRED_DATA_UNAVAILABLE"],
    });
    state.matcher = true;
    await host.onmessage!({
      data: { type: "CALC_BUILD", requestId: 2, build },
    });
    expect(host.postMessage.mock.calls[1]![0].output.context.status).toBe(
      "ready",
    );
    expect(state.coreLoads).toBe(2);
  });
  it("detects an actual fallback gem array and historical tree fallback as partial", async () => {
    const { host, build } = await worker();
    state.gemsFallback = true;
    state.tree = { ...state.tree!, version: "3_29" };
    await host.onmessage!({
      data: { type: "CALC_BUILD", requestId: 1, build },
    });
    expect(host.postMessage.mock.calls[0]![0].output.context.reasons).toEqual(
      expect.arrayContaining(["TREE_UNRESOLVED", "REQUIRED_DATA_UNAVAILABLE"]),
    );
  });
});
