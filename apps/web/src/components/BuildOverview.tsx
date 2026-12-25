import { useEffect, useMemo, useRef } from "react";
import {
  Activity,
  ArrowUpRight,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  Compass,
  Download,
  Droplets,
  Gem,
  GitCompare,
  Heart,
  Layers,
  Shield,
  ShieldHalf,
  Shirt,
  Sparkles,
  Swords,
} from "lucide-react";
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
import type { Build, EquipmentSlotId, GameId, GemInstance, ItemRarity, Locale } from "@webpob/core";
import {
  getCachedArtImage,
  getCachedCircularMedallionCanvas,
  loadAscendancyArtManifest,
  resolvePoe1SpriteRect,
  resolvePoe2PortraitFile,
} from "../utils/ascendancyArt";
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
} from "../utils/buildExperience";
import { resolveLocalizedItemDisplay } from "../utils/itemDisplayName";
import { localizePoe2SpectreSkillName, resolveDisplayedPoe2SpectreSkillIndex } from "../utils/poe2/poe2SpectrePicker";
import { useBuildInspector } from "./BuildInspector";
import { GemIcon } from "./GemIcon";
import { ItemIcon } from "./ItemIcon";

const RARITY_TEXT: Record<ItemRarity, string> = {
  NORMAL: "text-zinc-200",
  MAGIC: "text-blue-300",
  RARE: "text-yellow-200",
  UNIQUE: "text-orange-400",
};

const METRIC_STYLE = {
  dps: { icon: Swords, tone: "text-[var(--pob-gold)]" },
  life: { icon: Heart, tone: "text-rose-300" },
  energyShield: { icon: Shield, tone: "text-cyan-300" },
  ehp: { icon: Activity, tone: "text-emerald-300" },
  mana: { icon: Droplets, tone: "text-blue-300" },
  spirit: { icon: Sparkles, tone: "text-violet-300" },
  armour: { icon: ShieldHalf, tone: "text-slate-300" },
} as const;

function CharacterPortrait({ game, classId, ascendancyId }: Pick<Build, "game" | "classId" | "ascendancyId">) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current;
    const context = target?.getContext("2d");
    if (!target || !context) return;
    let active = true;
    context.clearRect(0, 0, target.width, target.height);
    void loadAscendancyArtManifest().then((manifest) => {
      if (!active || !manifest) return;
      const sprite = game === "poe1" ? resolvePoe1SpriteRect(manifest, ascendancyId) : null;
      const file = game === "poe2"
        ? resolvePoe2PortraitFile(manifest, ascendancyId, classId)
        : sprite && manifest.poe1.sheet;
      if (!file) return;
      const draw = () => {
        if (!active) return;
        const image = getCachedArtImage(`/data/${file}`, draw);
        if (!image) return;
        const portrait = getCachedCircularMedallionCanvas(image, target.width, sprite ?? undefined);
        if (portrait) context.drawImage(portrait, 0, 0);
      };
      draw();
    });
    return () => { active = false; };
  }, [game, classId, ascendancyId]);

  return (
    <div aria-hidden="true" className="pob-overview-medallion relative grid size-16 shrink-0 place-items-center rounded-full text-[var(--pob-gold)] sm:size-20">
      <Compass size={30} strokeWidth={1.2} />
      <canvas ref={canvas} width={192} height={192} className="absolute inset-0 size-full rounded-full brightness-125" />
      <span className="absolute -bottom-1 size-2 rotate-45 border border-[var(--lit)] bg-[var(--accent)]" />
    </div>
  );
}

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
  const metrics: Array<keyof typeof METRIC_STYLE> = [
    "dps",
    "life",
    "energyShield",
    "ehp",
    "mana",
    build.game === "poe2" ? "spirit" : "armour",
  ];
  const matched =
    tree.isOfficialFull &&
    tree.version.replace(/[.-]/g, "_") === build.tree.treeVersion.replace(/[.-]/g, "_");
  const equipped = Object.entries(build.equipped).flatMap(([slot, id]) => {
    const item = id && build.items[id];
    return item ? [{ slot, item }] : [];
  });
  const inspectLabel = uiText(locale, "查看来源", "Inspect sources", "查看來源");

  return (
    <div data-testid="build-overview" className="experience-page @container mx-auto max-w-[1600px] space-y-4">
      <header className="pob-overview-hero">
        <div className="relative flex flex-col gap-4 p-4 sm:p-6 @3xl:flex-row @3xl:items-center @3xl:justify-between">
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-0 h-80 -translate-y-1/2 text-[var(--pob-gold)] opacity-[0.13]"
            viewBox="0 0 400 400"
            fill="none"
            stroke="currentColor"
          >
            <circle cx="200" cy="200" r="186" />
            <circle cx="200" cy="200" r="176" strokeWidth="6" strokeDasharray="1 6" />
            <circle cx="200" cy="200" r="132" />
            <path d="M200 14 386 200 200 386 14 200Z M68 68H332V332H68Z" />
          </svg>
          <div className="relative flex min-w-0 items-center gap-4 pl-1 sm:gap-5">
            <CharacterPortrait game={build.game} classId={build.classId} ascendancyId={build.ascendancyId} />
            <div className="min-w-0">
              <p className="text-[11px] font-medium tracking-widest text-[var(--pob-gold)]">
                {t(locale, build.game === "poe1" ? "game.poe1" : "game.poe2")} ·{" "}
                {uiText(locale, "构筑总览", "Build overview", "流派總覽")}
              </p>
              <h1 className="my-1 text-xl leading-tight font-semibold text-[var(--lit)] break-words sm:text-2xl">
                {formatDefaultBuildName(build.name, build.classId, build.game, locale)}
              </h1>
              <p className="text-sm text-zinc-300">
                <span className="font-medium text-[var(--pob-gold)] tabular-nums">Lv.{build.level}</span> ·{" "}
                {ascendancy
                  ? localizeText(ascendancy.name, locale)
                  : character
                    ? localizeText(character.name, locale)
                    : build.classId}
                {secondary && (
                  <span className="text-xs">
                    {" "}· {uiText(locale, "次级升华", "Secondary ascendancy", "次級昇華")}:{" "}
                    {locale === "zh-TW" ? secondary.nameZhTw : localizeText(secondary.name, locale)}
                  </span>
                )}
              </p>
            </div>
          </div>
          <div className="relative flex flex-wrap gap-2 @3xl:shrink-0">
            <button
              type="button"
              data-testid="overview-import-btn"
              className="pob-primary inline-flex min-h-9 flex-auto items-center justify-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
              onClick={openImportTab}
            >
              <Download size={14} aria-hidden="true" />
              {uiText(locale, "导入 PoB / poe.ninja", "Import PoB / poe.ninja", "匯入 PoB / poe.ninja")}
            </button>
            <button
              type="button"
              className="experience-button flex-auto"
              onClick={() => setActiveTab("compare")}
            >
              <GitCompare size={14} aria-hidden="true" />
              {uiText(locale, "对比参考构筑", "Compare reference", "對比參考流派")}
            </button>
          </div>
        </div>
        <p
          className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/5 bg-black/20 px-4 py-2 text-[11px] text-[var(--pob-muted)] sm:px-6"
          data-testid="overview-version"
        >
          <span>
            {uiText(locale, "请求天赋版本", "Requested tree", "請求天賦版本")}: {build.tree.treeVersion || "—"}
          </span>
          <span>
            {uiText(locale, "已解析版本", "Resolved tree", "已解析版本")}: {tree.version}
          </span>
          {matched ? (
            <span className="inline-flex items-center gap-1 text-emerald-300">
              <CircleCheck size={13} aria-hidden="true" />
              {uiText(locale, "版本匹配", "Version matched")}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-amber-200">
              <CircleHelp size={13} aria-hidden="true" />
              {uiText(locale, "数据或版本待核对", "Data or version needs review", "資料或版本待核對")}
            </span>
          )}
          <span className="ml-auto tabular-nums">WebPoB {__APP_VERSION__}</span>
        </p>
      </header>

      <section aria-label={uiText(locale, "核心指标", "Key metrics", "核心指標")}>
        <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-3 @min-[62rem]:grid-cols-6">
          {metrics.map((metric) => {
            const { icon: Icon, tone } = METRIC_STYLE[metric];
            const value = ready ? formatMetric(metricValue(calc, metric)) : "—";
            return (
              <button
                key={metric}
                type="button"
                data-testid={`overview-metric-${metric}`}
                title={inspectLabel}
                className="pob-panel pob-overview-metric group flex min-w-0 cursor-pointer flex-col justify-between gap-2 p-3.5 text-left"
                onClick={() => inspect(metric)}
              >
                <span className="flex w-full items-center gap-1.5 text-xs text-[var(--pob-muted)]">
                  <Icon size={15} className={`shrink-0 ${tone}`} aria-hidden="true" />
                  <span className="truncate">{metricLabel(metric, locale)}</span>
                  <ArrowUpRight size={13} className="ml-auto shrink-0 text-slate-500 group-hover:text-[var(--pob-gold)]" aria-hidden="true" />
                </span>
                <strong className={`block max-w-full font-semibold tabular-nums ${value.length > 11 ? "text-base" : "text-xl"}`}>
                  {value}
                </strong>
                <span className="text-[10px] text-zinc-500">{inspectLabel}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-[var(--pob-muted)]" role="status">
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
      </section>

      <div className="grid gap-4 lg:grid-cols-2 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section className="pob-panel min-w-0 space-y-3 p-4">
          <h2 className="flex items-center gap-2 border-b border-[var(--pob-line)] pb-2.5 text-sm font-semibold text-[var(--lit)]">
            <Gem size={15} className="text-[var(--pob-gold)]" aria-hidden="true" />
            {uiText(locale, "主技能与链接", "Main skill and links", "主技能與連結")}
          </h2>
          <button
            type="button"
            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-[var(--hair)] bg-[var(--glaze)] px-3 py-2 text-left text-xs font-medium text-[var(--pob-gold)] hover:bg-[var(--fade)] transition-colors"
            onClick={() => setActiveTab("skills")}
          >
            <span className="min-w-0 truncate">
              {main
                ? formatSkillGroupLabel(main.label, mainIdx + 1, locale, { game: build.game, group: main })
                : uiText(locale, "选择主技能", "Select main skill", "選擇主技能")}
            </span>
            <ChevronRight size={15} className="shrink-0" aria-hidden="true" />
          </button>
          <ul className="divide-y divide-[var(--pob-line)]/70">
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
                  className={`flex items-center gap-3 py-2 text-xs ${gem.enabled ? "" : "opacity-50"}`}
                >
                  <span
                    data-gem-slot={definition?.id ?? gem.gemId}
                    data-gem-game={build.game}
                    aria-hidden="true"
                    className="shrink-0 inline-flex"
                  >
                    <GemIcon game={build.game} gemId={definition?.id ?? gem.gemId} color={definition?.color} name={name} decorative size={32} shape="circle" />
                  </span>
                  <span className="min-w-0 break-words">
                    <span className="font-medium text-[var(--pob-ink)]">{name}</span>
                    <span className="ml-2 inline-block text-[11px] text-[var(--pob-muted)] tabular-nums">
                      Lv.{gem.level} · Q{gem.quality}%
                      {!gem.enabled && ` · ${uiText(locale, "停用", "Disabled")}`}
                    </span>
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

        <section className="pob-panel min-w-0 space-y-3 p-4">
          <h2 className="flex items-center gap-2 border-b border-[var(--pob-line)] pb-2.5 text-sm font-semibold text-[var(--lit)]">
            <Shirt size={15} className="text-[var(--pob-gold)]" aria-hidden="true" />
            {uiText(locale, "关键装备", "Key equipment", "關鍵裝備")}
          </h2>
          {!equipped.length && (
            <button type="button" className="experience-button" onClick={() => setActiveTab("items")}>
              {uiText(locale, "选择装备", "Select equipment", "選擇裝備")}
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          )}
          <ul className="grid sm:grid-cols-2 gap-1.5">
            {equipped.map(({ slot, item }) => {
              const display = resolveLocalizedItemDisplay(
                item,
                locale,
                build.game,
              );
              return (
                <li key={slot} className="text-xs min-w-0">
                  <button
                    type="button"
                    title={display.listTitle}
                    className="flex items-center gap-2.5 w-full min-w-0 rounded-md border border-[var(--pob-line)]/80 bg-[var(--pob-base)]/80 p-2 text-left transition-colors hover:border-[var(--hair)] hover:bg-[var(--pob-raised)] cursor-pointer"
                    onClick={() => setActiveTab("items")}
                  >
                    <ItemIcon game={build.game} item={item} slotHint={slot as EquipmentSlotId} size="sm" decorative />
                    <span className="min-w-0">
                      <span className="block text-[11px] text-[var(--pob-muted)] truncate">
                        {getSlotLabel(locale, slot as EquipmentSlotId)}
                      </span>
                      <span className={`font-medium block truncate ${RARITY_TEXT[item.rarity]}`}>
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

      <section className="pob-panel space-y-3 p-4 text-xs">
        <h2 className="flex items-center gap-2 border-b border-[var(--pob-line)] pb-2.5 text-sm font-semibold text-[var(--lit)]">
          <Layers size={15} className="text-[var(--pob-gold)]" aria-hidden="true" />
          {uiText(locale, "资源与当前方案", "Resources and active sets", "資源與目前方案")}
        </h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none">
          <div>
            <dt className="mb-1 text-[var(--pob-muted)]">{uiText(locale, "武器组", "Weapon set", "武器組")}</dt>
            <dd className="font-medium tabular-nums">{build.activeWeaponSet}</dd>
          </div>
          <div>
            <dt className="mb-1 text-[var(--pob-muted)]">{uiText(locale, "天赋方案", "Tree spec", "天賦方案")}</dt>
            <dd className="font-medium">{formatTreeSpecTitle(build.tree.title, locale)}</dd>
          </div>
          <div>
            <dt className="mb-1 text-[var(--pob-muted)]">{uiText(locale, "装备方案", "Item set", "裝備方案")}</dt>
            <dd className="font-medium">
              {build.itemSets?.[build.activeItemSetIndex ?? 0]
                ? formatItemSetTitle(build.itemSets[build.activeItemSetIndex ?? 0]!.title, locale)
                : "—"}
            </dd>
          </div>
          <div>
            <dt className="mb-1 text-[var(--pob-muted)]">{uiText(locale, "技能方案", "Skill set")}</dt>
            <dd className="font-medium">
              {build.skillSets?.[build.activeSkillSetIndex ?? 0]
                ? formatSkillSetTitle(build.skillSets[build.activeSkillSetIndex ?? 0]!.title, locale)
                : "—"}
            </dd>
          </div>
          <div>
            <dt className="mb-1 text-[var(--pob-muted)]">{uiText(locale, "未保留魔力", "Unreserved mana")}</dt>
            <dd className="font-medium text-blue-300 tabular-nums">
              {ready ? formatMetric(calc.defence.manaUnreserved) : "—"}
            </dd>
          </div>
          {build.game === "poe2" && (
            <div>
              <dt className="mb-1 text-[var(--pob-muted)]">{uiText(locale, "未保留精魂", "Unreserved Spirit")}</dt>
              <dd className="font-medium text-amber-200 tabular-nums">
                {ready ? formatMetric(calc.defence.spiritUnreserved) : "—"}
              </dd>
            </div>
          )}
        </dl>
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

      <section className="pob-panel space-y-2.5 p-4">
        <h2 className="text-sm font-semibold text-[var(--lit)]">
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
              className="block w-full text-left rounded-md border border-[var(--pob-line)] bg-[var(--pob-base)]/75 hover:border-[var(--hair)] hover:bg-[var(--pob-raised)] transition-colors p-3 text-xs cursor-pointer"
              onClick={() => setActiveTab(diagnostic.actionTab ?? "calcs")}
            >
              <strong className="text-[var(--pob-gold)]">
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
