import { useEffect, useRef, useState } from "react";
import { uiText } from "@webpob/i18n";
import type { Build } from "@webpob/core";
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
  metricValue,
  type DifferenceSection,
  type InspectorMetric,
} from "../utils/buildExperience";
import {
  ReferenceComparisonController,
  type ReferenceResult,
} from "../utils/referenceComparison";
import { useCalculationEpoch } from "../utils/useCalculationEpoch";

export function BuildCompare({ active = true }: { active?: boolean }) {
  const { build, locale, calcReady, dataLoading, treeRevision, corsProxyUrl } =
    useWebPobStore();
  const ready = calcReady && !dataLoading;
  const [input, setInput] = useState("");
  const [saved, setSaved] = useState<SavedBuildRecord[]>([]);
  const [selected, setSelected] = useState("");
  const [result, setResult] = useState<ReferenceResult | null>(null);
  const [captured, setCaptured] = useState<Build | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const controller = useRef(new ReferenceComparisonController());
  const request = useRef(0);
  const mounted = useRef(true);
  // Results are only ever published for this exact immutable editor revision.
  const publication = useRef({ build, ready, locale, treeRevision });
  const resultContext = useRef<{
    locale: string;
    treeRevision: number;
    epoch: number;
  } | null>(null);
  publication.current = { build, ready, locale, treeRevision };
  const invalidate = () => {
    request.current++;
    controller.current.invalidate();
    resultContext.current = null;
    setBusy(false);
    setCaptured(null);
    setResult((old) => (old ? { ...old, pair: null } : null));
  };
  const { epoch, current: currentEpoch } = useCalculationEpoch(invalidate);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current++;
      controller.current.invalidate();
    };
  }, []);
  useEffect(() => {
    if (!active) {
      invalidate();
      return;
    }
    let cancelled = false;
    void listSavedBuilds()
      .then((rows) => {
        if (!cancelled) setSaved(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [active]);
  const clear = () => {
    resultContext.current = null;
    request.current++;
    controller.current.invalidate();
    setResult(null);
    setCaptured(null);
    setBusy(false);
    setError(false);
  };
  const compare = async (source: string | Build) => {
    if (!active) return;
    invalidate();
    setError(false);
    const id = ++request.current;
    const revision = publication.current;
    const requestEpoch = currentEpoch.current;
    setBusy(true);
    const valid = () => {
      const current = useWebPobStore.getState();
      return (
        mounted.current &&
        currentEpoch.current === requestEpoch &&
        current.activeTab === "compare" &&
        id === request.current &&
        current.build === revision.build &&
        current.locale === revision.locale &&
        current.treeRevision === revision.treeRevision &&
        (current.calcReady && !current.dataLoading) === revision.ready &&
        publication.current.build === revision.build &&
        publication.current.ready === revision.ready &&
        publication.current.locale === revision.locale &&
        publication.current.treeRevision === revision.treeRevision
      );
    };
    try {
      const next = await controller.current.resolve(
        source,
        build,
        locale,
        corsProxyUrl || `${window.location.origin}/api/proxy`,
      );
      if (!valid() || !next) return;
      resultContext.current = { ...revision, epoch: requestEpoch };
      setCaptured(build);
      setResult(ready ? next : { ...next, pair: null });
    } catch {
      if (valid()) setError(true);
    } finally {
      if (valid()) setBusy(false);
    }
  };
  const pair =
    ready &&
    active &&
    resultContext.current?.epoch === epoch &&
    captured === build &&
    resultContext.current?.locale === locale &&
    resultContext.current.treeRevision === treeRevision
      ? result?.pair
      : null;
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
  const compatibility = result?.compatibility;
  const reason =
    compatibility === "game"
      ? uiText(locale, "游戏不同。", "Different games.", "遊戲不同。")
      : compatibility === "tree"
        ? uiText(
            locale,
            "天赋版本不同或未指定。",
            "Tree versions differ or are unspecified.",
            "天賦版本不同或未指定。",
          )
        : compatibility === "context"
          ? uiText(
              locale,
              "敌人、技能或武器组配置不同；未自动改写配置。",
              "Enemy, skill or weapon set context differs; configuration was preserved.",
              "敵人、技能或武器組配置不同；未自動改寫配置。",
            )
          : uiText(
              locale,
              "数据、工作线程或计算上下文尚未确认可用。",
              "Data, worker or calculation context is not confirmed available.",
              "資料、工作執行緒或計算上下文尚未確認可用。",
            );
  const differences = result ? buildDifferences(build, result.reference) : [];
  const metrics: InspectorMetric[] = [
    "dps",
    "life",
    "energyShield",
    "ehp",
    "mana",
    "armour",
    "evasion",
    ...(build.game === "poe2" ? ["spirit" as const] : []),
  ];
  // Keep the session hooks alive without leaving inactive form controls in the
  // document, where workspace-wide input and clipboard handlers could find them.
  if (!active) return null;
  return (
    <div data-testid="build-compare" className="experience-page space-y-5">
      <header>
        <h1 className="text-lg text-amber-200 font-semibold">
          {uiText(
            locale,
            "参考构筑对比",
            "Reference comparison",
            "參考流派對比",
          )}
        </h1>
        <p className="text-xs text-zinc-400 mt-2">
          {uiText(
            locale,
            "固定只读参考，不替换当前构筑。数值比较保留双方原始配置。",
            "Freeze a read-only reference without replacing the current build. Numeric comparison preserves both configurations.",
            "固定唯讀參考，不取代目前流派。數值比較保留雙方原始配置。",
          )}
        </p>
      </header>
      <section className="pob-panel rounded-lg p-4 space-y-3">
        <label className="block text-xs">
          {uiText(locale, "本地构筑库", "Local build library", "本地流派庫")}
          <select
            data-testid="reference-saved"
            className="pob-input block w-full mt-1 p-2 rounded"
            value={selected}
            onChange={(e) => {
              invalidate();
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
                {record.name} · {record.game === "poe2" ? "PoE 2" : "PoE 1"} · Lv.{record.level}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={!selected || busy}
          className="experience-button"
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
        <label className="block text-xs">
          {uiText(
            locale,
            "PoB 分享码、XML 或支持的分享链接",
            "PoB code, XML or supported share link",
            "PoB 分享碼、XML 或支援的分享連結",
          )}
          <textarea
            data-testid="reference-input"
            className="pob-input block w-full mt-1 rounded p-2 min-h-24"
            value={input}
            onChange={(e) => {
              invalidate();
              setInput(e.target.value);
            }}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!input.trim() || busy}
            data-testid="reference-import"
            className="experience-button"
            onClick={() => void compare(input)}
          >
            {uiText(locale, "导入只读参考", "Import reference", "匯入唯讀參考")}
          </button>
          <button
            type="button"
            className="experience-button"
            data-testid="reference-clear"
            onClick={clear}
          >
            {uiText(locale, "清除参考", "Clear reference", "清除參考")}
          </button>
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
      </section>
      {result && (
        <section
          className="pob-panel rounded-lg p-4 space-y-3"
          data-testid="reference-result"
        >
          <h2 className="text-sm text-amber-200 break-words">
            {result.reference.name} ·{" "}
            {result.reference.game === "poe2" ? "PoE 2" : "PoE 1"} ·{" "}
            {result.reference.tree.treeVersion}
          </h2>
          {!pair && (
            <p
              data-testid="reference-structural-only"
              role="status"
              className="text-xs text-amber-200"
            >
              {uiText(
                locale,
                "仅结构比较。",
                "Structural comparison only.",
                "僅結構比較。",
              )}{" "}
              {captured !== build
                ? uiText(
                    locale,
                    "当前构筑已编辑；重新比较以验证上下文。",
                    "The current build changed; compare again to verify context.",
                    "目前流派已編輯；重新比較以驗證上下文。",
                  )
                : reason}
            </p>
          )}
          <button
            type="button"
            data-testid="reference-again"
            className="experience-button"
            disabled={busy}
            onClick={() => void compare(result.reference)}
          >
            {uiText(
              locale,
              "用当前上下文重新比较",
              "Compare again with current context",
              "用目前上下文重新比較",
            )}
          </button>
          <ul className="space-y-2 text-xs">
            {(Object.keys(sections) as DifferenceSection[]).map((section) => (
              <li key={section} className="flex justify-between gap-3">
                <span>{sections[section]}</span>
                <strong
                  className={
                    differences.includes(section)
                      ? "text-amber-200"
                      : "text-zinc-500"
                  }
                >
                  {differences.includes(section)
                    ? uiText(locale, "有差异", "Changed", "有差異")
                    : uiText(locale, "相同", "Same")}
                </strong>
              </li>
            ))}
          </ul>
          {pair && (
            <>
              <p className="text-xs text-zinc-400">
                {uiText(
                  locale,
                  "同游戏、精确天赋版本与技能 / 战斗配置的工作线程估算；并非完整机制准确率证明。",
                  "Worker estimates with matching game, exact tree and skill / combat configuration; this does not certify complete mechanic accuracy.",
                  "同遊戲、精確天賦版本與技能 / 戰鬥配置的工作執行緒估算；並非完整機制準確率證明。",
                )}
              </p>
              <table data-testid="reference-numbers" className="w-full text-xs">
                <thead>
                  <tr>
                    <th className="text-left">
                      {uiText(locale, "指标", "Metric", "指標")}
                    </th>
                    <th>{uiText(locale, "参考", "Reference", "參考")}</th>
                    <th>{uiText(locale, "当前", "Current", "目前")}</th>
                    <th>Δ</th>
                  </tr>
                </thead>
                <tbody>
                  {metrics.map((metric) => {
                    const a = metricValue(pair.current, metric),
                      b = metricValue(pair.reference, metric),
                      pct = deltaPercent(a, b);
                    return (
                      <tr key={metric} className="border-t border-[#2b3145]">
                        <td className="py-2">{metricLabel(metric, locale)}</td>
                        <td className="text-right font-mono">
                          {formatMetric(b)}
                        </td>
                        <td className="text-right font-mono">
                          {formatMetric(a)}
                        </td>
                        <td
                          className={`text-right font-mono ${a > b ? "text-emerald-300" : a < b ? "text-rose-300" : "text-zinc-400"}`}
                        >
                          {a > b ? "+" : ""}
                          {formatMetric(a - b)}
                          <span className="block text-[10px]">
                            {pct === null
                              ? "—"
                              : `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </section>
      )}
    </div>
  );
}
