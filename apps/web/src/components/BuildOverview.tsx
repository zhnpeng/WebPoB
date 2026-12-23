import { useMemo } from "react";
import { Download } from "lucide-react";
import { analyzeBuildDiagnostics } from "@webpob/calc/diagnostics";
import {
  findGemByName,
  findSpectreCompanionEntry,
  getPoe1MinionProfile,
  getAvailableBloodlinesForTree,
  getClassesForGame,
  getGemById,
  getTreeForGame,
} from "@webpob/data";
import { getSlotLabel, localizeText, t, uiText } from "@webpob/i18n";
import type { EquipmentSlotId, GameId, GemInstance, ItemRarity, Locale } from "@webpob/core";
import { useWebPobStore } from "../store/useWebPobStore";
import {
  formatDefaultBuildName,
  formatItemSetTitle,
  formatSkillGroupLabel,
  formatSkillSetTitle,
  formatTreeSpecTitle,
} from "../utils/buildDisplayLabels";
import {
  formatMetric,
  metricLabel,
  metricValue,
  type InspectorMetric,
} from "../utils/buildExperience";
import { resolveLocalizedItemDisplay } from "../utils/itemDisplayName";
import { localizePoe2SpectreSkillName, resolveDisplayedPoe2SpectreSkillIndex } from "../utils/poe2/poe2SpectrePicker";
import { useBuildInspector } from "./BuildInspector";
import { GemIcon } from './GemIcon';
import { ItemIcon } from './ItemIcon';

const RARITY_TEXT: Record<ItemRarity, string> = {
  NORMAL: 'text-zinc-200',
  MAGIC: 'text-blue-300',
  RARE: 'text-yellow-200',
  UNIQUE: 'text-orange-400',
};

export function overviewMinionLabels(
  gem: Pick<GemInstance, "skillMinion" | "skillMinionSkill">,
  game: GameId,
  locale: Locale,
): string[] {
  const id = gem.skillMinion?.trim();
  if (!id || /^(none|nil)$/i.test(id)) return [];

  const minion = game === "poe1" ? getPoe1MinionProfile(id) : undefined;
  const spectre = minion ? undefined : findSpectreCompanionEntry(game, id);
  const summon = minion && findGemByName(game, `Summon ${minion.name}`);
  const name = spectre
    ? localizeText(spectre.name, locale)
    : summon && locale !== "en"
      ? localizeText(summon.name, locale)
      : minion?.name;
  if (!name) return [];

  const labels = [`${uiText(locale, "召唤物", "Minion", "召喚物")}: ${name}`];
  const index = gem.skillMinionSkill;
  if (!index) return labels;

  let skill: string | undefined;
  if (game === "poe2" && spectre?.skills?.length) {
    const selected = resolveDisplayedPoe2SpectreSkillIndex(spectre.skills, index);
    skill = localizePoe2SpectreSkillName(spectre.skills[selected - 1]!, locale);
  } else {
    const skillId = (minion ?? spectre)?.skillList?.[index - 1];
    if (skillId === "Melee" || skillId?.startsWith("MeleeAtAnimationSpeed")) {
      skill = uiText(locale, "近战攻击", "Melee Attack", "近戰攻擊");
    } else if (skillId && minion?.primarySkill?.id === skillId) {
      const primary = minion.primarySkill.name;
      if (locale === "en") skill = primary;
      else if (skillId === "RelicTriggeredNova") skill = "新星";
      else if (skillId === "HeraldOfAgonyMinionTailSpike") skill = "尾刺";
    } else if (skillId) {
      const definition = getGemById(game, skillId) ?? findGemByName(game, skillId);
      if (definition) skill = localizeText(definition.name, locale);
    }
  }
  if (skill) labels.push(`${uiText(locale, "召唤物技能", "Minion skill", "召喚物技能")}: ${skill}`);
  return labels;
}

export function BuildOverview() {
  const {
    build,
    calc,
    locale,
    calcReady,
    dataLoading,
    treeRevision,
    setActiveTab,
    openImportTab,
  } = useWebPobStore();
  const ready = calcReady && !dataLoading;
  const inspect = useBuildInspector();
  const diagnostics = useMemo(
    () => (ready ? analyzeBuildDiagnostics(build, calc) : []),
    [build, calc, ready],
  );
  const tree = useMemo(
    () => getTreeForGame(build.game, build.tree.treeVersion),
    [build.game, build.tree.treeVersion, treeRevision],
  );
  const character = getClassesForGame(build.game).find(
    (c) => c.id === build.classId,
  );
  const ascendancy = character?.ascendancies.find(
    (a) => a.id === build.ascendancyId,
  );
  const secondary =
    build.game === "poe1"
      ? getAvailableBloodlinesForTree(tree).find(
          (entry) => entry.id === build.secondaryAscendancyId,
        )
      : undefined;
  const mainIdx = build.skills.findIndex(
    (group) => group.id === build.mainSkillGroupId,
  );
  const main = mainIdx >= 0 ? build.skills[mainIdx] : undefined;
  const metrics: InspectorMetric[] = [
    "dps",
    "life",
    "energyShield",
    "ehp",
    "mana",
    ...(build.game === "poe2" ? ["spirit" as const] : ["armour" as const]),
  ];
  return (
    <div data-testid="build-overview" className="experience-page space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-zinc-400">
            {t(locale, build.game === "poe1" ? "game.poe1" : "game.poe2")} ·{" "}
            {uiText(locale, "构筑总览", "Build overview", "流派總覽")}
          </p>
          <h1 className="text-xl text-amber-200 font-bold break-words">
            {formatDefaultBuildName(build.name, build.classId, build.game, locale)}
          </h1>
          <p className="text-sm text-zinc-300">
            Lv.{build.level} ·{" "}
            {ascendancy
              ? localizeText(ascendancy.name, locale)
              : character
                ? localizeText(character.name, locale)
                : build.classId}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="overview-import-btn"
            className="experience-button text-amber-200"
            onClick={openImportTab}
          >
            <Download className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            {uiText(locale, "导入 PoB / poe.ninja", "Import PoB / poe.ninja", "匯入 PoB / poe.ninja")}
          </button>
          <button
            type="button"
            className="experience-button"
            onClick={() => setActiveTab("compare")}
          >
            {uiText(locale, "对比参考构筑", "Compare reference", "對比參考流派")}
          </button>
        </div>
      </header>
      <p
        className="text-xs text-zinc-400 break-words"
        data-testid="overview-version"
      >
        {uiText(locale, "请求天赋版本", "Requested tree", "請求天賦版本")}:{" "}
        {build.tree.treeVersion || "—"} ·{" "}
        {uiText(locale, "已解析版本", "Resolved tree", "已解析版本")}:{" "}
        {tree.version} ·{" "}
        {tree.isOfficialFull &&
        tree.version.replace(/[.-]/g, "_") ===
          build.tree.treeVersion.replace(/[.-]/g, "_")
          ? uiText(locale, "版本匹配", "Version matched")
          : uiText(
              locale,
              "数据或版本待核对",
              "Data or version needs review",
              "資料或版本待核對",
            )}{" "}
        · WebPoB {__APP_VERSION__}
      </p>
      {secondary && (
        <p className="text-xs text-zinc-300">
          {uiText(locale, "次级升华", "Secondary ascendancy", "次級昇華")}:{" "}
          {locale === "zh-TW"
            ? secondary.nameZhTw
            : localizeText(secondary.name, locale)}
        </p>
      )}
      <p className="text-xs text-zinc-400" role="status">
        {ready
          ? uiText(
              locale,
              "当前配置估算；请结合来源和未支持机制核对。",
              "Estimates for the current configuration; review sources and unsupported mechanics.",
              "目前配置估算；請結合來源與未支援機制核對。",
            )
          : uiText(
              locale,
              "正在加载数据或计算当前构筑…",
              "Loading data or calculating the current build…",
              "正在載入資料或計算目前流派…",
            )}
      </p>
      <section
        aria-label={uiText(locale, "核心指标", "Key metrics", "核心指標")}
        className="grid grid-cols-2 xl:grid-cols-3 gap-3"
      >
        {metrics.map((metric) => (
          <button
            key={metric}
            type="button"
            data-testid={`overview-metric-${metric}`}
            className="pob-panel rounded-lg p-4 text-left hover:border-amber-400/60"
            onClick={() => inspect(metric)}
          >
            <span className="text-xs text-zinc-400">
              {metricLabel(metric, locale)}
            </span>
            <strong className="block mt-2 text-xl font-mono text-amber-200">
              {ready ? formatMetric(metricValue(calc, metric)) : "—"}
            </strong>
            <span className="text-[10px] text-zinc-500">
              {uiText(locale, "查看来源", "Inspect sources", "查看來源")}
            </span>
          </button>
        ))}
      </section>
      <div className="grid lg:grid-cols-2 gap-4">
        <section className="pob-panel rounded-lg p-4 space-y-3">
          <h2 className="text-sm font-semibold text-amber-200">
            {uiText(
              locale,
              "主技能与链接",
              "Main skill and links",
              "主技能與連結",
            )}
          </h2>
          <button
            type="button"
            className="experience-button"
            onClick={() => setActiveTab("skills")}
          >
            {main
              ? formatSkillGroupLabel(main.label, mainIdx + 1, locale, { game: build.game, group: main })
              : uiText(locale, "选择主技能", "Select main skill", "選擇主技能")}
          </button>
          <ul className="space-y-2">
            {main?.gems.map((gem) => {
              const definition = getGemById(build.game, gem.gemId);
              const fallbackName =
                gem.nameSpec ||
                uiText(locale, "未知宝石", "Unknown gem", "未知寶石");
              const name = definition
                ? localizeText(definition.name, locale)
                : localizeText({ en: fallbackName, zh: fallbackName }, locale);
              return (
                <li
                  key={gem.instanceId}
                  className={`flex items-start gap-2 text-xs ${gem.enabled ? "" : "opacity-50"}`}
                >
                  <span
                    data-gem-slot={definition?.id ?? gem.gemId}
                    data-gem-game={build.game}
                    aria-hidden="true"
                    className="shrink-0 inline-flex"
                  >
                    <GemIcon game={build.game} gemId={definition?.id ?? gem.gemId} color={definition?.color} name={name} decorative size={32} />
                  </span>
                  <span className="min-w-0 break-words">
                    {name} · Lv.{gem.level} · Q{gem.quality}%
                    {!gem.enabled && ` · ${uiText(locale, "停用", "Disabled")}`}
                    <span className="block text-zinc-400">
                      {[
                        gem.skillPart &&
                          `${uiText(locale, "部分", "Part")}: ${gem.skillPart}`,
                        gem.statSetIndex &&
                          `${uiText(locale, "属性组", "Stat set", "屬性組")}: ${gem.statSetIndex}`,
                        gem.stageCount &&
                          `${uiText(locale, "阶段", "Stages", "階段")}: ${gem.stageCount}`,
                        gem.count && `×${gem.count}`,
                        ...overviewMinionLabels(gem, build.game, locale),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
        <section className="pob-panel rounded-lg p-4 space-y-3 min-w-0">
          <h2 className="text-sm font-semibold text-amber-200">
            {uiText(locale, "关键装备", "Key equipment", "關鍵裝備")}
          </h2>
          <ul className="grid sm:grid-cols-2 gap-1.5">
            {Object.entries(build.equipped)
              .filter(([, id]) => id && build.items[id])
              .map(([slot, id]) => {
                const item = build.items[id!];
                if (!item) return null;
                const display = resolveLocalizedItemDisplay(
                  item,
                  locale,
                  build.game,
                );
                return (
                  <li key={slot} className="text-xs min-w-0">
                    <button
                      type="button"
                      className="flex items-center gap-2 w-full min-w-0 rounded border border-[#252c40] bg-[#0b0e17] p-2 text-left hover:border-amber-400/60"
                      onClick={() => setActiveTab("items")}
                    >
                      <ItemIcon game={build.game} item={item} slotHint={slot as EquipmentSlotId} size="sm" decorative />
                      <span className="min-w-0">
                        <span className="block text-zinc-500 truncate">
                          {getSlotLabel(locale, slot as EquipmentSlotId)} ·{" "}
                        </span>
                        <span className={`block truncate ${RARITY_TEXT[item.rarity]}`}>
                          {display.listTitle}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
          </ul>
        </section>
      </div>
      <section className="pob-panel rounded-lg p-4 space-y-2 text-xs">
        <h2 className="text-sm font-semibold text-amber-200">
          {uiText(
            locale,
            "资源与当前方案",
            "Resources and active sets",
            "資源與目前方案",
          )}
        </h2>
        <p>
          {uiText(locale, "武器组", "Weapon set", "武器組")}{" "}
          {build.activeWeaponSet} ·{" "}
          {uiText(locale, "天赋方案", "Tree spec", "天賦方案")}:{" "}
          {formatTreeSpecTitle(build.tree.title, locale)} ·{" "}
          {uiText(locale, "装备方案", "Item set", "裝備方案")}:{" "}
          {build.itemSets?.[build.activeItemSetIndex ?? 0]
            ? formatItemSetTitle(
                build.itemSets[build.activeItemSetIndex ?? 0]!.title,
                locale,
              )
            : "—"}{" "}
          · {uiText(locale, "技能方案", "Skill set")}:{" "}
          {build.skillSets?.[build.activeSkillSetIndex ?? 0]
            ? formatSkillSetTitle(
                build.skillSets[build.activeSkillSetIndex ?? 0]!.title,
                locale,
              )
            : "—"}
        </p>
        <p>
          {uiText(locale, "未保留魔力", "Unreserved mana")}:{" "}
          {ready ? formatMetric(calc.defence.manaUnreserved) : "—"}
          {build.game === "poe2" && (
            <>
              {" "}
              · {uiText(locale, "未保留精魂", "Unreserved Spirit")}:{" "}
              {ready ? formatMetric(calc.defence.spiritUnreserved) : "—"}
            </>
          )}
        </p>
        <button
          type="button"
          className="experience-button"
          onClick={() => setActiveTab("config")}
        >
          {uiText(
            locale,
            "检查敌人与战斗配置",
            "Review enemy and combat configuration",
            "檢查敵人與戰鬥配置",
          )}
        </button>
      </section>
      <section className="pob-panel rounded-lg p-4 space-y-2">
        <h2 className="text-sm font-semibold text-amber-200">
          {uiText(
            locale,
            "诊断与计算限制",
            "Diagnostics and calculation limits",
            "診斷與計算限制",
          )}
        </h2>
        {ready &&
          diagnostics.map((diagnostic) => (
            <button
              key={diagnostic.id}
              type="button"
              className="block w-full text-left rounded border border-[#2b3145] p-3 text-xs"
              onClick={() => setActiveTab(diagnostic.actionTab ?? "calcs")}
            >
              <strong className="text-amber-200">
                {localizeText(diagnostic.title, locale)}
              </strong>
              <span className="block mt-1 text-zinc-400">
                {localizeText(diagnostic.detail, locale)}
              </span>
            </button>
          ))}
        {ready &&
          calc.warnings.map((warning, index) => (
            <p
              key={`${warning.code}-${index}`}
              className="text-xs text-amber-200"
            >
              {localizeText(warning.message, locale)}
            </p>
          ))}
        <button
          type="button"
          className="experience-button"
          onClick={() => setActiveTab("calcs")}
        >
          {uiText(
            locale,
            "查看计算来源与解析限制",
            "Review calculation sources and parser limits",
            "查看計算來源與解析限制",
          )}
        </button>
      </section>
    </div>
  );
}
