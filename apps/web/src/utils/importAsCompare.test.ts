import { readFileSync } from "node:fs";
import type { Build } from "@webpob/core";
import { CURATED_PRESETS } from "../data/curatedPresets";
import { buildSafeReferenceConfigPatch } from "./compareConfigDiff";
import { createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildToPobXml, encodeBuildToPobCode, parseWeGamePoe2BuildWithDiagnostics } from "@webpob/codec";
import { getSampleBuild } from "@webpob/data";
import { ImportExportTab } from "../components/ImportExportTab";
import { useWebPobStore as store } from "../store/useWebPobStore";
import {
  consumePendingCompareHandoff, handoffBuildToCompare,
  resetCompareHandoffForTests, subscribeCompareHandoff,
} from "./compareHandoff";

// Exercise the real event handlers with retained form state between server renders.
const hooks = vi.hoisted(() => ({ index: 0, values: [] as unknown[] }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useRef(initial: unknown) {
    const index = hooks.index++;
    return hooks.values[index] ??= { current: initial };
  },
  useState(initial: unknown) {
    const index = hooks.index++;
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === "function" ? initial() : initial;
    return [hooks.values[index], (value: unknown) => {
      hooks.values[index] = typeof value === "function" ? value(hooks.values[index]) : value;
    }];
  },
}));
vi.mock("../store/useWebPobStore", async original => {
  const actual = await original<typeof import("../store/useWebPobStore")>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});
type Control = ReactElement<{
  "data-testid": string;
  value?: string;
  children?: unknown;
  disabled?: boolean;
  onChange: (e: { target: { value: string } }) => void;
  onClick: () => void;
}>;
function form() {
  const controls = new Map<string, Control["props"]>();
  function collect(node: unknown) {
    if (Array.isArray(node)) node.forEach(collect);
    if (isValidElement<Control["props"]>(node)) {
      controls.set(node.props["data-testid"], node.props);
      collect(node.props.children);
    }
  }
  renderToStaticMarkup(createElement(() => {
    hooks.index = 0;
    collect(ImportExportTab());
    return null;
  }));
  return { preset: controls.get(`import-preset-${CURATED_PRESETS[0]!.id}`)!, input: controls.get("main-build-import-input")!, compare: controls.get("import-as-compare-btn")! };
}
afterEach(() => {
  vi.unstubAllGlobals();
  resetCompareHandoffForTests();
  hooks.values = [];
  store.setState(store.getInitialState(), true);
});

describe("import as comparison", () => {
  it("notifies subscribers, unsubscribes and consumes only the latest frozen payload once", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeCompareHandoff(listener);
    const build = getSampleBuild("poe1");
    const first = handoffBuildToCompare(build, "First");
    expect(listener).toHaveBeenCalledWith(first);
    expect(first.build).not.toBe(build);
    expect(Object.isFrozen(first.build.tree)).toBe(true);
    unsubscribe();
    const second = handoffBuildToCompare(build, "Second");
    expect(second.nonce).toBeGreaterThan(first.nonce);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(consumePendingCompareHandoff()).toBe(second);
    expect(consumePendingCompareHandoff()).toBeNull();
  });

  it.each([
    ["zh-CN", "作为对比导入", "poe2"],
    ["zh-TW", "作為對比匯入", "poe1"],
    ["en", "Import as Comparison", "poe2"],
  ] as const)("hands off a decoded build without editing history in %s", async (locale, label, game) => {
    const build = getSampleBuild(game === "poe2" ? "poe1" : "poe2");
    const reference = getSampleBuild(game);
    const past = [structuredClone(build)], future = [structuredClone(build)];
    const replaceBuild = vi.fn();
    store.setState({ build, past, future, replaceBuild, activeTab: "import", locale });
    const initial = store.getState();
    const { input, compare } = form();
    expect(compare.children).toBe(label);
    expect(compare.disabled).toBe(true);
    input.onChange({ target: { value: locale === "en" ? buildToPobXml(reference) : encodeBuildToPobCode(reference) } });
    const submit = form().compare;
    expect(submit.disabled).toBe(false);
    submit.onClick();
    await vi.waitFor(() => expect(store.getState().activeTab).toBe("compare"));
    const payload = consumePendingCompareHandoff();
    expect(payload?.build.game).toBe(game);
    expect(payload?.label).toBe(payload?.build.name);
    expect(form().input.value).toBe("");
    expect(replaceBuild).not.toHaveBeenCalled();
    for (const key of ["build", "past", "future", "buildSessionEpoch", "treeRevision"] as const)
      expect(store.getState()[key]).toBe(initial[key]);
  });
});

function pendingComparison(url = "https://maxroll.gg/poe2/planner/abcd") {
  let finish!: (build: Build) => void;
  vi.stubGlobal("Worker", class {
    onmessage!: (event: unknown) => void;
    postMessage({ id }: { id: number }) {
      finish = build => this.onmessage({ data: { id, ok: true, build, game: build.game } });
    }
    terminate() {}
  });
  form().input.onChange({ target: { value: url } });
  const { compare, preset } = form();
  compare.onClick();
  return { preset, finish: async (build = getSampleBuild("poe2")) => {
    finish(build);
    await new Promise(resolve => setTimeout(resolve, 0));
  } };
}

it.each(["comparison", "preset"])("suppresses a superseded comparison when %s finishes first", async first => {
  let resolve!: () => void;
  const loading = new Promise<void>(done => { resolve = done; });
  const ready = vi.fn().mockResolvedValue(undefined);
  const replaceBuild = vi.fn(async (build: Build) => {
    store.setState({ build, buildSessionEpoch: store.getState().buildSessionEpoch + 1 });
    return true;
  });
  store.setState({ activeTab: "import", replaceBuild, ensureOfficialDataLoaded: vi.fn().mockReturnValue(loading),
    ensureBuildCodecDataLoaded: ready, ensureSecondaryDataLoaded: ready });
  const { preset, finish } = pendingComparison();
  expect(form().preset.disabled).toBe(true);
  // Simulate a click already queued before React flushes the disabled state.
  preset.onClick();
  expect(form().compare.disabled).toBe(true);
  if (first === "comparison") await finish();
  resolve();
  await vi.waitFor(() => expect(replaceBuild).toHaveBeenCalledTimes(1));
  if (first === "preset") await finish();
  expect(consumePendingCompareHandoff()).toBeNull();
  expect(store.getState().activeTab).toBe("import");
});

it.each(["session", "mutation"])("rejects comparison publication after an external %s change", async change => {
  store.setState({ activeTab: "import" });
  const { finish } = pendingComparison();
  const { buildSessionEpoch, getBuildMutationSeq } = store.getState();
  if (change === "session") store.setState({ buildSessionEpoch: buildSessionEpoch + 1 });
  else store.setState({ getBuildMutationSeq: () => getBuildMutationSeq() + 1 });
  await finish();
  expect(store.getState().activeTab).toBe("import");
  expect(consumePendingCompareHandoff()).toBeNull();
});

it("keeps the isolated WeGame decoder's skipped gem count", async () => {
  store.setState({ activeTab: "import" });
  const { finish } = pendingComparison("https://www.wegame.com.cn/helper/poe2/#/share/Example123");
  const { build, skippedGems } = parseWeGamePoe2BuildWithDiagnostics({ skills: { skills: [
    { baseType: "Unknown Skill" }, { baseType: "Spark", socketedItems: [{ baseType: "Unknown Support", support: true }] },
  ] } });
  expect(skippedGems).toHaveLength(2);
  await finish(build);
  expect(consumePendingCompareHandoff()?.importDiagnostics).toEqual({
    skippedPassivesCount: 0, skippedGemsCount: skippedGems.length,
  });
});

it("retains skipped passives and gems from the final planner decode", async () => {
  const build = getSampleBuild("poe1");
  store.setState({ activeTab: "import", build });
  vi.stubGlobal("fetch", async (url: string) =>
    new Response(readFileSync("apps/web/public" + new URL(url, "https://example.test").pathname)));
  const value = JSON.stringify({ name: "Test", ascendancy: "Titan", passives: ["melee17", "nonexistent_node_xyz"],
    skills: [{ id: "Metadata/Items/Gems/SkillGemEarthquake", support_skills: ["Metadata/Items/Gems/SupportGemDoesNotExist"] }] });
  form().input.onChange({ target: { value } });
  form().compare.onClick();
  await vi.waitFor(() => expect(store.getState().activeTab).toBe("compare"), { timeout: 8000 });
  const payload = consumePendingCompareHandoff();
  expect(payload?.importDiagnostics).toEqual({ skippedPassivesCount: 1, skippedGemsCount: 1 });
  expect(store.getState().build).toBe(build);
}, 10000);

it("applies a valid config patch as one undoable edit and preserves history on rejection", () => {
  const build = getSampleBuild("poe1");
  const future = [structuredClone(build)];
  store.setState({ build, past: [], future });
  const copy = (config: unknown) => {
    const result = buildSafeReferenceConfigPatch(build.config, config, build.game);
    if (result.ok) store.getState().updateConfig(result.patch);
  };
  copy({});
  expect(store.getState().build).toBe(build);
  expect(store.getState().past).toHaveLength(0);
  expect(store.getState().future).toBe(future);
  copy({ ...build.config, enemyLevel: 42 });
  expect(store.getState().build.config.enemyLevel).toBe(42);
  expect(store.getState().past).toHaveLength(1);
  expect(store.getState().future).toHaveLength(0);
  store.getState().undo();
  expect(store.getState().build.config).toEqual(build.config);
});
