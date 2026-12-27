import { describe, expect, it } from "vitest";
import { createDefaultConfig } from "@webpob/data";
import { diffBuildConfigs } from "./compareConfigDiff";

describe("reference combat configuration audit", () => {
  it("orders warnings above ordinary differences and compares in the reference direction", () => {
    const current = { ...createDefaultConfig(), enemyShocked: false, witheredStacks: 1 };
    const reference = {
      ...current, enemyIsBoss: "None" as const, enemyShocked: true,
      witheredStacks: 12, onslaught: true, conditionLowLife: true, buffTailwind: true,
      useFrenzyCharges: true, customMods: "+50 to maximum Life", enemyLevel: 90,
    };
    const rows = diffBuildConfigs(current, reference, "poe1", "en");
    expect(rows.slice(0, 8).every(row => row.inflationWarning)).toBe(true);
    expect(rows[8]).toMatchObject({ id: "enemyLevel", changed: true, inflationWarning: false });
    expect(rows.slice(9).every(row => !row.changed)).toBe(true);
    expect(rows.find(row => row.id === "enemyShocked")).toMatchObject({ currentText: "Off", referenceText: "On" });
    const reversed = diffBuildConfigs(reference, current, "poe1", "en");
    expect(reversed.find(row => row.id === "witheredStacks")?.inflationWarning).toBe(false);
    expect(reversed.find(row => row.id === "enemyIsBoss")?.inflationWarning).toBe(false);
  });

  it.each(["en", "zh-CN", "zh-TW"] as const)("filters by game and formats raw settings in %s", locale => {
    const current = { ...createDefaultConfig(), rawInputs: { unchanged: 1, onlyCurrent: 5 } };
    const reference = {
      ...current, pantheonMajor: "BrineKing" as const, stance: "Blood" as const, glory: 5,
      rawInputs: { unchanged: 1, conditionCritRecently: true, unrecognizedKey: "[Key|效果]" },
    };
    for (const game of ["poe1", "poe2"] as const) {
      const rows = diffBuildConfigs(current, reference, game, locale);
      const ids = rows.map(row => row.id);
      expect(ids.includes("pantheonMajor")).toBe(game === "poe1");
      expect(ids.includes("fortified")).toBe(game === "poe1");
      expect(ids.includes("glory")).toBe(game === "poe2");
      expect(ids.includes("conditionUsedGlorySkillInPast20Sec")).toBe(game === "poe2");
      expect(ids.filter(id => id.startsWith("rawInputs."))).toHaveLength(3);
      expect(ids).not.toContain("rawInputs.unchanged");
      for (const { label, currentText, referenceText } of rows) {
        const displayed = [label, currentText, referenceText].join(" ");
        expect(displayed).not.toContain("[Key|");
        if (locale !== "en") expect(displayed).not.toMatch(/conditionCritRecently|unrecognizedKey|onlyCurrent|BrineKing|Blood/);
      }
      expect(rows.find(row => row.id === "stance")?.referenceText)
        .toBe(locale === "en" ? "Blood" : locale === "zh-CN" ? "鲜血" : "鮮血");
    }
  });
});
