import { describe, expect, it } from "vitest";
import { createDefaultConfig } from "@webpob/data";
import { buildSafeReferenceConfigPatch, diffBuildConfigs, isValidConfigForCopy } from "./compareConfigDiff";

describe("reference combat configuration audit", () => {
  it.each([
    ["zh-CN", "导入参数", 0],
    ["en", "Imported input", 1],
    ["zh-TW", "匯入參數", 2],
  ] as const)("localizes PoE 2 raw combat inputs in %s", (locale, prefix, labelIndex) => {
    const controls = [
      ["multiplierLifeSpentRecently", 200, ["近期消耗的生命", "Life spent recently", "近期消耗的生命"]],
      ["skillPierceCount", 4, ["已穿透敌人数", "Pierced enemies", "已穿透敵人數"]],
      ["multiplierPiercedCount", 5, ["已穿透敌人数", "Pierced enemies", "已穿透敵人數"]],
      ["conditionEnemyPinned", true, ["敌人被定身", "Enemy pinned", "敵人被定身"]],
      ["conditionEnemyDazed", true, ["敌人处于恍惚", "Enemy dazed", "敵人處於恍惚"]],
      ["conditionEnemyElectrocuted", true, ["敌人触电麻痹", "Enemy electrocuted", "敵人觸電麻痺"]],
      ["conditionEnemyHeavyStunned", true, ["敌人重度晕眩", "Enemy heavy stunned", "敵人重度暈眩"]],
      ["multiplierCombo", 3, ["连击数", "Combo count", "連擊數"]],
      ["conditionLeechedRecently", true, ["近期进行过偷取", "Leeched recently", "近期曾進行偷取"]],
      ["conditionUsedLifeFlaskInPast8Sec", true, ["过去 8 秒使用过生命药剂", "Used Life Flask in past 8s", "過去 8 秒使用過生命藥劑"]],
      ["conditionUsedManaFlaskInPast8Sec", true, ["过去 8 秒使用过魔力药剂", "Used Mana Flask in past 8s", "過去 8 秒使用過魔力藥劑"]],
    ] as const;
    const current = createDefaultConfig();
    const reference = { ...current, rawInputs: Object.fromEntries(controls.map(([key, value]) => [key, value])) };
    const rows = diffBuildConfigs(current, reference, "poe2", locale);
    for (const [key, , labels] of controls) {
      if (key === "multiplierPiercedCount") {
        expect(rows.some(row => row.id === "rawInputs.multiplierPiercedCount")).toBe(false);
        expect(rows.find(row => row.id === "rawInputs.skillPierceCount")?.referenceText).toBe("4");
        continue;
      }
      const id = "rawInputs." + key;
      expect(rows.find(row => row.id === id), id).toMatchObject({
        label: prefix + " · " + labels[labelIndex],
        changed: true,
      });
    }
  });

  it.each([
    ["en", "Sand", "Blood", "Ready", "Soul of the Brine King", "Kill All", "Alira", "Kraityn", "Oak"],
    ["zh-CN", "沙砾", "鲜血", "备战", "惊海之王", "全杀", "阿莉亚", "克雷顿", "欧克"],
    ["zh-TW", "沙礫", "鮮血", "備戰", "驚海之王", "全殺", "阿莉亞", "克雷頓", "歐克"],
  ] as const)("localizes imported stance, Pantheon and bandit IDs in %s", (locale, sand, blood, ready, king, ...bandits) => {
    const base = createDefaultConfig();
    for (const [key, value, expected] of [
      ["stance", " SAND ", sand], ["bloodSandStance", "BLOOD", blood], ["stance", "READY", ready],
      ["pantheonMajorGod", "TheBrineKing", king], ["pantheonMajor", " SoulOfTheBrineKing ", king],
      ...["None", "Alira", "Kraityn", "Oak"].map((id, i) => ["bandit", id.toUpperCase(), bandits[i]!] as const),
    ] as const) {
      const rows = diffBuildConfigs(base, { ...base, rawInputs: { [key]: value } }, "poe1", locale);
      const text = rows.find(row => row.id === "rawInputs." + key)?.referenceText;
      expect(text).toContain(expected);
      expect(text).not.toMatch(/Raw value|原始值/);
    }
  });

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

  it.each([
    ["en", "Enemy Festering Wounds stacks"],
    ["zh-CN", "敌人溃烂伤口层数"],
    ["zh-TW", "敵人潰爛傷口層數"],
  ] as const)("compares and localizes Festering Wounds stacks in %s", (locale, label) => {
    const current = { ...createDefaultConfig(), festeringWoundsStacks: 0 };
    const reference = { ...current, festeringWoundsStacks: 12 };
    const id = "festeringWoundsStacks";
    const row = diffBuildConfigs(current, reference, "poe2", locale).find(row => row.id === id);
    expect(row).toMatchObject({ label, category: "debuffs", changed: true, inflationWarning: true, currentText: "0", referenceText: "12" });
    const reversed = diffBuildConfigs(reference, current, "poe2", locale).find(row => row.id === id);
    expect(reversed).toMatchObject({ changed: true, inflationWarning: false, currentText: "12", referenceText: "0" });
    expect(buildSafeReferenceConfigPatch(current, reference, "poe2")).toMatchObject({ ok: true, patch: { festeringWoundsStacks: 12 } });
    expect(diffBuildConfigs(current, reference, "poe1", locale).map(row => row.id)).not.toContain(id);
  });

  it("treats unset, zero and fractions that truncate to zero as equivalent", () => {
    const base = createDefaultConfig();
    for (const stacks of [0, 0.9]) {
      const rows = diffBuildConfigs({ ...base, festeringWoundsStacks: stacks }, base, "poe2", "en");
      expect(rows.filter(row => row.changed)).toEqual([]);
    }
  });

  it.each([
    "multiplierFesteringWounds", "multiplierFesteringWoundStackCount", "multiplierFesteringWoundStack",
  ])("compares raw %s through the canonical field", key => {
    const base = createDefaultConfig();
    const imported = { ...base, rawInputs: { [key]: "15" } };
    const matching = { ...base, festeringWoundsStacks: 15 };
    const different = { ...base, festeringWoundsStacks: 10 };
    const context = { currentTreeVersion: "1_0", referenceTreeVersion: "1_0" };
    expect(diffBuildConfigs(matching, imported, "poe2", "en", context).filter(row => row.changed)).toEqual([]);
    expect(diffBuildConfigs(different, imported, "poe2", "en", context).filter(row => row.changed)).toEqual([
      expect.objectContaining({ id: "festeringWoundsStacks", currentText: "10", referenceText: "15" }),
    ]);
    expect(diffBuildConfigs(different, imported, "poe1", "en").filter(row => row.changed)).toEqual([]);
  });

  it.each(["0_5", "0-5", "v0_5"])("uses the game and tree version of each side with legacy version %s", treeVersion => {
    const base = createDefaultConfig();
    const configured = { ...base, festeringWoundsStacks: 15 };
    expect(diffBuildConfigs(configured, base, "poe2", "en", {
      currentTreeVersion: treeVersion, referenceTreeVersion: "1_0",
    }).filter(row => row.changed)).toEqual([]);
    expect(diffBuildConfigs(base, configured, "poe2", "en", {
      currentTreeVersion: "1_0", referenceTreeVersion: treeVersion,
    }).filter(row => row.changed)).toEqual([]);
    expect(diffBuildConfigs(base, configured, "poe2", "en", {
      currentTreeVersion: "1_0", referenceGame: "poe1",
    }).filter(row => row.changed)).toEqual([]);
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

describe("numeric configuration comparison", () => {
  const base = createDefaultConfig();
  it.each([["en", "Auto (max)"], ["zh-CN", "自动（随上限）"], ["zh-TW", "自動（隨上限）"]] as const)(
    "distinguishes automatic caps from numeric overrides in %s", (locale, auto) => {
      for (const game of ["poe1", "poe2"] as const) {
        const rawInputs = { multiplierBloodCharges: 5, useBloodCharges: false };
        const rows = diffBuildConfigs(base, { ...base, rawInputs }, game, locale);
        expect(rows.find(row => row.id === "rawInputs.overrideBloodCharges")).toMatchObject({
          currentText: auto, referenceText: "5", changed: true,
        });
      }
    });

  it.each(["poe1", "poe2"] as const)("copies shared overrides to %s without using the target cap", game => {
    const rawInputs = { multiplierBloodCharges: 9, useBloodCharges: false, multiplierRage: 8, unrelated: true };
    const copy = buildSafeReferenceConfigPatch(base, { ...base, rawInputs, rage: 0 }, game,
      { referenceGame: game === "poe1" ? "poe2" : "poe1" });
    if (!copy.ok) throw new Error("Expected a valid patch");
    expect(copy.patch.rawInputs).toEqual({ overrideBloodCharges: 9, useBloodCharges: false, unrelated: true });
    expect(copy.patch.rage).toBe(0);
    expect(diffBuildConfigs(base, copy.patch, game, "en").find(row => row.id === "rage")).toMatchObject({
      currentText: "Auto (max)", referenceText: "0", changed: true,
    });
  });

  it("distinguishes inherited Withered stacks from explicit zero", () => {
    const rows = diffBuildConfigs(base, { ...base, witheredStacksFromYou: 0 }, "poe2", "en");
    expect(rows.find(row => row.id === "witheredStacksFromYou")).toMatchObject({
      currentText: "Auto", referenceText: "0", changed: true,
    });
  });
});

describe("safe reference configuration", () => {
  const base = createDefaultConfig();
  const party = { name: "Life", type: "BASE" as const, value: 40, flags: 0, keywordFlags: 0,
    source: "Party (Aura): Test", target: "player" as const };
  it("rejects missing core fields, non-finite numbers and invalid scalar types", () => {
    const malformed = [undefined, null, 3, [], {}, ...Object.keys(base).map(key => ({ ...base, [key]: undefined })),
      ...[{ enemyLevel: NaN }, { enemyIsBoss: "Unknown" }, { rage: Infinity }, { guardAmount: "4" },
        { enemyShocked: 1 }, { conditionLowLife: "false" }, { customMods: {} }, { pantheonMajor: "Oak" },
        { stance: "none" }, { importedPartyMods: {} }, { rawInputs: [] }].map(value => ({ ...base, ...value }))];
    for (const reference of malformed) {
      expect(buildSafeReferenceConfigPatch(base, reference, "poe1")).toEqual({ ok: false, reason: "invalid_config" });
      expect(() => diffBuildConfigs(base, reference, "poe1", "zh-TW")).not.toThrow();
    }
  });

  it.each(["poe1", "poe2"] as const)("uses the same game filter for preview and copy in %s", game => {
    const current = { ...base, rage: 7, guardAmount: 5, fortified: true };
    const reference = { ...base, guardAmount: 4321, fortified: false, unknown: true,
      rawInputs: { multiplierValour: 10, buffFortification: true, conditionMoving: true, bad: NaN, nested: {} },
      importedPartyMods: [party, null, { ...party, value: Infinity }, { ...party, target: "bad" },
        { ...party, tags: [{ type: "Multiplier" }] }] };
    const result = buildSafeReferenceConfigPatch(current, reference, game);
    if (!result.ok) throw new Error("Expected a valid patch");
    const { patch } = result;
    expect(Object.hasOwn(patch, "rage")).toBe(true);
    expect(patch.rage).toBeUndefined();
    expect(patch).not.toHaveProperty("unknown");
    expect(patch).not.toHaveProperty(game === "poe1" ? "guardAmount" : "fortified");
    expect(patch.rawInputs).toEqual(game === "poe1" ? { buffFortification: true, conditionMoving: true }
      : { multiplierValour: 10, conditionMoving: true });
    expect(patch.importedPartyMods).toEqual([party]);
    expect(patch.importedPartyMods![0]).not.toBe(party);
    const changes = diffBuildConfigs(current, reference, game, "en").filter(row => row.changed).map(row => row.id);
    expect(changes).not.toContain(game === "poe1" ? "guardAmount" : "fortified");
    expect(changes).not.toContain(game === "poe1" ? "rawInputs.multiplierValour" : "rawInputs.buffFortification");
  });

  it.each(["en", "zh-CN", "zh-TW"] as const)("shows distinct party effects and source values in %s", locale => {
    const current = { ...base, importedPartyMods: [party], customMods: "One line",
      rawInputs: { misc_buffMode: "Full Power", spectreIds: "Metadata/Monsters/A", unknown: "First" } };
    const reference = { ...base, customMods: "Another line", importedPartyMods: [{ ...party, name: "Mana",
      condition: { type: "Condition", var: "Moving" }, tags: [{ type: "SkillId", skillId: "Arc" }] }],
      rawInputs: { misc_buffMode: "Other Mode", spectreIds: "Metadata/Monsters/B", unknown: "Second" } };
    const changed = diffBuildConfigs(current, reference, "poe1", locale).filter(row => row.changed);
    expect(changed).toHaveLength(5);
    for (const row of changed) expect(row.currentText).not.toBe(row.referenceText);
    const read = (id: string) => changed.find(row => row.id === id)!.referenceText;
    for (const detail of ["Mana", "BASE", "40", "Party (Aura): Test", "Moving", "Arc"])
      expect(read("importedPartyMods")).toContain(detail);
    expect(read("customMods")).toMatch(/(Custom text|自定义原文|自訂原文).*Another line/);
    expect(read("rawInputs.spectreIds")).toMatch(/(Raw value|原始值).*Metadata\/Monsters\/B/);
    expect(read("rawInputs.unknown")).toContain("Second");
  });

  it("promotes the numeric-string stack alias and removes all raw aliases on copy", () => {
    const currentWithRaw = { ...base, rawInputs: { multiplierFesteringWounds: 15 } };
    const rawInputs = { multiplierFesteringWoundStack: "15" };
    const context = { currentTreeVersion: "1_0", referenceTreeVersion: "1_0" };
    expect(buildSafeReferenceConfigPatch(base, { ...base, rawInputs }, "poe2", context)).toMatchObject({
      ok: true, patch: { festeringWoundsStacks: 15, rawInputs: {} },
    });
    const referenceWithAliases = { ...base, rawInputs: {
      ...rawInputs, multiplierFesteringWounds: false, multiplierFesteringWoundStackCount: "", enemyDistance: 20,
    } };
    const promoted = buildSafeReferenceConfigPatch(currentWithRaw, referenceWithAliases, "poe2", context);
    if (!promoted.ok) throw new Error("Expected a valid patch");
    expect(promoted.patch.festeringWoundsStacks).toBe(15);
    expect(promoted.patch.rawInputs).toEqual({ enemyDistance: 20 });
  });

  it("previews and copies an explicit NaN Festering Wounds override as zero", () => {
    const reference = { ...base, festeringWoundsStacks: NaN, rawInputs: { multiplierFesteringWounds: 15 } };
    const context = { currentTreeVersion: "1_0", referenceTreeVersion: "1_0" };
    expect(isValidConfigForCopy(reference)).toBe(true);
    for (const invalid of [{ festeringWoundsStacks: "4" }, { festeringWoundsStacks: {} }, { enemyLevel: NaN }, { rage: Infinity }]) {
      expect(isValidConfigForCopy({ ...base, ...invalid })).toBe(false);
    }
    const row = diffBuildConfigs(base, reference, "poe2", "en", context)
      .find(row => row.id === "festeringWoundsStacks");
    expect(row).toMatchObject({ changed: false, currentText: "0", referenceText: "0" });
    expect(buildSafeReferenceConfigPatch(base, reference, "poe2", context)).toStrictEqual({
      ok: true, patch: { ...base, festeringWoundsStacks: undefined, rawInputs: {} },
    });
  });

  it.each(["0_5", "0-5", "v0_5"])("discards Festering Wounds on copy and diff with legacy version %s", treeVersion => {
    const currentWithRaw = { ...base, rawInputs: { multiplierFesteringWoundStack: "15" } };
    const clearedOn05 = buildSafeReferenceConfigPatch(currentWithRaw, { ...base, festeringWoundsStacks: 20 }, "poe2", {
      currentTreeVersion: treeVersion,
      referenceTreeVersion: "1_0",
    });
    expect(clearedOn05.ok).toBe(true);
    if (clearedOn05.ok) {
      expect(clearedOn05.patch.festeringWoundsStacks).toBeUndefined();
      expect(Object.hasOwn(clearedOn05.patch, "rawInputs")).toBe(true);
      expect(clearedOn05.patch.rawInputs).toBeUndefined();
    }
    const two05Rows = diffBuildConfigs(
      { ...base, festeringWoundsStacks: 10 },
      { ...base, festeringWoundsStacks: 20 },
      "poe2",
      "en",
      { currentTreeVersion: treeVersion, referenceTreeVersion: treeVersion },
    );
    expect(two05Rows.find(row => row.id === "festeringWoundsStacks")).toBeUndefined();
  });
});
