import { useEffect, useMemo, useRef, useState } from 'react';
import type { Build, Item, Locale } from '@webpob/core';
import { resolveItemEffectiveStats } from '@webpob/calc/localItem';
import { uiText } from '@webpob/i18n';
import { stripPoEMarkup } from '../utils/alliesWorkspace';
import { formatMetric } from '../utils/buildExperience';
import {
  buildComparedItemSlots, copyReferenceItemToBuild, equipReferenceItemInBuild, previewEquipReferenceItems,
  type ComparedItemSlot, type ComparedMod, type EquipDelta,
} from '../utils/compareItemsAndSkills';
import { resolveLocalizedItemDisplay } from '../utils/itemDisplayName';
import { getLocalizedPoe2RuneName } from '../utils/poe2/poe2RuneEditor';
import { getPoe1InfluenceLabel, POE1_INFLUENCES } from '../utils/rareWorkbench';
import type { ReferencePair } from '../utils/referenceComparison';

interface Props {
  current: Build;
  effectiveReference: Build;
  pair: ReferencePair | null | undefined;
  locale: Locale;
  epoch: number;
  onTransformBuild: (updater: (cur: Build) => Build) => void;
}

const button = 'rounded border border-zinc-600 px-2 py-1.5 text-xs hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50';
const positive = 'text-emerald-300', negative = 'text-rose-300', neutral = 'text-zinc-400';
const rarityColor = { UNIQUE: 'text-orange-300', RARE: 'text-yellow-200', MAGIC: 'text-blue-300', NORMAL: 'text-zinc-100' };

function itemDetails(item: Item, build: Build, locale: Locale) {
  const t = (cn: string, en: string, tw?: string) => uiText(locale, cn, en, tw);
  const { displayName, displayBase } = resolveLocalizedItemDisplay(item, locale, build.game);
  const rarity = {
    NORMAL: t('普通', 'Normal'), MAGIC: t('魔法', 'Magic'), RARE: t('稀有', 'Rare'), UNIQUE: t('传奇', 'Unique', '傳奇'),
  };
  const properties = [rarity[item.rarity], t('品质', 'Quality', '品質') + ' ' + item.quality + '%'];
  if (item.sockets || item.socketCount) properties.push(t('插槽', 'Sockets') + ' ' + (item.sockets || item.socketCount));
  if (item.jewelSocketCount) properties.push(t('珠宝插槽', 'Jewel sockets', '珠寶插槽') + ' ' + item.jewelSocketCount);
  if (item.charmSlots) properties.push(t('护符槽位', 'Charm slots', '護符欄位') + ' ' + item.charmSlots);
  if (item.runes?.length || item.filledSocketCount) {
    const runes = item.runes?.map(rune => stripPoEMarkup(getLocalizedPoe2RuneName(rune, locale)));
    properties.push(t('符文', 'Runes') + ' ' + (runes?.join(' · ') || item.filledSocketCount));
  }
  if (item.doubleCorrupted) properties.push(t('双重腐化', 'Twice corrupted', '雙重腐化'));
  else if (item.corrupted) properties.push(t('已腐化', 'Corrupted'));
  if (item.sanctified) properties.push(t('已圣化', 'Sanctified', '已聖化'));
  if (item.fractured || item.modLines?.some(line => line.fractured)) properties.push(t('破裂', 'Fractured'));
  if (item.mirrored) properties.push(t('已复制', 'Mirrored', '已複製'));
  if (item.synthesised) properties.push(t('忆境', 'Synthesised', '追憶'));
  if (item.searingExarch) properties.push(t('灼烙总督', 'Searing Exarch', '灼烙總督'));
  if (item.eaterOfWorlds) properties.push(t('灭界者', 'Eater of Worlds', '吞噬天地'));
  for (const influence of item.influences ?? []) {
    const entry = POE1_INFLUENCES.find(i => i.tag === influence.toLowerCase());
    if (entry) properties.push(getPoe1InfluenceLabel(entry.id, locale));
  }
  const { weaponStats: w, armourStats: a } = resolveItemEffectiveStats(item, build.game, { playerLevel: build.level });
  const stats: string[] = [];
  if (w) {
    const elemental = (['Fire', 'Cold', 'Lightning'] as const).reduce((sum, type) => {
      const [low, high] = w.elementalDamage?.[type] ?? [0, 0];
      return sum + (low + high) / 2;
    }, 0);
    stats.push(t('物理 DPS', 'pDPS') + ' ' + formatMetric((w.physicalMin + w.physicalMax) / 2 * w.attacksPerSecond),
      t('元素 DPS', 'eDPS') + ' ' + formatMetric(elemental * w.attacksPerSecond),
      t('攻速', 'APS') + ' ' + formatMetric(w.attacksPerSecond),
      t('暴击', 'Crit', '暴擊') + ' ' + formatMetric(w.critChance) + '%');
  }
  if (a?.armour) stats.push(t('护甲', 'AR', '護甲') + ' ' + formatMetric(a.armour));
  if (a?.evasion) stats.push(t('闪避', 'EV', '閃避') + ' ' + formatMetric(a.evasion));
  if (a?.energyShield) stats.push(t('护盾', 'ES', '護盾') + ' ' + formatMetric(a.energyShield));
  if (a?.blockChance) stats.push(t('格挡', 'Block', '格擋') + ' ' + formatMetric(a.blockChance) + '%');
  if (item.spiritBase) stats.push(t('精魂', 'Spirit') + ' ' + formatMetric(item.spiritBase));
  return { name: stripPoEMarkup(displayName || displayBase), base: stripPoEMarkup(displayBase),
    properties: properties.join(' · '), stats: stats.join(' · ') };
}

function ItemSide({ item, build, locale, active, reference, mods, expanded }: {
  item?: Item; build: Build; locale: Locale; active?: boolean; reference?: boolean; mods: ComparedMod[]; expanded: boolean;
}) {
  const details = useMemo(() => item && itemDetails(item, build, locale), [item, build, locale]);
  const signs = { exclusive: reference ? '+' : '-', higher: '>', lower: '<', equal: '=' };
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-zinc-400">
        {reference ? uiText(locale, '参考', 'Reference', '參考') : uiText(locale, '当前', 'Current', '目前')}
        {active !== undefined && <span className={active ? positive : neutral}>
          {active ? uiText(locale, '已启用', 'Active', '已啟用') : uiText(locale, '未启用', 'Inactive', '未啟用')}
        </span>}
      </div>
      {item && details ? <>
        <div className={'font-semibold ' + rarityColor[item.rarity]}>{details.name}</div>
        {details.base !== details.name && <div>{details.base}</div>}
        <div className="text-zinc-400">{details.properties}</div>
        {details.stats && <div className="text-sky-200">{details.stats}</div>}
        {expanded && mods.length > 0 && <ul className="space-y-1 border-t border-white/10 pt-2">
          {mods.map(({ status, text }, index) => {
            const sign = signs[status];
            const tone = sign === '=' ? neutral : sign === '+' || sign === '>' ? positive : negative;
            return <li key={index} className={'flex gap-2 ' + tone}>
              <span className="font-mono font-bold">{sign}</span><span className="min-w-0">{text}</span>
            </li>;
          })}
        </ul>}
      </> : <div className="italic text-zinc-500">{uiText(locale, '空', 'Empty')}</div>}
    </>
  );
}

function DeltaBadges({ delta, locale }: { delta: EquipDelta; locale: Locale }) {
  function badge(name: string, value: number, pct?: number | null) {
    return <span className={'rounded bg-white/5 px-1.5 py-1 ' + (value > 0 ? positive : value < 0 ? negative : neutral)}>
      {value > 0 ? '+' : ''}{formatMetric(value)} {name}
      {pct != null && ' (' + (pct > 0 ? '+' : '') + pct.toFixed(1) + '%)'}
    </span>;
  }
  return <div className="flex flex-wrap gap-1 font-mono">
    {badge('DPS', delta.dpsDelta, delta.dpsPct)}
    {badge('EHP', delta.ehpDelta, delta.ehpPct)}
    {badge(uiText(locale, '生命', 'Life'), delta.lifeDelta)}
    {badge(uiText(locale, '护盾', 'ES', '護盾'), delta.esDelta)}
  </div>;
}

export function CompareItemsView({ current, effectiveReference: reference, pair, epoch, locale, onTransformBuild }: Props) {
  const t = (cn: string, en: string, tw?: string) => uiText(locale, cn, en, tw);
  const [diffOnly, setDiffOnly] = useState(true);
  const [expanded, setExpanded] = useState(true);
  const rows = useMemo(() => buildComparedItemSlots(current, reference, locale), [current, reference, locale, epoch]);
  const visible = diffOnly ? rows.filter(row => row.different) : rows;
  const candidates = rows.filter(row => row.referenceItem && row.equip.ok);
  const request = useRef<AbortController | null>(null);
  const baseline = pair?.current;
  const [pub, setPub] = useState<{
    rows: typeof rows;
    baseline: typeof baseline;
    deltas: Record<string, EquipDelta>;
    busy: boolean;
    failed: boolean;
  } | null>(null);
  const activePub = pub && pub.rows === rows && pub.baseline === baseline ? pub : null;
  const busy = !!activePub?.busy;
  useEffect(() => {
    setPub(null);
    return () => request.current?.abort();
  }, [rows, baseline]);

  async function preview(targets: ComparedItemSlot[]) {
    if (!baseline) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const retained = { ...activePub?.deltas };
    for (const { key } of targets) delete retained[key];
    setPub({ rows, baseline, deltas: retained, busy: true, failed: false });
    try {
      const next = await previewEquipReferenceItems(current, baseline, reference.game, targets, locale, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setPub({ rows, baseline, deltas: { ...retained, ...next }, busy: false, failed: targets.some(row => !next[row.key]) });
    } catch {
      if (!controller.signal.aborted) setPub({ rows, baseline, deltas: retained, busy: false, failed: true });
    }
  }

  function apply(row: ComparedItemSlot, equip: boolean) {
    const item = row.referenceItem;
    if (!item) return;
    onTransformBuild(cur => {
      const result = equip ? equipReferenceItemInBuild(cur, reference.game, row.target, item, locale)
        : copyReferenceItemToBuild(cur, reference.game, item, locale);
      return result.ok ? result.nextBuild : cur;
    });
  }

  const copyLabel = t('复制进装备库', 'Copy', '複製進裝備庫');
  const previewLabel = t('测算换装收益', 'Preview', '測算換裝收益');
  const equipLabel = t('试穿并装备', 'Equip', '試穿並裝備');
  return <div data-testid="compare-items-view" className="min-w-0 space-y-3 text-xs [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-1.5">
        <input data-testid="compare-items-diff-only" type="checkbox" checked={diffOnly}
          onChange={e => setDiffOnly(e.target.checked)} />
        {t('仅显示差异槽位', 'Differences only', '僅顯示差異欄位')}
      </label>
      <button type="button" data-testid="compare-items-mode-toggle" className={button} onClick={() => setExpanded(!expanded)}>
        {expanded ? t('紧凑模式', 'Compact', '精簡模式') : t('展开词缀', 'Expand modifiers', '展開詞綴')}
      </button>
      <button type="button" data-testid="compare-items-preview-all" className={button}
        disabled={!baseline || !candidates.length || busy} onClick={() => void preview(candidates)}>
        {busy ? t('测算中…', 'Calculating…', '測算中…') : t('一键测算换装收益', 'Preview All Equip Deltas', '一鍵測算換裝收益')}
      </button>
    </div>
    {activePub?.failed && <p role="status" className="text-amber-300">
      {t('部分换装结果无法验证，请重试。', 'Some previews could not be verified. Please retry.', '部分換裝結果無法驗證，請重試。')}
    </p>}
    {!visible.length && <p className={neutral}>{t('没有装备差异', 'No equipment differences', '沒有裝備差異')}</p>}
    {visible.map(row => {
      const reason = row.equip.ok ? undefined : row.equip.reason;
      const delta = activePub?.deltas[row.key];
      const copyDisabled = current.game !== reference.game;
      return <section key={row.key} className="min-w-0 rounded border border-[#343a50] bg-black/10">
        <h4 className="bg-white/5 px-3 py-1.5 font-semibold text-zinc-200">{row.label}</h4>
        <div className="grid min-w-0 grid-cols-1 gap-3 p-3 lg:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <ItemSide build={current} locale={locale} item={row.currentItem} active={row.currentFlaskActive}
              mods={row.mods.current} expanded={expanded} />
          </div>
          <div className="min-w-0 space-y-1.5">
            <ItemSide build={reference} locale={locale} item={row.referenceItem} active={row.referenceFlaskActive}
              mods={row.mods.reference} expanded={expanded} reference />
            {row.referenceItem && <>
              {delta && <DeltaBadges delta={delta} locale={locale} />}
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" className={button} data-testid={'compare-item-copy-' + row.key}
                  aria-label={copyLabel + ': ' + row.label}
                  disabled={copyDisabled} title={copyDisabled ? reason : undefined} onClick={() => apply(row, false)}>
                  {copyLabel}
                </button>
                <button type="button" className={button} data-testid={'compare-item-preview-' + row.key}
                  aria-label={previewLabel + ': ' + row.label}
                  disabled={!baseline || busy || !row.equip.ok} title={reason} onClick={() => void preview([row])}>
                  {previewLabel}
                </button>
                <button type="button" className={button + ' text-emerald-200'} data-testid={'compare-item-equip-' + row.key}
                  aria-label={equipLabel + ': ' + row.label}
                  disabled={!row.equip.ok} title={reason} onClick={() => apply(row, true)}>
                  {equipLabel}
                </button>
              </div>
              {reason && <p className="text-amber-300">{reason}</p>}
            </>}
          </div>
        </div>
      </section>;
    })}
  </div>;
}
