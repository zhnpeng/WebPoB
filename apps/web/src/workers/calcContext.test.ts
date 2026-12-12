import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Build, CalcOutput, PassiveTreeData } from "@webpob/core";
import {
  getSampleBuild,
  POE1_TREE,
  POE2_TREE,
  type DataManifest,
} from "@webpob/data";
import {
  resolveWorkerContext,
  verifiedOutputContext,
  type WorkerCoreEvidence,
} from "./calcContext";
import { candidateComparisonError } from '../utils/tradeCandidate';

const state = vi.hoisted(() => ({
  tree: null as PassiveTreeData | null,
  manifest: null as DataManifest | null,
  matcher: true,
  gemsFallback: false,
  coreLoads: 0,
  runes: true,
  clusters: true,
  templates: true,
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
    loadOfficialClusterNotables: vi.fn(async () => state.clusters ? 1 : 0),
    loadOfficialPoe2Runes: vi.fn(async () =>
      state.runes ? JSON.parse(fs.readFileSync('apps/web/public/data/poe2-runes.json', 'utf8')) : null,
    ),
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
  loadOfficialItemTemplates: vi.fn(async () => state.templates ? 1 : 0),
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
  it('detects in-place manifest changes and rejects legacy, malformed, duplicate or conflicting evidence', () => {
    const { build, tree, core } = fixture();
    const initial = resolveWorkerContext(build, { core, tree, gems: true });
    const output = { context: initial } as CalcOutput;
    expect(verifiedOutputContext(output, build)).toBe(true);
    core.manifest!.hashes!['gems.json'] = 'genuinely-changed-hash';
    const changed = resolveWorkerContext(build, { core, tree, gems: true });
    expect(changed.dataRevision).not.toBe(initial.dataRevision);
    core.manifest = structuredClone(core.manifest!);
    expect(resolveWorkerContext(build, { core, tree, gems: true }).dataRevision).toBe(changed.dataRevision);
    core.manifest.hashes!['new-asset.json'] = 'new-hash';
    const added = resolveWorkerContext(build, { core, tree, gems: true });
    expect(added.dataRevision).not.toBe(changed.dataRevision);
    delete core.manifest.hashes!['new-asset.json'];
    expect(resolveWorkerContext(build, { core, tree, gems: true }).dataRevision).toBe(changed.dataRevision);
    core.manifest.schemaVersion++;
    expect(resolveWorkerContext(build, { core, tree, gems: true }).dataRevision).not.toBe(changed.dataRevision);
    for (const revision of ['legacy-subset', '{}', 'null', JSON.stringify(['manifest-v1', 1, [['x', 'a'], ['x', 'b']]])]) {
      expect(verifiedOutputContext({ context: { ...initial, dataRevision: revision } } as CalcOutput, build)).toBe(false);
    }
    const conflict = structuredClone(changed); conflict.assets[0]!.hash = 'wrong-observed-hash';
    expect(verifiedOutputContext({ context: conflict } as CalcOutput, build)).toBe(false);
    const missing = structuredClone(changed); delete missing.assets[0]!.hash;
    expect(verifiedOutputContext({ context: missing } as CalcOutput, build)).toBe(false);
  });
  it.each(['poe1', 'poe2'] as const)('%s shares a manifest revision across independently verified static dependency subsets', game => {
    const { core } = fixture();
    core.runes = true;
    core.manifest = JSON.parse(fs.readFileSync('apps/web/public/data/manifest.json', 'utf8'));
    const build = structuredClone(getSampleBuild(game));
    build.tree.treeVersion = game === 'poe1' ? '3_30' : '0_5';
    build.tree.socketedJewels = {};
    const tree = { ...(game === 'poe1' ? POE1_TREE : POE2_TREE), game, version: build.tree.treeVersion, isOfficialFull: true };
    const loaded = { core, gems: true, tree };
    const file = core.manifest!.games[game].uniques!;
    const ordinary = resolveWorkerContext(build, loaded);
    const withExtra = resolveWorkerContext(build, loaded, [{ file, required: true, status: 'ready' }]);
    expect(ordinary.status, JSON.stringify(ordinary.reasons)).toBe('ready'); expect(withExtra.status, JSON.stringify(withExtra.reasons)).toBe('ready');
    expect(ordinary.dataRevision).toBe(withExtra.dataRevision);
    const output = { game, context: withExtra } as CalcOutput;
    expect(verifiedOutputContext(output, build)).toBe(true);
    withExtra.assets.find(asset => asset.file === file)!.hash = 'conflicting-observation';
    expect(verifiedOutputContext(output, build)).toBe(false);
  });
  it.each(['大型星团珠宝', '大型星團珠寶', 'Voices', 'Megalomaniac'])('requires missing cluster metadata for %s', name => {
    const { build, tree, core } = fixture(); core.clusters = false;
    build.items.cluster = { id: 'cluster', name, baseName: name, rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits: [] };
    build.tree.socketedJewels = { 2: 'cluster' };
    expect(resolveWorkerContext(build, { core, gems: true, tree }).reasons).toContain('REQUIRED_DATA_UNAVAILABLE');
  });
  it.each(['rawText', 'mastery'] as const)('requires templates for Chinese %s input', field => {
    const { build, tree, core } = fixture(); core.templates = false;
    build.items = {}; build.config.customMods = ''; build.tree.nodeOverrides = {};
    if (field === 'rawText') build.items.raw = { id: 'raw', name: 'Example', baseName: 'Unknown', rarity: 'RARE', slotType: 'Any', quality: 0, implicits: [], explicits: [], rawText: '+20 最大生命' };
    else build.tree.masteryEffects = { 1: '+20 最大生命' };
    expect(resolveWorkerContext(build, { core, gems: true, tree }).reasons).toContain('REQUIRED_DATA_UNAVAILABLE');
  });
  it.each([
    { rawText: "Rune: Greater Vision Rune" },
    { rawText: 'Rune: Fox Idol' },
    { rawText: 'Rune: Soul Core of Azcapa' },
    { rawText: 'Rune: X' },
    { rawText: " Rune ： Soul Core of Azcapa\r\nRune: Fox Idol" },
    { rawText: "Rune: Synthetic Unknown Augment" },
    { runes: ["Soul Core of Azcapa"] },
    { filledSocketCount: 1 },
    { rawText: "{enchant}{rune}+20 to maximum Life" },
    { implicits: ["+20 to maximum Life (rune)"] },
    { explicits: ["Bonded: +20 to maximum Life"] },
    { implicits: ["（符文）+20 最大生命"] },
    { explicits: ["羁绊：+20 最大生命"] },
    { explicits: ["20% increased effect of Socketed Augment Items"] },
    { explicits: ["Idols socketed in this item gain the benefits of their Bonded modifiers"] },
    { explicits: ["+3 to Spirit per Idol socketed in your Equipment"] },
  ])("requires unavailable rune data for runtime augment form %j", (input) => {
    const { build, tree, core } = fixture();
    build.game = "poe2";
    build.tree.treeVersion = "0_5";
    core.manifest!.games.poe2.runes = "runes.json";
    core.manifest!.hashes!["runes.json"] = "synthetic";
    core.manifest!.hashes!["tree2.json"] = "synthetic";
    core.runes = false;
    build.equipped = { Helmet: "test" };
    build.items = {
      test: {
        id: "test",
        name: "Test",
        baseName: "Helmet",
        slotType: "Helmet",
        rarity: "RARE",
        quality: 0,
        implicits: [],
        explicits: [],
        ...input,
      },
    };
    const context = resolveWorkerContext(build, {
      core,
      gems: true,
      tree: { ...tree, game: "poe2", version: "0_5" },
    });
    expect(context.assets.find((a) => a.file === "runes.json")).toMatchObject({
      required: true,
      status: "unavailable",
    });
    expect(context.reasons).toContain("REQUIRED_DATA_UNAVAILABLE");
    expect(verifiedOutputContext({ context } as CalcOutput, build)).toBe(false);
  });
  it.each([
    { rawText: "Rune: None" },
    { runes: ["None"], filledSocketCount: 0 },
  ])("does not require rune data for empty control %j", (input) => {
    const { build, tree, core } = fixture();
    build.game = "poe2";
    build.tree.treeVersion = "0_5";
    core.runes = false;
    core.manifest!.games.poe2.runes = "runes.json";
    core.manifest!.hashes!["tree2.json"] = "synthetic";
    build.equipped = { Helmet: "test" };
    build.items = {
      test: {
        id: "test",
        name: "Test",
        baseName: "Helmet",
        slotType: "Helmet",
        rarity: "RARE",
        quality: 0,
        implicits: [],
        explicits: [],
        ...input,
      },
    };
    const context = resolveWorkerContext(build, {
      core,
      gems: true,
      tree: { ...tree, game: "poe2", version: "0_5" },
    });
    expect(context.status).toBe("ready");
  });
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
  it("marks missing required datasets and unversioned extra dependencies partial", () => {
    const { build, tree, core } = fixture();
    core.matcher = false;
    expect(
      resolveWorkerContext(build, { core, tree, gems: true }).reasons,
    ).toContain("REQUIRED_DATA_UNAVAILABLE");
    core.matcher = true;
    expect(
      resolveWorkerContext(build, { core, tree, gems: true }, [
        { file: "unversioned:synthetic/asset.bin", required: true, status: "ready" },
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
      clusters: true,
      templates: true,
      runes: true,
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
  it.each(['大型星团珠宝', '大型星團珠寶', 'Voices', 'Megalomaniac', 'rawText', 'mastery'])('observes a failed conditional loader for %s and recovers on retry', async form => {
    const { host, build } = await worker();
    build.items = {}; build.tree.socketedJewels = {}; build.config.customMods = ''; build.tree.nodeOverrides = {}; build.tree.masteryEffects = {};
    const templates = form === 'rawText' || form === 'mastery';
    state.templates = !templates; state.clusters = templates;
    if (form === 'rawText') build.items.raw = { id: 'raw', name: 'Example', baseName: 'Unknown', slotType: 'Any', rarity: 'RARE', quality: 0, implicits: [], explicits: [], rawText: '+20 最大生命' };
    else if (form === 'mastery') build.tree.masteryEffects = { 1: '+20 最大生命' };
    else {
      build.items.cluster = { id: 'cluster', name: form, baseName: form, slotType: 'Any', rarity: 'UNIQUE', quality: 0, implicits: [], explicits: [] };
      build.tree.socketedJewels = { 2: 'cluster' };
    }
    await host.onmessage!({ data: { type: 'CALC_BUILD', requestId: 1, build } });
    expect(host.postMessage.mock.calls.at(-1)![0].output.context.reasons).toContain('REQUIRED_DATA_UNAVAILABLE');
    state.templates = true; state.clusters = true;
    await host.onmessage!({ data: { type: 'CALC_BUILD', requestId: 2, build } });
    expect(host.postMessage.mock.calls.at(-1)![0].output.context.status).toBe('ready');
  });
  it("retries null rune metadata for a raw-only PoE 2 item and publishes partial then ready", async () => {
    const { host, build } = await worker();
    build.game = "poe2";
    build.tree.treeVersion = "0_5";
    state.tree = {
      ...POE2_TREE,
      game: "poe2",
      version: "0_5",
      isOfficialFull: true,
    };
    state.manifest!.games.poe2.runes = "runes.json";
    Object.assign(state.manifest!.hashes!, {
      "tree2.json": "synthetic",
      "runes.json": "synthetic",
    });
    build.equipped = { Helmet: "raw-rune" };
    build.items = {
      "raw-rune": {
        id: "raw-rune",
        name: "Test",
        baseName: "Helmet",
        slotType: "Helmet",
        rarity: "RARE",
        quality: 0,
        implicits: [],
        explicits: [],
        rawText: "Rune: Greater Vision Rune",
      },
    };
    state.runes = false;
    await host.onmessage!({
      data: { type: "CALC_BUILD", requestId: 1, build },
    });
    expect(host.postMessage.mock.calls[0]![0].output.context.status).toBe(
      "partial",
    );
    state.runes = true;
    await host.onmessage!({
      data: { type: "CALC_BUILD", requestId: 2, build },
    });
    expect(host.postMessage.mock.calls[1]![0].output.context.status).toBe(
      "ready",
    );
  });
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
  it('runs the shared candidate default against actual worker-handler batch contexts and rejects a failed loader', async () => {
    const { host, build } = await worker();
    state.manifest = JSON.parse(fs.readFileSync('apps/web/public/data/manifest.json', 'utf8'));
    const candidate = structuredClone(build);
    await host.onmessage!({ data: { type: 'CALC_BATCH', requestId: 7, builds: [{ key: 'baseline', build }, { key: 'candidate', build: candidate }] } });
    const valid = host.postMessage.mock.calls.at(-1)![0].outputs;
    expect(candidateComparisonError(valid.baseline, build, valid.candidate, candidate, 'en')).toBeNull();
    // Force a new context hydration through the handler, without inventing ready metadata.
    state.matcher = false;
    build.game = 'poe2'; candidate.game = 'poe2';
    build.tree.treeVersion = '0_5'; candidate.tree.treeVersion = '0_5';
    state.tree = { ...POE2_TREE, game: 'poe2', version: '0_5', isOfficialFull: true };
    await host.onmessage!({ data: { type: 'CALC_BATCH', requestId: 8, builds: [{ key: 'baseline', build }, { key: 'candidate', build: candidate }] } });
    const partial = host.postMessage.mock.calls.at(-1)![0].outputs;
    expect(candidateComparisonError(partial.baseline, build, partial.candidate, candidate, 'en')).toMatch(/unverified|incomplete/);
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
