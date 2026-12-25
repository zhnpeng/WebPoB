import { useEffect, useState } from 'react';
import type { Item, Locale } from '@webpob/core';
import {
  getCraftMetaForGame, loadOfficialCraftMeta, loadOfficialItemMods, loadOfficialUniques,
  type CompactItemModEntry,
} from '@webpob/data';
import { localizeStatLine, t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../../store/useWebPobStore';
import { localizedVariantCaption, resolveLocalizedItemDisplay } from '../../utils/itemDisplayName';
import { applyUniqueVariantToItem, getUniqueVariantOptions } from '../../utils/poe2/itemVariantSwitch';
import { getItemPoe2Runes, getPoe2SocketLimits, setPoe2SocketCount } from '../../utils/poe2/poe2RuneEditor';
import {
  catalystCap, catalystCategory, catalystKey, corruptionChoices, corruptionMode, corruptionSlots,
  cultivationOptions, localizedUniqueLine, maxUniqueQuality, searchCultivatedModifiers, setCultivatedModifier,
  matchEnchant, saveUnique, setCorruptedEnchant, setCorruptionMode, setDivineRoll, uniqueRolls, type UniqueRoll,
} from '../../utils/poe2/uniqueWorkbench';

const button = 'rounded border border-orange-400/35 bg-orange-400/5 px-2 py-1 text-orange-100 hover:bg-orange-400/15 aria-pressed:border-orange-300 aria-pressed:bg-orange-400/25 disabled:opacity-40';
const field = 'pob-input w-full min-w-0 max-w-full rounded p-1.5 text-xs';
const section = 'space-y-2 border-t border-zinc-700/70 pt-3';
const group = 'flex flex-wrap items-center gap-1.5';
const modeLabels = {
  clean: 'bench.clean', corrupted: 'bench.corrupted', double: 'bench.double', sanctified: 'bench.sanctified',
} as const;

export function ItemStatusBadges({ item, locale }: { item: Item; locale: Locale }) {
  const mode = corruptionMode(item);
  if (mode === 'clean' && !item.mirrored) return null;
  return <div className={group + ' text-[11px] font-semibold'}>
    {mode !== 'clean' && <span className={'rounded border border-current px-1.5 ' + (mode === 'sanctified' ? 'text-amber-200' : 'text-rose-300')}>
      {t(locale, modeLabels[mode])}
    </span>}
    {item.mirrored && <span className="rounded border border-sky-400 px-1.5 text-sky-200">{t(locale, 'bench.mirrored')}</span>}
  </div>;
}

export function ModBadges({ entry, locale }: { entry: { text: string; isEnchant: boolean; isMutated: boolean }; locale: Locale }) {
  return <>
    {entry.isEnchant && <span className="mr-1 rounded bg-amber-900/50 px-1 text-[10px] text-amber-200">
      {t(locale, /^Allocates /i.test(entry.text) ? 'bench.oil' : 'bench.enchant')}
    </span>}
    {entry.isMutated && <span className="mr-1 rounded bg-fuchsia-900/50 px-1 text-[10px] text-fuchsia-200">{t(locale, 'bench.mutated')}</span>}
  </>;
}

export function AnointButton({ item, locale, onClick }: { item: Item; locale: Locale; onClick: () => void }) {
  return <div className={group + ' text-xs'}>
    <button type="button" className={button} disabled={item.sanctified} onClick={onClick}>{t(locale, 'bench.anoint')}</button>
    {item.sanctified && <span className="text-zinc-400">{t(locale, 'bench.locked')}</span>}
  </div>;
}

function Slider({ name, value, min = 0, max = 100, onChange }: {
  name: string; value: number; min?: number; max?: number; onChange: (n: number) => void;
}) {
  return <label className="block min-w-0 text-indigo-100">
    <span className="float-right ml-2 font-mono text-orange-200">{min === 78 ? (value / 100).toFixed(2) + '×' : Math.round(value) + '%'}</span>{name}
    <input className="block w-full min-w-0 accent-orange-400" type="range" min={min} max={max}
      value={Math.round(value)} onChange={e => onChange(e.target.valueAsNumber)} />
  </label>;
}

function enchantText(mod: CompactItemModEntry, locale: Locale) {
  const lines = locale === 'zh-CN' ? mod.sz : locale === 'zh-TW' ? mod.stw : mod.s;
  return (lines ?? mod.s.map(line => localizeStatLine(line, locale, 'poe2'))).join(' · ')
    .replace(/\[(?:[^\]|]*\|)?([^\]]+)\]/g, '$1');
}

export function UniqueWorkbenchPanel({ item, slot, onAnoint }: { item: Item; slot: string; onAnoint?: () => void }) {
  const { locale, updateItem } = useWebPobStore();
  const [search, setSearch] = useState('');
  const [cultivationSearch, setCultivationSearch] = useState('');
  const [, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    void Promise.allSettled([loadOfficialCraftMeta('poe2'), loadOfficialItemMods('poe2'), loadOfficialUniques('poe2')])
      .then(() => { if (active) refresh(v => v + 1); });
    return () => { active = false; };
  }, []);

  const variants = getUniqueVariantOptions('poe2', item);
  const rows = uniqueRolls(item);
  const cultivation = cultivationOptions(item, rows);
  const mutations = cultivation.slots.filter(slot => slot.mutated);
  const filteredCultivated = searchCultivatedModifiers(cultivation.choices, cultivationSearch);
  const mode = corruptionMode(item);
  const slots = corruptionSlots(item);
  const category = catalystCategory(item);
  const catalysts = getCraftMetaForGame('poe2')?.catalysts.filter(c => (c.targetCategory ?? 'jewellery') === category) ?? [];
  const cap = catalystCap(item);
  const choices = slots ? corruptionChoices(item) : [];
  const filtered = search ? corruptionChoices(item, search, choices) : choices;
  const enchants = rows.filter(r => r.enchant);
  const chosen = enchants.map(row => matchEnchant(row, choices));
  const { baseArtificerMax, currentSockets } = getPoe2SocketLimits(slot, item);
  const filled = getItemPoe2Runes(item).length;
  const naturalQualityCap = maxUniqueQuality(item);
  const maxQualityCap = Math.max(30, naturalQualityCap);
  const qualityPresets = [...new Set([0, Math.min(20, naturalQualityCap), naturalQualityCap, maxQualityCap])].sort((a, b) => a - b);
  const change = (patch: Partial<Item>) => updateItem(saveUnique({ ...item, ...patch }, rows));
  const quality = (value: number) => change({ quality: value, ...(value > naturalQualityCap ? { corrupted: true, sanctified: false } : {}) });
  const roll = (field: 'roll' | 'multiplier', value: number, target?: UniqueRoll) =>
    updateItem(saveUnique(item, rows.map(r => {
      if (r[field] === undefined || (target ? target !== r : r.enchant)) return r;
      return field === 'roll' ? setDivineRoll(r, value / 100) : { ...r, multiplier: value / 100 };
    })));
  const format = (row: UniqueRoll) => {
    const index = cultivation.explicit.indexOf(row);
    const mod = mutations.find(slot => slot.index <= index && index < slot.index + slot.length)?.mod;
    return localizedUniqueLine(row.text, locale, mod);
  };
  const divine = rows.filter(row => row.roll !== undefined && !row.enchant);
  const scalable = rows.filter(row => row.multiplier !== undefined);
  const blocked = baseArtificerMax > 0 && filled > baseArtificerMax;
  return <section data-testid="unique-workbench" className="pob-panel min-w-0 space-y-3 rounded-lg border-orange-400/40 p-3 text-xs [overflow-wrap:anywhere]">
    <h3 className="text-sm font-bold text-orange-300">{resolveLocalizedItemDisplay(item, locale, 'poe2').listTitle}</h3>
    {variants && <label className="block">{t(locale, 'bench.variant')}
      <select className={field} value={variants.currentVariantId ?? variants.variants[0]!.id}
        onChange={e => updateItem(applyUniqueVariantToItem('poe2', item, e.target.value))}>
        {variants.variants.map(v => <option key={v.id} value={v.id}>{localizedVariantCaption(v, locale)}</option>)}
      </select>
    </label>}
    {onAnoint && <AnointButton item={item} locale={locale} onClick={onAnoint} />}
    {category ? <div className={section}>
      <label>{t(locale, 'bench.catalyst')}
        <select className={field} value={item.catalyst ?? ''} onChange={e => change({
          catalyst: e.target.value || undefined, catalystQuality: e.target.value ? item.catalystQuality ?? 20 : undefined,
        })}>
          <option value="">{t(locale, 'bench.none')}</option>
          {catalysts.map(c => <option key={c.id} value={catalystKey(c)}>{uiText(locale, c.zh, c.en, c.zhTw)}</option>)}
        </select>
      </label>
      {item.catalyst && <Slider name={t(locale, 'bench.quality')} max={cap} value={item.catalystQuality ?? 0}
        onChange={n => change({ catalystQuality: n })} />}
    </div> : <div className={section}>
      <Slider name={t(locale, 'bench.quality')} value={item.quality} max={Math.max(maxQualityCap, item.quality)} onChange={quality} />
      <div className={group}>{qualityPresets.map(n => <button type="button" key={n} className={button}
        onClick={() => quality(n)}>{n}% {n > naturalQualityCap && t(locale, 'bench.infuser')}</button>)}</div>
    </div>}

    <div className={section}>
      <div className={group}>
        {(['clean', 'corrupted', 'double', 'sanctified'] as const).map(value =>
          <button type="button" key={value} className={button} data-testid={'unique-corruption-mode-' + value}
            aria-pressed={value === mode} disabled={blocked && filled > baseArtificerMax + (value === 'double' ? 2 : value === 'corrupted' ? 1 : 0)}
            onClick={() => updateItem(setCorruptionMode(item, value, slot, rows))}>
            {t(locale, value === 'clean' && mode !== 'clean' ? 'bench.reset' : modeLabels[value])}
          </button>)}
      </div>
      {blocked && <p className="text-amber-200">{t(locale, 'bench.removeFirst')}</p>}
      {baseArtificerMax > 0 && baseArtificerMax < 6 && !item.sanctified && <div className={group}>
        {t(locale, 'bench.extra')}
        {[0, 1, 2].filter(n => baseArtificerMax + n <= 6).map(n => <button type="button" key={n} className={button}
          aria-pressed={Math.max(0, currentSockets - baseArtificerMax) === n} disabled={baseArtificerMax + n < filled}
          onClick={() => updateItem(saveUnique(setPoe2SocketCount(item, slot, baseArtificerMax + n), rows))}>+{n}</button>)}
      </div>}
      {slots > 0 && choices.length > 0 && <>
        <input className={field} type="search" placeholder={t(locale, 'bench.search')} value={search} onChange={e => setSearch(e.target.value)} />
        {Array.from({ length: slots }, (_, index) => {
          const row = enchants[index];
          const current = chosen[index];
          return <div key={index} className="min-w-0">
            <label>{t(locale, 'bench.enchant')} {index + 1}
              <select data-testid={'unique-enchant-' + index} className={field} value={current?.id ?? (row ? 'unknown' : '')}
                disabled={index > enchants.length} onChange={e =>
                  updateItem(setCorruptedEnchant(item, rows, index, choices.find(m => m.id === e.target.value)))}>
                <option value="">{t(locale, 'bench.none')}</option>
                {row && !current && <option value="unknown" disabled>{format(row)}</option>}
                {choices.filter(m => current === m || (filtered.includes(m) && !chosen.some((other, i) => i !== index && other?.g === m.g)))
                  .map(m => <option key={m.id} value={m.id}>{enchantText(m, locale)}</option>)}
              </select>
            </label>
            {row?.roll !== undefined && <Slider name={format(row)} value={row.roll * 100} onChange={n => roll('roll', n, row)} />}
          </div>;
        })}
      </>}
    </div>
    {cultivation.slots.length > 0 && <div className={section} data-testid="unique-cultivation">
      <strong className="text-fuchsia-200">{t(locale, 'bench.cultivation')} ({mutations.length}/2)</strong>
      <p className="text-zinc-300">{t(locale, 'bench.cultivationHint')}</p>
      <input type="search" className={field} data-testid="unique-cultivation-search"
        aria-label={t(locale, 'bench.cultivationSearch')} placeholder={t(locale, 'bench.cultivationSearch')}
        value={cultivationSearch} onChange={e => setCultivationSearch(e.target.value)} />
      {cultivation.slots.map(slot => {
        const row = cultivation.explicit[slot.index]!;
        const original = cultivation.baseline[slot.baselineIndex];
        const current = slot.mod;
        return <label key={slot.index} className="block min-w-0">
          {format(original ?? row)}
          <select className={field} data-testid={'unique-cultivation-' + slot.index}
            value={current?.id ?? (slot.mutated ? 'unknown' : '')}
            disabled={item.sanctified || (!slot.mutated && mutations.length >= 2)}
            onChange={e => updateItem(setCultivatedModifier(item, rows, slot.index, e.target.value))}>
            <option value="">{t(locale, slot.mutated ? 'bench.restore' : 'bench.none')}</option>
            {slot.mutated && !current && <option value="unknown" disabled>{format(row)}</option>}
            {cultivation.choices.filter(mod => mod === current ||
              (filteredCultivated.includes(mod) && !mutations.some(other => other.mod === mod)))
              .map(mod => <option key={mod.id} value={mod.id}>{enchantText(mod, locale)}</option>)}
          </select>
        </label>;
      })}
    </div>}
    {divine.length > 0 && <div className={section}>
      <div className={group}><strong>{t(locale, 'bench.divine')}</strong>
        <button type="button" className={button} onClick={() => roll('roll', 100)}>{t(locale, 'bench.max')}</button>
        <button type="button" className={button} onClick={() => roll('roll', 50)}>{t(locale, 'bench.mid')}</button>
      </div>
      {divine.map((row, i) => <Slider key={i} name={format(row)} value={row.roll! * 100} onChange={n => roll('roll', n, row)} />)}
    </div>}
    {mode !== 'clean' && scalable.length > 0 && <div className={section}>
      <div className={group}><strong>{t(locale, 'bench.multiplier')}</strong>
        {[78, 100, 122].map(n => <button type="button" key={n} className={button}
          onClick={() => roll('multiplier', n)}>{(n / 100).toFixed(2)}×</button>)}
      </div>
      {scalable.map((row, i) => <Slider key={i} name={format(row)} min={78} max={122} value={row.multiplier! * 100}
        onChange={n => roll('multiplier', n, row)} />)}
    </div>}
  </section>;
}
