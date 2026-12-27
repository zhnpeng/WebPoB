import { createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildToPobXml, encodeBuildToPobCode } from "@webpob/codec";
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
  return { input: controls.get("main-build-import-input")!, compare: controls.get("import-as-compare-btn")! };
}
afterEach(() => {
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
