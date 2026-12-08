import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Build, CalcOutput, Locale } from "@webpob/core";
import { getSampleBuild } from "@webpob/data";
import { createEmptyCalcOutput } from "./emptyCalcOutput";
import { BuildOverview } from "../components/BuildOverview";

const state = vi.hoisted(() => ({
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  locale: "en" as Locale,
  calcReady: false,
  dataLoading: false,
  treeRevision: 1,
  setActiveTab: vi.fn(),
}));
vi.mock("../store/useWebPobStore", () => ({ useWebPobStore: () => state }));
vi.mock("@webpob/calc/diagnostics", () => ({
  analyzeBuildDiagnostics: () => [],
}));

describe("rendered overview publication and gem fallback", () => {
  afterEach(() => vi.unstubAllGlobals());
  for (const game of ["poe1", "poe2"] as const) it.each(["en", "zh-CN", "zh-TW"] as const)(
    "withholds pending metrics and strips unknown gem markup in %s",
    (locale) => {
      vi.stubGlobal("__APP_VERSION__", "test");
      state.locale = locale;
      state.build = structuredClone(getSampleBuild(game));
      state.build.skills = [
        {
          id: "unknown",
          label: "Synthetic group",
          enabled: true,
          gems: [
            {
              instanceId: "unknown",
              gemId: "synthetic-unknown-gem",
              nameSpec: "[FutureSkill|Synthetic skill]",
              enabled: true,
              level: 1,
              quality: 0,
            },
          ],
        },
      ];
      state.build.mainSkillGroupId = "unknown";
      state.calc = createEmptyCalcOutput(state.build);
      state.calc.defence.life = 987654321;
      state.calcReady = false;
      state.dataLoading = false;
      const pending = renderToStaticMarkup(createElement(BuildOverview));
      expect(pending).not.toContain("987,654,321");
      expect(pending).toContain("Synthetic skill");
      expect(pending).not.toContain("[FutureSkill|");
      expect(pending).toContain('data-gem-slot="synthetic-unknown-gem"');
      expect(pending).toContain(`data-gem-game="${game}"`);
      expect(pending).toContain('data-icon-state="fallback"');
      expect(pending).toContain('aria-hidden="true"');
      expect(pending).toContain('width:32px;height:32px');
      state.calcReady = true;
      state.dataLoading = true;
      expect(renderToStaticMarkup(createElement(BuildOverview))).not.toContain(
        "987,654,321",
      );
      state.dataLoading = false;
      expect(renderToStaticMarkup(createElement(BuildOverview))).toContain(
        "987,654,321",
      );
    },
  );
});
