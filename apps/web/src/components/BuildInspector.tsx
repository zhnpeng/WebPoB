import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { FormulaSteps } from "./DefenceMitigationPanel";
import { X } from "lucide-react";
import type { Locale, ModType } from "@webpob/core";
import { getTreeForGame } from "@webpob/data";
import { uiText } from "@webpob/i18n";
import { useWebPobStore } from "../store/useWebPobStore";
import {
  formatMetric,
  inspectorRow,
  metricLabel,
  type InspectorMetric,
} from "../utils/buildExperience";
import { containDialog } from "../utils/experienceDialog";
import {
  buildPassiveNodeNameMap,
  classifyBreakdownSourceCategory,
  extractBreakdownSortValue,
  localizeBreakdownModType,
  localizeBreakdownSource,
  localizeBreakdownValue,
  resolveBreakdownSourceTarget,
} from "../utils/breakdownSourceLabel";

const EXTRA_METRIC_LABELS: Record<string, [string, string, string]> = {
  Guard: ["护卫", "Guard", "防衛"],
  Nightguard: ["夜卫", "Nightguard", "夜衛"],
  "ES Regen": ["护盾每秒再生", "ES Regen", "護盾每秒再生"],
  "ES Recharge Rate": ["护盾充能速率", "ES Recharge Rate", "護盾充能速率"],
  "ES Leech Rate": ["护盾偷取速率", "ES Leech Rate", "護盾偷取速率"],
};

export function resolveInspectorMetricTitle(
  metric: string,
  row: { label: string; labelZh: string; labelZhTw?: string } | undefined,
  locale: Locale,
): string {
  if (row) return uiText(locale, row.labelZh, row.label, row.labelZhTw);
  if (
    [
      "dps",
      "life",
      "energyShield",
      "mana",
      "spirit",
      "armour",
      "evasion",
      "ehp",
      "crit",
      "speed",
    ].includes(metric)
  ) {
    return metricLabel(metric as InspectorMetric, locale);
  }
  const extra = EXTRA_METRIC_LABELS[metric];
  if (extra) return uiText(locale, extra[0], extra[1], extra[2]);
  return metric;
}

const InspectorContext = createContext<
  (metric: InspectorMetric | string) => void
>(() => {});
export const useBuildInspector = () => useContext(InspectorContext);

export function BuildInspectorProvider({ children }: { children: ReactNode }) {
  const [metric, setMetric] = useState<string | null>(null);
  const close = useCallback(() => setMetric(null), []);
  return (
    <InspectorContext.Provider value={setMetric}>
      {children}
      {metric !== null && <BuildInspector metric={metric} onClose={close} />}
    </InspectorContext.Provider>
  );
}

function BuildInspector({
  metric,
  onClose,
}: {
  metric: string;
  onClose: () => void;
}) {
  const { locale, build, calc, calcReady, dataLoading, treeRevision, setActiveTab, focusPassiveNode } =
    useWebPobStore();
  const ready = calcReady && !dataLoading;
  const row = ready ? inspectorRow(calc, metric) : undefined;
  const [filter, setFilter] = useState<ModType | "all">("all");
  const [category, setCategory] = useState("all");
  const [sort, setSort] = useState(true);
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(
    () => (dialog.current ? containDialog(dialog.current, onClose) : undefined),
    [onClose],
  );
  const context = useMemo(() => {
    const tree = getTreeForGame(build.game, build.tree.treeVersion);
    return { build, tree, nodeNameMap: buildPassiveNodeNameMap(tree) };
  }, [build, treeRevision]);
  const sources = (row?.sources ?? []).filter(
    (source) =>
      (filter === "all" || filter === source.type) &&
      (category === "all" ||
        classifyBreakdownSourceCategory(source.source) === category),
  );
  if (sort)
    sources.sort(
      (a, b) =>
        Math.abs(extractBreakdownSortValue(b)) -
        Math.abs(extractBreakdownSortValue(a)),
    );
  const grouped = new Map<string, typeof sources>();
  for (const source of sources) {
    const key = classifyBreakdownSourceCategory(source.source);
    const group = grouped.get(key);
    if (group) group.push(source);
    else grouped.set(key, [source]);
  }
  const title = resolveInspectorMetricTitle(metric, row, locale);
  const categories: Record<string, string> = {
    tree: uiText(locale, "天赋与珠宝", "Tree and jewels", "天賦與珠寶"),
    gear: uiText(locale, "装备与药剂", "Gear and flasks", "裝備與藥劑"),
    skills: uiText(locale, "技能", "Skills"),
    auras: uiText(locale, "光环", "Auras", "光環"),
    config: uiText(locale, "配置", "Config"),
  };
  return (
    <div
      className="experience-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="build-inspector-title"
        data-testid="build-inspector"
        className="experience-drawer"
      >
        <header className="flex items-start justify-between gap-3 border-b border-[#2b3145] pb-3">
          <div>
            <p className="text-xs text-zinc-400">
              {uiText(locale, "计算来源", "Calculation sources", "計算來源")}
            </p>
            <h2
              id="build-inspector-title"
              className="text-lg text-amber-200 font-semibold"
            >
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={uiText(
              locale,
              "关闭检查器",
              "Close inspector",
              "關閉檢查器",
            )}
            className="experience-button"
          >
            <X size={18} />
          </button>
        </header>
        {!ready ? (
          <p role="status">
            {uiText(
              locale,
              "等待当前构筑计算完成…",
              "Waiting for the current build calculation…",
              "等待目前流派計算完成…",
            )}
          </p>
        ) : !row ? (
          <p data-testid="inspector-unavailable">
            {uiText(
              locale,
              "此指标尚无独立来源明细。请在计算面板查看相关指标和计算限制。",
              "This metric has no dedicated source breakdown. See related metrics and calculation limits in Calcs.",
              "此指標尚無獨立來源明細。請在計算面板查看相關指標與計算限制。",
            )}
          </p>
        ) : (
          <>
            {!!row.formulaSteps?.length && (
              <section data-testid="inspector-formula-steps" className="space-y-2 rounded border border-sky-400/20 p-3">
                <h3 className="text-xs font-semibold text-sky-200">
                  {uiText(locale, "计算步骤", "Calculation steps", "計算步驟")}
                </h3>
                <FormulaSteps locale={locale} steps={row.formulaSteps} />
              </section>
            )}
            <div className="grid grid-cols-2 gap-2 text-sm font-mono [overflow-wrap:anywhere]">
              <span>
                {uiText(locale, "基础", "Base", "基礎")}:{" "}
                {formatMetric(row.base)}
              </span>
              <span>
                {uiText(locale, "增加", "Increased")}:{" "}
                {formatMetric(row.incPct)}%
              </span>
              <span>
                {uiText(locale, "更多倍率", "More multiplier")}:{" "}
                {formatMetric(row.moreMultiplier)}×
              </span>
              <strong>
                {uiText(locale, "结果", "Result", "結果")}:{" "}
                {formatMetric(row.total)}
                {row.unit === "count" ? "" : row.unit === "/s" ? uiText(locale, "/秒", "/s") : row.unit}
              </strong>
            </div>
            {(row.note || row.noteZh) && (
              <p className="text-xs text-zinc-400">
                {uiText(
                  locale,
                  row.noteZh ?? row.note ?? "",
                  row.note ?? "",
                  row.noteZhTw,
                )}
              </p>
            )}
            <div className="flex flex-wrap gap-2 text-xs">
              <label>
                {uiText(locale, "词缀类型", "Modifier type", "詞綴類型")}{" "}
                <select
                  className="pob-input"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value as ModType | "all")}
                >
                  <option value="all">{uiText(locale, "全部", "All")}</option>
                  {Array.from(new Set(row.sources.map((s) => s.type))).map(
                    (type) => (
                      <option key={type} value={type}>
                        {localizeBreakdownModType(type, locale)}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <label>
                {uiText(locale, "来源", "Source", "來源")}{" "}
                <select
                  className="pob-input"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  <option value="all">{uiText(locale, "全部", "All")}</option>
                  {Array.from(
                    new Set(
                      row.sources.map((s) =>
                        classifyBreakdownSourceCategory(s.source),
                      ),
                    ),
                  ).map((value) => (
                    <option key={value} value={value}>
                      {categories[value] ?? uiText(locale, "其他", "Other")}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="experience-button"
                type="button"
                aria-pressed={sort}
                onClick={() => setSort(!sort)}
              >
                {uiText(locale, "按影响排序", "Sort by impact", "按影響排序")}
              </button>
            </div>
            <p className="text-xs text-zinc-400">
              {sources.length} / {row.sources.length} ·{" "}
              {uiText(
                locale,
                "来源列表不是完整准确率证明。",
                "Source lists do not establish complete calculation accuracy.",
                "來源清單不代表完整計算準確率。",
              )}
            </p>
            {Array.from(grouped, ([key, entries]) => (
              <section key={key} className="space-y-2">
                <h3 className="text-xs text-zinc-400">{categories[key]} · {entries.length}</h3>
                <ul className="space-y-2">
                  {entries.map((source, index) => {
                    const target = resolveBreakdownSourceTarget(source.source, source.nodeId, context);
                    const label = localizeBreakdownSource(source.source, locale, build.game, context);
                    return (
                      <li key={index} className="pob-panel flex flex-wrap items-center justify-between gap-2 rounded p-3 text-xs">
                        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          <div>{label}</div>
                          <div className="font-mono text-amber-200">
                            {localizeBreakdownModType(source.type, locale)} ·{" "}
                            {localizeBreakdownValue(source.value, locale)}
                          </div>
                        </div>
                        {target && (
                          <button type="button" className="experience-button"
                            aria-label={uiText(locale, "前往", "Go to") + " " + label}
                            onClick={() => {
                              if (target.kind === "tree" && target.nodeId != null) focusPassiveNode(target.nodeId);
                              else setActiveTab(target.kind);
                              onClose();
                            }}>
                            {uiText(locale, "前往", "Go to")} →
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
