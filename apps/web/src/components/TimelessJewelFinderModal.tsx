import { useEffect, useMemo, useRef, useState } from 'react';
import type { Build, Item } from '@webpob/core';
import { getTreeForGame, loadOfficialTimelessJewels, loadTimelessLutBuffer } from '@webpob/data';
import { buildTimelessJewelItemText, buildTimelessTradeQueryJson, getPopularTimelessModPresets,
  listSearchableTimelessMods, listTimelessFinderJewels, listTimelessJewelSockets,
  resolveTimelessJewelLutFiles, listMilitantFaithDevotionMods, listZorathAscendancyNotables,
  type TimelessFinderJewelId, type TimelessFinderSocket } from '@webpob/calc';
import { parseItemText } from '@webpob/codec';
import { t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { searchTimelessJewelsInWorker } from '../workers/calcWorkerClient';
import type { TimelessLiveMatch } from '../workers/calc.worker';

export function equipTimelessFinderItem(build: Build, socketNodeId: number, item: Item): Build {
  const tree = { ...build.tree, allocatedNodeIds: [...new Set([...build.tree.allocatedNodeIds, socketNodeId])],
    socketedJewels: { ...build.tree.socketedJewels, [socketNodeId]: item.id } };
  return { ...build, tree, items: { ...build.items, [item.id]: item },
    ...(build.treeSpecs?.length ? { treeSpecs: build.treeSpecs.map((spec, index) => index === (build.activeTreeSpecIndex ?? 0) ? tree : spec) } : {}) };
}

export function chooseTimelessFinderSocket(sockets: readonly TimelessFinderSocket[], requested?: number) {
  const selected = sockets.find(entry => entry.nodeId === requested) ?? [...sockets].sort((a, b) =>
    Number(b.allocated) - Number(a.allocated) || b.allocatedNotableCount - a.allocatedNotableCount)[0];
  return selected ? { socketNodeId: selected.nodeId, scope: selected.allocatedNotableCount > 0 ? 'allocated' as const : 'all_in_radius' as const } : null;
}

export function TimelessJewelFinderModal({ socketNodeId, onClose }: { socketNodeId?: number; onClose: () => void }) {
  const { build, locale, transformBuild } = useWebPobStore();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [jewelKey, setJewelKey] = useState<TimelessFinderJewelId>('lethalPride');
  const [socket, setSocket] = useState(socketNodeId ?? 0);
  const [conqueror, setConqueror] = useState('');
  const [devotionVariant1, setDevotionVariant1] = useState(1);
  const [devotionVariant2, setDevotionVariant2] = useState(1);
  const [requiredAscendancy, setRequiredAscendancy] = useState('');
  const [scope, setScope] = useState<'allocated' | 'all_in_radius'>('allocated');
  const [desired, setDesired] = useState<Array<{ modId: number; weight: number; minCount: number }>>([]);
  const [filter, setFilter] = useState('');
  const [minimum, setMinimum] = useState(0);
  const [exactSeed, setExactSeed] = useState('');
  const [rows, setRows] = useState<TimelessLiveMatch[]>([]);
  const [realm, setRealm] = useState<'intl' | 'tencent'>(locale === 'zh-CN' ? 'tencent' : 'intl');
  const [notice, setNotice] = useState('');
  const generation = useRef(0);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  useEffect(() => {
    let alive = true;
    void loadOfficialTimelessJewels('poe1', '/data').then(data => {
      if (!data) throw new Error('metadata');
      if (alive) setReady(true);
    }).catch(() => { if (alive) setError(true); });
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'Tab') {
        const controls = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary') ?? [])
          .filter(element => element.getClientRects().length > 0);
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', key);
    return () => { alive = false; generation.current++; document.removeEventListener('keydown', key); previous?.focus(); };
  }, [onClose]);
  const jewels = useMemo(() => ready ? listTimelessFinderJewels(locale) : [], [ready, locale]);
  const jewel = jewels.find(jewel => jewel.id === jewelKey);
  const sockets = useMemo(() => {
    if (!ready) return [];
    const tree = getTreeForGame('poe1', build.tree.treeVersion);
    return listTimelessJewelSockets(tree, new Set(build.tree.allocatedNodeIds), build.tree.socketedJewels, locale)
      .filter(entry => resolveTimelessJewelLutFiles({ jewelKey, socketNodeId: entry.nodeId, tree,
        classId: build.classId, allocatedNodeIds: build.tree.allocatedNodeIds }).length > 0);
  }, [ready, build.tree, build.classId, jewelKey, locale]);
  useEffect(() => {
    if (!sockets.length) return;
    const selected = chooseTimelessFinderSocket(sockets, socket)!;
    setSocket(selected.socketNodeId);
    setScope(selected.scope);
  }, [sockets, socket]);
  const selectedConqueror = jewel?.conquerors.find(entry => entry.id === conqueror) ?? jewel?.conquerors[0];
  const mods = useMemo(() => jewel?.supportsSeedSearch ? listSearchableTimelessMods(jewelKey, locale) : [], [jewel, jewelKey, locale]);
  const presets = jewel?.supportsSeedSearch ? getPopularTimelessModPresets(jewelKey, locale) : [];
  const devotionMods = useMemo(() => ready ? listMilitantFaithDevotionMods(locale) : [], [ready, locale]);
  const ascendancyNotables = useMemo(() => ready ? listZorathAscendancyNotables(locale) : [], [ready, locale]);
  const invalidate = () => { generation.current++; setBusy(false); setRows([]); setNotice(''); };
  async function search(nextDesired = desired) {
    if (!jewel?.supportsSeedSearch || !sockets.some(entry => entry.nodeId === socket)) return;
    const ticket = ++generation.current;
    setBusy(true); setError(false); setRows([]);
    try {
      const items = await searchTimelessJewelsInWorker(build, { socketNodeId: socket, jewelKey, conqueror: conqueror === 'any' ? 'any' : selectedConqueror?.id,
        devotionVariant1, devotionVariant2, ...(requiredAscendancy ? { requiredAscendancyNotableId: requiredAscendancy } : {}),
        scope, desiredMods: nextDesired, minTotalWeight: minimum, ...(exactSeed ? { exactSeed: Number(exactSeed) } : {}), limit: 30 }, locale);
      if (generation.current === ticket) setRows(items);
    } catch { if (generation.current === ticket) setError(true); }
    finally { if (generation.current === ticket) setBusy(false); }
  }
  function addMod(modId: number, run = false) {
    const next = desired.some(mod => mod.modId === modId) ? desired : [...desired, { modId, weight: 1, minCount: 1 }];
    invalidate(); setDesired(next);
    if (run) void search(next);
  }
  const itemParams = (seed: number) => ({ jewelKey, seed, conqueror: selectedConqueror!.id,
    ...(jewelKey === 'militantFaith' ? { devotionVariant1, devotionVariant2 } : {}) });
  async function equip(seed: number) {
    try {
      const files = resolveTimelessJewelLutFiles({ jewelKey, socketNodeId: socket, tree: getTreeForGame('poe1', build.tree.treeVersion),
        classId: build.classId, allocatedNodeIds: [...new Set([...build.tree.allocatedNodeIds, socket])] });
      if (!files.length || (await Promise.all(files.map(file => loadTimelessLutBuffer(file, '/data')))).some(buffer => !buffer)) throw new Error('LUT');
      const item = parseItemText(buildTimelessJewelItemText(itemParams(seed)), `timeless-${crypto.randomUUID()}`, 'poe1');
      if (!item) throw new Error('item');
      transformBuild(current => equipTimelessFinderItem(current, socket, item));
      setNotice(t(locale, 'timeless.equipped'));
    } catch { setError(true); }
  }
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setNotice(uiText(locale, '已复制', 'Copied', '已複製')); }
    catch { setError(true); }
  }
  function trade(seeds: number[], open: boolean) {
    try {
      const query = buildTimelessTradeQueryJson({ jewelKey, seeds, realm, conqueror: conqueror === 'any' ? 'any' : selectedConqueror?.id,
        ...(jewelKey === 'militantFaith' ? { devotionVariantIds: [devotionVariant1, devotionVariant2].filter(id => id !== 1) } : {}) });
      if (open) window.open(`${query.tradeBaseUrl}/Standard?q=${encodeURIComponent(query.queryJson)}`, '_blank', 'noopener,noreferrer');
      else void copy(query.queryJson);
    } catch { setError(true); }
  }
  const inputClass = 'pob-input min-w-0 max-w-full rounded px-2 py-1.5 text-xs';
  const buttonClass = 'max-w-full break-words rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-200 disabled:opacity-50';
  const actions = (seed: number) => <div className="flex min-w-0 flex-wrap gap-2">
    <button type="button" data-testid="timeless-equip-btn" className={buttonClass} disabled={!socket} onClick={() => void equip(seed)}>{t(locale, 'timeless.equip')}</button>
    <button type="button" className={buttonClass} onClick={() => { try { void copy(buildTimelessJewelItemText(itemParams(seed))); } catch { setError(true); } }}>{t(locale, 'timeless.copyItem')}</button>
    <button type="button" className={buttonClass} onClick={() => trade([seed], false)}>{t(locale, 'timeless.copyQuery')}</button>
    <button type="button" className={buttonClass} onClick={() => trade([seed], true)}>{t(locale, 'timeless.openTrade')}</button>
  </div>;
  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-2 sm:p-5" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="timeless-finder-title" data-testid="timeless-finder-modal"
      className="max-h-[95dvh] w-full min-w-0 max-w-4xl overflow-y-auto rounded-xl border border-[#343b54] bg-[#0e121c] p-3 text-zinc-200 shadow-2xl sm:p-5">
      <div className="mb-4 flex min-w-0 items-start justify-between gap-2"><h2 id="timeless-finder-title" className="min-w-0 break-words font-bold text-amber-200">{t(locale, 'timeless.title')}</h2>
        <button ref={closeRef} type="button" onClick={onClose} aria-label={uiText(locale, '关闭', 'Close', '關閉')} className={buttonClass}>×</button></div>
      {!ready && !error && <p role="status">{t(locale, 'timeless.loading')}</p>}
      {error && <p role="alert" className="break-words text-rose-300">{t(locale, 'timeless.loadError')}</p>}
      {notice && <p role="status" className="mb-2 text-emerald-300">{notice}</p>}
      {ready && jewel && <div className="min-w-0 space-y-4">
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1 text-xs">{t(locale, 'timeless.socket')}<select data-testid="timeless-socket-select" className={inputClass} value={socket} onChange={event => { invalidate(); setSocket(Number(event.target.value)); }}>
            {sockets.map(entry => <option key={entry.nodeId} value={entry.nodeId}>{entry.label}</option>)}</select></label>
          <label className="grid min-w-0 gap-1 text-xs">{t(locale, 'timeless.jewel')}<select data-testid="timeless-jewel-select" className={inputClass} value={jewelKey} onChange={event => { invalidate(); setJewelKey(event.target.value as TimelessFinderJewelId); setDesired([]); setExactSeed(''); setConqueror(''); setRequiredAscendancy(''); setFilter(''); }}>
            <optgroup label={uiText(locale, '经典军团 / 卡尔古', 'Classic Legion / Kalguur', '經典軍團 / 卡爾古')}>{jewels.filter(entry => ['gloriousVanity', 'lethalPride', 'brutalRestraint', 'militantFaith', 'elegantHubris', 'heroicTragedy'].includes(entry.id)).map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</optgroup>
            <optgroup label={uiText(locale, '深渊永恒珠宝', 'Abyssal Timeless Jewels', '深淵永恆珠寶')}>{jewels.filter(entry => !['gloriousVanity', 'lethalPride', 'brutalRestraint', 'militantFaith', 'elegantHubris', 'heroicTragedy'].includes(entry.id)).map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</optgroup></select></label>
          <label className="grid min-w-0 gap-1 text-xs">{t(locale, 'timeless.conqueror')}<select data-testid="timeless-conqueror-select" className={inputClass} value={conqueror === 'any' ? 'any' : selectedConqueror?.id ?? ''} onChange={event => { invalidate(); setConqueror(event.target.value); }}>
            {jewel.conquerors.length > 1 && <option value="any">{t(locale, 'timeless.anyConqueror')}</option>}
            {jewel.conquerors.map(entry => <option key={entry.id} value={entry.id}>{entry.name}{jewelKey !== 'reclaimedMalevolence' ? ` · ${entry.keystoneName}` : ''}</option>)}</select></label>
          <label className="grid min-w-0 gap-1 text-xs">{t(locale, 'timeless.tradeRealm')}<select className={inputClass} value={realm} onChange={event => setRealm(event.target.value as 'intl' | 'tencent')}>
            <option value="intl">{uiText(locale, '国际服', 'International', '國際服')}</option><option value="tencent">{uiText(locale, '腾讯国服', 'Tencent', '騰訊國服')}</option></select></label>
        </div>
        {jewelKey !== 'reclaimedMalevolence' && selectedConqueror && <div className="min-w-0 break-words rounded border border-amber-500/20 p-3 text-xs"><strong>{t(locale, 'timeless.keystone')}: {selectedConqueror.keystoneName}</strong>{selectedConqueror.stats.map((line, index) => <p key={index}>{line}</p>)}</div>}
        {jewelKey === 'militantFaith' && <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">{([1, 2] as const).map(index => <label key={index} className="grid min-w-0 gap-1 text-xs">{t(locale, index === 1 ? 'timeless.devotionMod1' : 'timeless.devotionMod2')}<select data-testid={`timeless-devotion-${index}`} className={inputClass} value={index === 1 ? devotionVariant1 : devotionVariant2} onChange={event => { invalidate(); (index === 1 ? setDevotionVariant1 : setDevotionVariant2)(Number(event.target.value)); }}><option value={1}>{t(locale, 'timeless.anyDevotion')}</option>{devotionMods.filter(mod => mod.id !== 1).map(mod => <option key={mod.id} value={mod.id}>{mod.label}</option>)}</select></label>)}</div>}
        {jewelKey === 'reclaimedMalevolence' && <label className="grid min-w-0 gap-1 text-xs">{t(locale, 'timeless.requiredAscendancy')}<select data-testid="timeless-zorath-ascendancy" className={inputClass} value={requiredAscendancy} onChange={event => { invalidate(); setRequiredAscendancy(event.target.value); }}><option value="">{t(locale, 'timeless.anyConqueror')}</option>{ascendancyNotables.map(mod => <option key={mod.id} value={mod.id}>{mod.name}</option>)}</select></label>}
        <p className="text-xs">{t(locale, 'timeless.seedRange')}: {jewel.minSeed}–{jewel.maxSeed}</p>
        {!jewel.supportsSeedSearch ? <><p className="break-words text-sm text-amber-200">{jewel.unsupportedReason}</p><label className="grid gap-1 text-xs">{t(locale, 'timeless.seed')}<input className={inputClass} type="number" min={100} max={8000} value={exactSeed || 100} onChange={event => setExactSeed(event.target.value)} /></label>{actions(Number(exactSeed || 100))}</> : <>
          <div className="flex min-w-0 flex-wrap gap-2" aria-label={t(locale, 'timeless.scope')}>{(['allocated', 'all_in_radius'] as const).map(value => <button key={value} type="button" aria-pressed={scope === value} className={`${buttonClass} ${scope === value ? 'ring-1 ring-amber-300 bg-amber-500/30' : 'opacity-70'}`} onClick={() => { invalidate(); setScope(value); }}>{t(locale, value === 'allocated' ? 'timeless.allocated' : 'timeless.allInRadius')}</button>)}</div>
          <div className="min-w-0 space-y-2"><h3 className="text-xs text-zinc-400">{t(locale, 'timeless.presets')}</h3><div className="flex min-w-0 flex-wrap gap-2">{presets.map(mod => <button type="button" key={mod.id} data-testid="timeless-preset-chip" className={buttonClass} onClick={() => addMod(mod.id, true)}>{mod.displayName}</button>)}</div></div>
          <label className="grid min-w-0 gap-1 text-xs">{t(locale, 'timeless.searchMods')}<input className={inputClass} value={filter} onChange={event => setFilter(event.target.value)} /></label>
          <select className={`${inputClass} w-full`} aria-label={t(locale, 'timeless.desiredMods')} value="" onChange={event => { if (event.target.value) addMod(Number(event.target.value)); }}><option value="">{t(locale, 'timeless.desiredMods')}</option>{mods.filter(mod => mod.searchText.includes(filter.toLocaleLowerCase(locale))).map(mod => <option key={mod.id} value={mod.id}>{mod.displayName}</option>)}</select>
          {desired.map((mod, index) => <div key={mod.modId} className="flex min-w-0 flex-wrap items-center gap-2 text-xs"><span className="min-w-0 flex-1 basis-40 break-words">{mods.find(entry => entry.id === mod.modId)?.displayName}</span>
            {(['weight', 'minCount'] as const).map(key => <label key={key} className="grid gap-1">{t(locale, key === 'weight' ? 'timeless.weight' : 'timeless.minCount')}<input className={`${inputClass} w-20`} type="number" min={key === 'minCount' ? 0 : undefined} value={mod[key]} onChange={event => { invalidate(); setDesired(current => current.map((entry, i) => i === index ? { ...entry, [key]: key === 'minCount' ? Math.max(0, Math.floor(Number(event.target.value))) : Number(event.target.value) } : entry)); }} /></label>)}
            <button type="button" className={buttonClass} aria-label={uiText(locale, '移除', 'Remove', '移除')} onClick={() => { invalidate(); setDesired(current => current.filter(entry => entry.modId !== mod.modId)); }}>×</button></div>)}
          <div className="flex min-w-0 flex-wrap items-end gap-3"><label className="grid gap-1 text-xs">{t(locale, 'timeless.minTotalWeight')}<input type="number" className={`${inputClass} w-24`} value={minimum} onChange={event => { invalidate(); setMinimum(Number(event.target.value)); }} /></label><label className="grid gap-1 text-xs">{t(locale, 'timeless.exactSeed')}<input type="number" min={jewel.minSeed} max={jewel.maxSeed} step={jewel.seedStep} className={`${inputClass} w-28`} value={exactSeed} onChange={event => { invalidate(); setExactSeed(event.target.value); }} /></label><button type="button" className={buttonClass} disabled={busy || !socket} onClick={() => void search()}>{t(locale, busy ? 'timeless.searching' : 'timeless.search')}</button></div>
          <div aria-live="polite" className="min-w-0 space-y-3"><div className="flex min-w-0 flex-wrap items-center gap-2"><h3 className="text-sm font-bold">{t(locale, 'timeless.results')} ({rows.length})</h3>{rows.length > 0 && <><button type="button" data-testid="timeless-batch-trade-btn" className={buttonClass} onClick={() => trade(rows.slice(0, 10).map(row => row.seed), true)}>{t(locale, 'timeless.openBatchTrade')}</button><button type="button" data-testid="timeless-batch-copy-btn" className={buttonClass} onClick={() => trade(rows.slice(0, 10).map(row => row.seed), false)}>{t(locale, 'timeless.copyBatchQuery')}</button></>}</div>{!busy && !rows.length && <p className="text-xs text-zinc-400">{t(locale, 'timeless.noResults')}</p>}{rows.map(row => <article key={row.seed} data-testid="timeless-seed-row" className="min-w-0 space-y-2 rounded border border-[#343b54] p-3">
            <div className="flex min-w-0 flex-wrap gap-2 text-xs"><strong>#{row.seed}</strong><span>{t(locale, 'timeless.score')}: {row.totalScore}</span><span>{t(locale, 'timeless.matches')}: {row.allocatedMatchedNotables} / {row.totalMatchedNotables}</span>{row.impact && <><span className="text-emerald-300">{row.impact.dpsDeltaPct >= 0 ? '+' : ''}{row.impact.dpsDeltaPct.toFixed(1)}% DPS</span><span className="text-sky-300">{row.impact.ehpDeltaPct >= 0 ? '+' : ''}{row.impact.ehpDeltaPct.toFixed(1)}% EHP</span></>}</div>
            {actions(row.seed)}<details className="min-w-0 break-words text-xs"><summary className="cursor-pointer">{t(locale, 'timeless.notableChanges')}</summary>{row.notableChanges.map(change => <div key={change.nodeId} className="mt-2"><strong>{change.mode === 'add' ? '+' : '↻'} {change.nodeName} {change.allocated ? `· ${t(locale, 'timeless.allocated')}` : ''}</strong>{change.stats.map((line, index) => <p key={index}>{line}</p>)}</div>)}{row.keystoneReplace && <p className="mt-2">{row.keystoneReplace.targetKeystoneName} → {row.keystoneReplace.newKeystoneName}: {row.keystoneReplace.stats.join(' · ')}</p>}</details>
          </article>)}</div>
        </>}
      </div>}
    </section>
  </div>;
}
