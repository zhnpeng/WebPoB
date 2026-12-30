import { useEffect, useMemo, useRef, useState } from "react";
import { uiText } from "@webpob/i18n";
import { hasThirdWeaponSetState, type Build, type CalcOutput, type Locale, type WeaponSetId } from "@webpob/core";
import { formatItemSetTitle, formatSkillGroupLabel, formatSkillSetTitle, formatTreeSpecTitle } from "../utils/buildDisplayLabels";
import { localizeCleanText, stripPoEMarkup } from "../utils/alliesWorkspace";
import { localizeSkillPartLabel, resolveEffectiveSkillPart, showGemSkillPart } from "../utils/combatControls";
import { consumePendingCompareHandoff, subscribeCompareHandoff, type CompareHandoffPayload } from "../utils/compareHandoff";
import { buildSafeReferenceConfigPatch, diffBuildConfigs, isValidConfigForCopy } from "../utils/compareConfigDiff";
import { useWebPobStore } from "../store/useWebPobStore";
import {
  listSavedBuilds,
  type SavedBuildRecord,
} from "../storage/buildLibrary";
import {
  buildDifferences,
  deltaPercent,
  formatMetric,
  metricLabel,
  hasComparisonContextDiff,
  type DifferenceSection,
} from "../utils/buildExperience";
import {
  ReferenceComparisonController,
  deriveEffectiveReferenceBuild,
  referenceActiveSkill,
  type ReferenceEvalOverrides,
  type ReferencePair,
  type ReferenceResult,
} from "../utils/referenceComparison";
import { useCalculationEpoch } from "../utils/useCalculationEpoch";
import { CompareCalcsView } from "./CompareCalcsView";
import { CompareItemsView } from "./CompareItemsView";
import { ComparePowerReport } from "./ComparePowerReport";
import { CompareSkillsView } from "./CompareSkillsView";
import { CompareTreeView } from "./CompareTreeView";

type CompareSubtab = "summary" | "tree" | "items" | "skills" | "calcs" | "config";

function renderNumbers(pair: ReferencePair, locale: Locale) {
  const rows: Array<{
    label: string;
    current: number;
    reference: number;
    lowerIsBetter?: boolean;
  }> = [];
  function metric(label: string, read: (calc: CalcOutput) => number | undefined,
    options: { lowerIsBetter?: boolean; threshold?: number } = {}) {
    const current = read(pair.current) ?? 0;
    const reference = read(pair.reference) ?? 0;
    if (options.threshold !== undefined &&
        Math.max(Math.abs(current), Math.abs(reference)) <= options.threshold) return;
    rows.push({ label, current, reference, lowerIsBetter: options.lowerIsBetter });
  }
  const text = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  metric(text("总 / 完整 DPS", "Total / Full DPS", "總 / 完整 DPS"), c => c.offence.fullDps ?? c.offence.totalDps);
  metric(text("击中 DPS", "Hit DPS", "擊中 DPS"), c => c.offence.hitDps);
  metric(text("平均击中伤害", "Average Hit", "平均擊中傷害"), c => c.offence.averageHit);
  metric(text("速度 (/秒)", "Speed (/s)", "速度 (/秒)"), c => c.offence.speed);
  metric(text("有效暴击率 (%)", "Effective Crit Chance (%)", "有效暴擊率 (%)"), c => c.offence.offenceSummary?.effectiveCritChance ?? c.offence.critChance);
  metric(text("暴击伤害倍率 (%)", "Crit Multiplier (%)", "暴擊傷害加成 (%)"), c => c.offence.critMultiplier);
  metric(text("命中率 (%)", "Hit Chance (%)", "命中率 (%)"), c => c.offence.hitChance);
  metric(text("点燃 DPS", "Ignite DPS", "點燃 DPS"), c => c.offence.igniteDps, { threshold: 0.5 });
  metric(text("流血 DPS", "Bleed DPS", "流血 DPS"), c => c.offence.bleedDps, { threshold: 0.5 });
  metric(text("中毒 DPS", "Poison DPS", "中毒 DPS"), c => c.offence.poisonDps, { threshold: 0.5 });
  metric(text("魔力消耗", "Mana Cost", "魔力消耗"), c => c.offence.manaCost, { lowerIsBetter: true });
  metric(metricLabel("ehp", locale), c => c.defence.effectiveHitPool);
  metric(metricLabel("life", locale), c => c.defence.life);
  metric(text("生命净回复 (/秒)", "Net Life Regen (/s)", "生命淨回復 (/秒)"),
    c => c.defence.netLifeRegen ?? c.defence.lifeRegen - (c.defence.lifeDegen ?? 0), { threshold: 0 });
  metric(metricLabel("energyShield", locale), c => c.defence.energyShield);
  metric(metricLabel("mana", locale), c => c.defence.mana);
  metric(text("未保留魔力", "Unreserved Mana", "未保留魔力"), c => c.defence.manaUnreserved);
  if (pair.current.game === "poe2") {
    metric(metricLabel("spirit", locale), c => c.defence.spirit);
    metric(text("未保留精魂", "Unreserved Spirit", "未保留精魂"), c => c.defence.spiritUnreserved);
  }
  metric(metricLabel("armour", locale), c => c.defence.armour);
  metric(metricLabel("evasion", locale), c => c.defence.evasion);
  metric(text("格挡率 (%)", "Block (%)", "格擋率 (%)"), c => c.defence.blockChance);
  metric(text("法术格挡率 (%)", "Spell Block (%)", "法術格擋率 (%)"), c => c.defence.spellBlockChance);
  if (pair.current.game === "poe1")
    metric(text("法术压制率 (%)", "Spell Suppression (%)", "法術壓抑率 (%)"), c => c.defence.spellSuppressionChance, { threshold: 0 });
  else
    metric(text("偏斜率 (%)", "Deflect (%)", "偏斜率 (%)"), c => c.defence.deflectChance, { threshold: 0 });
  metric(text("火焰抗性 (%)", "Fire Resist (%)", "火焰抗性 (%)"), c => c.defence.fireResist);
  metric(text("冰霜抗性 (%)", "Cold Resist (%)", "冰冷抗性 (%)"), c => c.defence.coldResist);
  metric(text("闪电抗性 (%)", "Lightning Resist (%)", "閃電抗性 (%)"), c => c.defence.lightningResist);
  metric(text("混沌抗性 (%)", "Chaos Resist (%)", "混沌抗性 (%)"), c => c.defence.chaosResist);
  metric(text("最大承受物理击中", "Max Phys Hit", "最大承受物理擊中"), c => c.defence.maxPhysHitTaken);
  metric(text("最大承受元素击中", "Max Ele Hit", "最大承受元素擊中"), c => c.defence.maxEleHitTaken);
  metric(text("最大承受混沌击中", "Max Chaos Hit", "最大承受混沌擊中"), c => c.defence.maxChaosHitTaken);

  return (
    <div className="min-w-0 overflow-x-auto">
      <table data-testid="reference-numbers" className="w-full text-xs text-right">
        <thead>
          <tr className="text-zinc-400">
            <th className="text-left">{text("指标", "Metric", "指標")}</th>
            <th>{text("当前", "Current", "目前")}</th>
            <th>{text("参考", "Reference", "參考")}</th>
            <th>{text("差值 (参考 vs 当前)", "Δ (Reference vs Current)", "差值 (參考 vs 目前)")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, current, reference, lowerIsBetter }) => {
            const delta = reference - current;
            const pct = deltaPercent(reference, current);
            const gain = lowerIsBetter ? -delta : delta;
            return (
              <tr key={label} className="border-t border-[#2b3145]">
                <th scope="row" className="text-left font-normal py-2">{label}</th>
                <td className="px-1 font-mono whitespace-nowrap">{formatMetric(current)}</td>
                <td className="px-1 font-mono whitespace-nowrap">{formatMetric(reference)}</td>
                <td className={`font-mono whitespace-nowrap ${gain > 0 ? "text-emerald-300" : gain < 0 ? "text-rose-300" : "text-zinc-400"}`}>
                  {delta > 0 ? "+" : ""}{formatMetric(delta)}
                  <span className="block text-[10px]">
                    {pct === null ? "—" : `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface ReferenceEntry {
  id: string;
  build: Build;
  overrides: ReferenceEvalOverrides;
  importDiagnostics?: CompareHandoffPayload["importDiagnostics"];
}

export function BuildCompare({ active = true }: { active?: boolean }) {
  const { build, locale, calcReady, dataLoading, treeRevision, corsProxyUrl } = useWebPobStore();
  const ready = calcReady && !dataLoading;
  const [input, setInput] = useState("");
  const [saved, setSaved] = useState<SavedBuildRecord[]>([]);
  const [selected, setSelected] = useState("");
  const [entries, setEntries] = useState<ReferenceEntry[]>([]);
  const [activeEntryId, setActiveEntryId] = useState("");
  const entry = entries.find(item => item.id === activeEntryId);
  const liveEntry = useRef(entry);
  liveEntry.current = active ? entry : undefined;
  const [published, setPublished] = useState<{
    entry: ReferenceEntry;
    epoch: number;
    result: ReferenceResult;
  } | null>(null);
  const [subtab, setSubtab] = useState<CompareSubtab>("summary");
  const [differencesOnly, setDifferencesOnly] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const controller = useRef(new ReferenceComparisonController());
  const request = useRef(0);
  const nextId = useRef(0);

  const invalidate = () => {
    request.current++;
    controller.current.invalidate();
    setBusy(false);
    setError(false);
    setPublished(null);
  };
  const { epoch, current: currentEpoch } = useCalculationEpoch(invalidate);
  useEffect(() => () => {
    request.current++;
    controller.current.invalidate();
  }, []);

  const append = (reference: Build, importDiagnostics?: ReferenceEntry["importDiagnostics"]): ReferenceEntry => {
    const added = { id: String(++nextId.current), build: reference, overrides: {}, importDiagnostics };
    setEntries(old => [...old, added]);
    setActiveEntryId(added.id);
    setSubtab("summary");
    return added;
  };
  useEffect(() => {
    if (!active) return;
    const intake = () => {
      const pending = consumePendingCompareHandoff();
      if (!pending) return;
      invalidate();
      append(pending.build, pending.importDiagnostics);
    };
    const unsubscribe = subscribeCompareHandoff(intake);
    intake();
    let cancelled = false;
    void listSavedBuilds()
      .then(rows => { if (!cancelled) setSaved(rows); })
      .catch(() => {});
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [active]);

  const compare = async (source: string | Build, existing?: ReferenceEntry) => {
    if (currentEpoch.current !== epoch) return;
    const id = ++request.current;
    const valid = () => request.current === id && currentEpoch.current === epoch;
    setBusy(true);
    setError(false);
    if (existing) setPublished(null);
    try {
      const result = await controller.current.resolve(
        source, build, locale, corsProxyUrl || `${window.location.origin}/api/proxy`, existing?.overrides,
      );
      if (!valid() || !result) return;
      const target = existing ?? append(result.reference, result.importDiagnostics);
      if (ready) setPublished({ entry: target, epoch, result });
    } catch {
      if (valid()) setError(true);
    } finally {
      if (valid()) setBusy(false);
    }
  };

  // Entry identity includes its overrides. An edit invalidates the publication
  // synchronously even if the store returns to its old values before render.
  const result = ready && published?.epoch === epoch && published.entry === entry
    ? published.result : null;
  useEffect(() => {
    if (active && ready && entry && !result && !busy && !error)
      void compare(entry.build, entry);
  }, [active, ready, entry, result, busy, error, epoch, build, locale, treeRevision]);

  const changeOverrides = (patch: ReferenceEvalOverrides) => {
    invalidate();
    setEntries(old => old.map(item => item === entry
      ? { ...item, overrides: { ...item.overrides, ...patch } } : item));
  };
  const remove = () => {
    invalidate();
    const remaining = entries.filter(item => item !== entry);
    setEntries(remaining);
    setActiveEntryId(remaining.at(-1)?.id ?? "");
  };
  const clear = () => {
    invalidate();
    setEntries([]);
    setActiveEntryId("");
  };
  const reference = entry?.build;
  const effective = useMemo(() => result?.effectiveReference ??
    (entry && active ? deriveEffectiveReferenceBuild(entry.build, build, entry.overrides) : null),
    [result, entry, active, build]);
  const configRows = useMemo(() => active && reference
    ? diffBuildConfigs(build.config, reference.config, build.game, locale, {
      currentTreeVersion: build.tree.treeVersion,
      referenceTreeVersion: reference.tree.treeVersion,
      referenceGame: reference.game,
    }) : [],
    [active, build.config, build.game, build.tree.treeVersion, reference, locale]);
  const sameGame = reference?.game === build.game;
  const structuralReference = sameGame ? effective : result?.reference ?? reference;
  const differences = useMemo(() => active && structuralReference ? buildDifferences(build, structuralReference) : [],
    [active, build, structuralReference]);
  const contextDiff = useMemo(() => active && effective && hasComparisonContextDiff(build, effective),
    [active, build, effective]);
  if (!active) return null;

  const text = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  const main = effective?.skills.find(group => group.id === effective.mainSkillGroupId);
  const skill = main && effective ? referenceActiveSkill(effective, main) : undefined;
  const pair = result?.pair;
  const changedCount = configRows.filter(row => row.changed).length;
  const validConfig = isValidConfigForCopy(reference?.config);
  const canNormalize = sameGame && validConfig && isValidConfigForCopy(build.config);
  const copyConfig = () => {
    const state = useWebPobStore.getState();
    if (!result || state.build !== build || result.reference.game !== build.game || currentEpoch.current !== epoch) return;
    const safe = buildSafeReferenceConfigPatch(build.config, result.reference.config, build.game, {
      currentTreeVersion: build.tree.treeVersion,
      referenceTreeVersion: result.reference.tree.treeVersion,
      referenceGame: result.reference.game,
    });
    if (safe.ok) state.updateConfig(safe.patch);
  };
  const capturedRequest = request.current;
  const applyBuildTransform = (updater: (cur: Build) => Build): boolean => {
    const state = useWebPobStore.getState();
    if (!entry || liveEntry.current !== entry || request.current !== capturedRequest ||
        state.build !== build || currentEpoch.current !== epoch) return false;
    const next = updater(state.build);
    if (next === state.build) return false;
    state.transformBuild(() => next);
    return true;
  };
  const { skippedPassivesCount = 0, skippedGemsCount = 0 } = entry?.importDiagnostics ?? {};
  const setSelector = (
    id: string, label: string, sets: { title: string }[] | undefined,
    formatTitle: typeof formatTreeSpecTitle, index: number | undefined, choose: (index: number) => void,
  ) => sets && sets.length > 1 && (
    <label className="min-w-0">{label}
      <select className="pob-input block w-full mt-1 p-2" data-testid={id}
        value={index ?? 0} onChange={e => choose(Number(e.target.value))}>
        {sets.map((set, i) => <option key={i} value={i}>#{i + 1} {stripPoEMarkup(formatTitle(typeof set?.title === "string" ? set.title : undefined, locale))}</option>)}
      </select>
    </label>
  );
  const sections: Record<DifferenceSection, string> = {
    character: uiText(
      locale,
      "角色、升华与次级升华",
      "Character, ascendancy and secondary ascendancy",
      "角色、昇華與次級昇華",
    ),
    tree: uiText(
      locale,
      "天赋、纹身、覆盖与永恒珠宝插槽",
      "Tree, tattoos, overrides and Timeless sockets",
      "天賦、紋身、覆寫與永恆珠寶插槽",
    ),
    skills: uiText(
      locale,
      "技能、部位、阶段、属性组与召唤物",
      "Skills, parts, stages, stat sets and minions",
      "技能、部位、階段、屬性組與召喚物",
    ),
    equipment: uiText(
      locale,
      "装备、附魔、子插槽与药剂",
      "Equipment, enchants, subsockets and flasks",
      "裝備、附魔、子插槽與藥劑",
    ),
    sets: uiText(
      locale,
      "武器、天赋、装备与技能方案",
      "Weapon, tree, item and skill sets",
      "武器、天賦、裝備與技能方案",
    ),
    config: uiText(
      locale,
      "敌人与战斗配置",
      "Enemy and combat configuration",
      "敵人與戰鬥配置",
    ),
  };
  const reason = !sameGame
    ? text("游戏不同。", "Different games.", "遊戲不同。")
    : result?.compatibility === "tree"
      ? text("无法验证天赋版本。", "Could not verify the tree versions.", "無法驗證天賦版本。")
      : text("尚未确认计算数据可用。", "Calculation data is not verified yet.", "尚未確認計算資料可用。");
  return (
    <div data-testid="build-compare" className="experience-page space-y-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg text-amber-200 font-semibold">
          {uiText(
            locale,
            "参考构筑对比",
            "Reference comparison",
            "參考流派對比",
          )}
        </h1>
        <p className="text-xs text-zinc-400">
          {uiText(
            locale,
            "添加只读参考，不替换当前构筑。默认使用各自的配置。",
            "Add read-only references without replacing your build. Each uses its own configuration by default.",
            "新增唯讀參考，不取代目前流派。預設使用各自的設定。",
          )}
        </p>
      </header>
      <section className="pob-panel rounded-lg p-3 space-y-2.5">
        <div className="grid min-w-0 grid-cols-1 gap-2.5 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.4fr)]">
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 basis-44 text-xs">
              {uiText(locale, "本地构筑库", "Local build library", "本地流派庫")}
              <select
                data-testid="reference-saved"
                className="pob-input block w-full min-w-0 mt-1 h-9 px-2 py-1.5 rounded"
                value={selected}
                onChange={(e) => {
                  setSelected(e.target.value);
                }}
              >
                <option value="">
                  {uiText(
                    locale,
                    "选择已保存构筑",
                    "Choose a saved build",
                    "選擇已儲存流派",
                  )}
                </option>
                {saved.map((record) => (
                  <option key={record.id} value={record.id}>
                    {stripPoEMarkup(record.name)} · {record.game === "poe2" ? "PoE 2" : "PoE 1"} · Lv.{record.level}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={!selected || busy}
              className="experience-button h-9"
              onClick={() => {
                const record = saved.find((r) => r.id === selected);
                if (record) void compare(record.build);
              }}
            >
              {uiText(
                locale,
                "固定库中参考",
                "Freeze saved reference",
                "固定庫中參考",
              )}
            </button>
          </div>
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 basis-52 text-xs">
              {uiText(
                locale,
                "PoB 分享码、XML 或支持的分享链接",
                "PoB code, XML or supported share link",
                "PoB 分享碼、XML 或支援的分享連結",
              )}
              <textarea
                rows={1}
                data-testid="reference-input"
                className="pob-input block w-full min-w-0 mt-1 rounded px-2.5 py-1.5 h-9 min-h-9 max-h-36 resize-y"
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                }}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!input.trim() || busy}
                data-testid="reference-import"
                className="experience-button h-9"
                onClick={() => void compare(input)}
              >
                {uiText(locale, "导入只读参考", "Import reference", "匯入唯讀參考")}
              </button>
              <button
                type="button"
                className="experience-button h-9"
                data-testid="reference-clear"
                onClick={clear}
              >
                {uiText(locale, "清除参考", "Clear reference", "清除參考")}
              </button>
            </div>
          </div>
        </div>
        {busy && (
          <p role="status" className="text-xs">
            {uiText(
              locale,
              "正在解析并比较参考…",
              "Resolving and comparing reference…",
              "正在解析並比較參考…",
            )}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-rose-300">
            {uiText(
              locale,
              "参考导入或计算失败。请核对分享码、链接与网络后重试；当前构筑未被替换。",
              "Reference import or calculation failed. Check the code, link and connection, then retry; the current build was preserved.",
              "參考匯入或計算失敗。請核對分享碼、連結與網路後重試；目前流派未被取代。",
            )}
          </p>
        )}
        {entries.length > 0 && (
          <div className="flex flex-wrap items-end gap-2 border-t border-[#2b3145] pt-2">
            <label className="min-w-0 flex-1 basis-56 text-xs">{text("当前参考", "Active reference", "目前參考")}
              <select data-testid="reference-entry-select" className="pob-input block w-full min-w-0 mt-1 h-9 px-2 py-1.5"
                value={activeEntryId} onChange={e => { invalidate(); setActiveEntryId(e.target.value); }}>
                {entries.map(({ id, build: item }) => (
                  <option key={id} value={id}>#{id} {stripPoEMarkup(item.name)} · {item.game === "poe2" ? "PoE 2" : "PoE 1"} · Lv.{item.level}</option>
                ))}
              </select>
            </label>
            <button type="button" className="experience-button h-9" data-testid="reference-remove" onClick={remove}>
              {text("移除当前", "Remove", "移除目前參考")}
            </button>
          </div>
        )}
      </section>
      {entry && reference && effective && (
        <>
          <section data-testid="reference-result" className="pob-panel min-w-0 rounded-lg p-3 sm:p-4 space-y-4 text-xs">
            <div className="flex flex-wrap justify-between gap-2 items-center">
              <h2 className="min-w-0 text-sm text-amber-200 break-words">
                {stripPoEMarkup(reference.name)} · {reference.game === "poe2" ? "PoE 2" : "PoE 1"} · Lv.{effective.level} · {effective.tree.treeVersion}
              </h2>
              <button type="button" data-testid="reference-again" className="experience-button"
                disabled={busy || !ready} onClick={() => void compare(reference, entry)}>
                {text("用当前上下文重新比较", "Compare again with current context", "用目前上下文重新比較")}
              </button>
            </div>
            {!validConfig && (
              <p role="alert" className="text-rose-300">{text(
                "参考构筑的配置缺失或无效，无法复制或重算。",
                "Reference configuration is missing or invalid. Copying and recalculation are unavailable.",
                "參考流派的設定缺失或無效，無法複製或重新計算。")}</p>
            )}
            {(skippedPassivesCount > 0 || skippedGemsCount > 0) && (
              <p data-testid="reference-import-incomplete-warning" role="status" className="text-amber-200">{text(
                `参考导入不完整。未识别的天赋节点数为 ${skippedPassivesCount}，宝石数为 ${skippedGemsCount}。`,
                `Incomplete reference import. Unrecognized passive nodes: ${skippedPassivesCount}. Unrecognized gems: ${skippedGemsCount}.`,
                `參考匯入不完整。未識別的天賦節點數為 ${skippedPassivesCount}，寶石數為 ${skippedGemsCount}。`)}</p>
            )}
            <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {setSelector("reference-tree-spec-select", text("天赋方案", "Tree spec", "天賦方案"),
                reference.treeSpecs, formatTreeSpecTitle, effective.activeTreeSpecIndex, treeSpecIndex => changeOverrides({ treeSpecIndex }))}
              {setSelector("reference-skill-set-select", text("技能方案", "Skill set", "技能方案"),
                reference.skillSets, formatSkillSetTitle, effective.activeSkillSetIndex, skillSetIndex =>
                  changeOverrides({ skillSetIndex, mainSkillGroupId: undefined, mainGemInstanceId: undefined, mainGemSkillPart: undefined }))}
              {setSelector("reference-item-set-select", text("装备方案", "Item set", "裝備方案"),
                reference.itemSets, formatItemSetTitle, effective.activeItemSetIndex, itemSetIndex => changeOverrides({ itemSetIndex }))}
              <label className="min-w-0">{text("武器组", "Weapon set", "武器組")}
                <select data-testid="reference-weapon-set-select" className="pob-input block w-full mt-1 p-2"
                  value={effective.activeWeaponSet}
                  onChange={e => changeOverrides({ activeWeaponSet: Number(e.target.value) as WeaponSetId })}>
                  {(effective.game === "poe2" && hasThirdWeaponSetState(effective) ? ["I", "II", "III"] : ["I", "II"]).map((roman, i) =>
                    <option key={roman} value={i + 1}>{text("武器组", "Weapon Set", "武器組")} {roman}</option>)}
                </select>
              </label>
              <label className="min-w-0">{text("主技能", "Main skill", "主技能")}
                <select data-testid="reference-main-skill-select" className="pob-input block w-full mt-1 p-2"
                  value={effective.mainSkillGroupId} disabled={!effective.skills.length}
                  onChange={e => changeOverrides({ mainSkillGroupId: e.target.value, mainGemInstanceId: undefined, mainGemSkillPart: undefined })}>
                  {!main && <option value={effective.mainSkillGroupId}>—</option>}
                  {effective.skills.map((group, i) => (
                    <option key={group.id} value={group.id}>
                      #{i + 1} {localizeCleanText(referenceActiveSkill(effective, group)?.def.name, locale) ||
                        stripPoEMarkup(formatSkillGroupLabel(typeof group.label === "string" ? group.label : undefined, i + 1, locale))}
                    </option>
                  ))}
                </select>
              </label>
              {skill && !skill.supportInstanceId && showGemSkillPart(skill.def) && (
                <label className="min-w-0">{text("技能部分", "Skill part", "技能部分")}
                  <select data-testid="reference-skill-part-select" className="pob-input block w-full mt-1 p-2"
                    value={resolveEffectiveSkillPart(skill.inst, main)}
                    onChange={e => changeOverrides({ mainSkillGroupId: main?.id, mainGemInstanceId: skill.inst.instanceId, mainGemSkillPart: Number(e.target.value) })}>
                    {skill.def.parts?.map(part => <option key={part.index} value={part.index}>
                      {stripPoEMarkup(localizeSkillPartLabel(skill.def!, part, locale))}
                    </option>)}
                  </select>
                </label>
              )}
            </div>
            <label className="flex gap-2 items-center">
              <input type="checkbox" data-testid="reference-normalize-config" disabled={!canNormalize}
                checked={canNormalize && Boolean(entry.overrides.normalizeConfigToCurrent)}
                onChange={e => changeOverrides({ normalizeConfigToCurrent: e.target.checked })} />
              {text("统一按我的配置靶场重算对方（剔除配置水分）", "Recalculate reference with my Config (strip config inflation)", "統一按我的設定靶場重算對方（剔除設定水分）")}
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="experience-button" data-testid="compare-subtab-summary"
                aria-current={subtab === "summary" ? "page" : undefined} onClick={() => setSubtab("summary")}>
                {text("总览面板", "Summary", "總覽面板")}
              </button>
              <button type="button" className="experience-button" data-testid="compare-subtab-tree"
                aria-current={subtab === "tree" ? "page" : undefined} onClick={() => setSubtab("tree")}>
                {text("天赋对比", "Tree", "天賦對比")}
                {differences.includes("tree") && <span className="h-1.5 w-1.5 rounded-full bg-amber-300" />}
              </button>
              <button type="button" className="experience-button" data-testid="compare-subtab-items"
                aria-current={subtab === "items" ? "page" : undefined} onClick={() => setSubtab("items")}>
                {text("装备对比", "Items", "裝備對比")}
                {differences.includes("equipment") && <span className="h-1.5 w-1.5 rounded-full bg-amber-300" />}
              </button>
              <button type="button" className="experience-button" data-testid="compare-subtab-skills"
                aria-current={subtab === "skills" ? "page" : undefined} onClick={() => setSubtab("skills")}>
                {text("技能对比", "Skills", "技能對比")}
                {differences.includes("skills") && <span className="h-1.5 w-1.5 rounded-full bg-amber-300" />}
              </button>
              <button type="button" className="experience-button" data-testid="compare-subtab-calcs"
                aria-current={subtab === "calcs" ? "page" : undefined} onClick={() => setSubtab("calcs")}>
                {text("计算明细", "Calcs", "計算明細")}
              </button>
              <button type="button" className="experience-button" data-testid="compare-subtab-config"
                aria-current={subtab === "config" ? "page" : undefined} onClick={() => setSubtab("config")}>
                {text("配置排雷", "Config Diff", "設定排雷")}
                <span className="rounded bg-amber-400/10 text-amber-200 px-1.5">{changedCount}</span>
              </button>
            </div>
            {subtab === "summary" ? (
              <>
                <ul className="grid gap-2 md:grid-cols-2">
                  {(Object.keys(sections) as DifferenceSection[]).map(section => (
                    <li key={section} className="flex justify-between gap-3">
                      <span>{sections[section]}</span>
                      <strong className={differences.includes(section) ? "text-amber-200" : "text-zinc-500"}>
                        {differences.includes(section) ? text("有差异", "Changed", "有差異") : text("相同", "Same", "相同")}
                      </strong>
                    </li>
                  ))}
                </ul>
                {pair && contextDiff && (
                  <p className="text-amber-200">{text(
                    "技能、武器组或战斗配置不同，数值按双方所选条件估算。",
                    "Skills, weapon sets or combat settings differ. Estimates use each side’s selected conditions.",
                    "技能、武器組或戰鬥設定不同，數值按雙方所選條件估算。")}</p>
                )}
                {pair ? renderNumbers(pair, locale) : !busy && (
                  <p data-testid="reference-structural-only" role="status" className="text-amber-200">
                    {text("仅结构比较。", "Structural comparison only.", "僅結構比較。")} {reason}
                  </p>
                )}
              </>
            ) : subtab === "tree" ? (
              <CompareTreeView
                current={build}
                reference={reference}
                effectiveReference={effective}
                locale={locale}
                onTransformBuild={applyBuildTransform}
              />
            ) : subtab === "items" ? (
              <CompareItemsView
                current={build}
                effectiveReference={effective}
                pair={pair}
                locale={locale}
                epoch={epoch}
                onTransformBuild={applyBuildTransform}
              />
            ) : subtab === "skills" ? (
              <CompareSkillsView
                current={build}
                effectiveReference={effective}
                locale={locale}
                onTransformBuild={applyBuildTransform}
              />
            ) : subtab === "calcs" ? (
              <CompareCalcsView
                currentBuild={build}
                referenceBuild={effective}
                pair={pair}
                locale={locale}
              />
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={differencesOnly} data-testid="compare-differences-only"
                      onChange={e => setDifferencesOnly(e.target.checked)} />
                    {text("仅显示差异项", "Differences only", "僅顯示差異項")}
                  </label>
                  <button type="button" className="experience-button" data-testid="compare-copy-reference-config"
                    disabled={!sameGame || !validConfig || !result} onClick={copyConfig}>
                    {text("同步对方配置到当前构筑", "Copy Config from Reference", "同步對方設定到目前流派")}
                  </button>
                </div>
                <p className="text-zinc-400">{text(
                  "此处始终显示参考的原始配置。⚠ 表示可能抬高数值的条件。",
                  "This table always uses the original reference config. ⚠ marks conditions that may inflate estimates.",
                  "此處始終顯示參考的原始設定。⚠ 表示可能提高數值的條件。")}</p>
                <div className="min-w-0 overflow-x-auto">
                  <table className="w-full table-fixed text-left">
                    <thead>
                      <tr>
                        <th>{text("配置项", "Setting", "設定項")}</th>
                        <th>{text("当前", "Current", "目前")}</th>
                        <th>{text("参考", "Reference", "參考")}</th>
                      </tr>
                    </thead>
                    <tbody className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {configRows.filter(row => !differencesOnly || row.changed).map(row => (
                        <tr key={row.id} className={`border-t border-[#2b3145] ${row.inflationWarning ? "bg-amber-400/10 text-amber-200" : row.changed ? "text-amber-200" : "text-zinc-400"}`}>
                          <th scope="row" className="p-2 font-normal">{row.inflationWarning && "⚠ "}{row.label}</th>
                          <td className="p-2">{row.currentText}</td>
                          <td className="p-2">{row.referenceText}</td>
                        </tr>
                      ))}
                      {validConfig && differencesOnly && !changedCount && (
                        <tr><td colSpan={3} className="py-3">{text("没有配置差异", "No config differences", "沒有設定差異")}</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
          {subtab === "summary" && sameGame && (
            <ComparePowerReport
              current={build}
              effectiveReference={effective}
              pair={pair}
              locale={locale}
              epoch={epoch}
              onTransformBuild={applyBuildTransform}
            />
          )}
        </>
      )}
    </div>
  );
}
