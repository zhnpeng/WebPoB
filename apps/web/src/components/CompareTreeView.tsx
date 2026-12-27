import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Copy, CopyPlus, Maximize, Minus, Plus, Search } from 'lucide-react';
import type { Build, Locale, PassiveNode } from '@webpob/core';
import {
  getAvailableTreeVersions, hasOfficialTreeLoaded, loadDataManifest, loadOfficialClasses,
  loadOfficialTree, normalizeTreeVersion, OFFICIAL_TREE_FILES,
} from '@webpob/data';
import { toSimplifiedZh, uiText } from '@webpob/i18n';
import {
  canGraftReferenceTreeSpec, computeCrossBuildTreeDiff, graftReferenceTreeSpec,
  type ComparedNode, type ComparedTreeSide, type TreeChange, type TreeDiffEntry,
} from '../utils/compareTreeDiff';
import { buildPassiveSearchIndex, filterPassiveSearchIndex } from '../utils/passiveTreeSearch';
import { overrideLabel } from '../utils/poe1/tattooEditor';

export interface CompareTreeViewProps {
  current: Build;
  reference: Build;
  effectiveReference: Build;
  locale: Locale;
  onTransformBuild: (updater: (cur: Build) => Build) => boolean;
}

type Side = 'current' | 'reference';
type Diff = Extract<ReturnType<typeof computeCrossBuildTreeDiff>, { resolved: true }>;
type Camera = { x: number; y: number; spanX: number; spanY: number; zoom: number };
type Selection = { side: Side; id: number };
const colors = { added: '#22c55e', removed: '#f43f5e', modified: '#38bdf8', shared: '#a18042' };
const badges = {
  added: 'bg-emerald-500/10 text-emerald-300', removed: 'bg-rose-500/10 text-rose-300',
  modified: 'bg-sky-500/10 text-sky-300', shared: 'bg-amber-500/10 text-amber-200',
};
const button = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1.5 text-xs text-slate-200 enabled:hover:bg-slate-700 aria-pressed:border-amber-500/60 aria-pressed:bg-amber-500/10 aria-pressed:text-amber-200 disabled:cursor-not-allowed disabled:opacity-45';

function useMatches(side: ComparedTreeSide, query: string, locale: Locale) {
  const enabled = Boolean(query.trim());
  const index = useMemo(() => {
    if (!enabled) return [];
    return buildPassiveSearchIndex(side.nodes, locale, {
      ...side.config, resolveOverrideNames: ov => [overrideLabel(ov, 'zh-CN'), overrideLabel(ov, 'zh-TW')],
    }).map(entry => {
      const item = side.socket(entry.node.id);
      if (!item) return entry;
      const raw = [entry.raw, item.name, item.nameZh, item.nameZhTw, item.baseName, item.baseNameZh,
        item.baseNameZhTw, ...item.implicits, ...item.explicits, ...side.allocated.get(entry.node.id)?.stats ?? []]
        .join('\n').toLowerCase();
      return { ...entry, raw, simp: toSimplifiedZh(raw) };
    });
  }, [side, enabled, locale]);
  return useMemo(() => new Set(filterPassiveSearchIndex(index, query).map(n => n.id)), [index, query]);
}

function frame(side: ComparedTreeSide, ids: number[]): Camera {
  const nodes = ids.length ? ids.map(id => side.byId.get(id)!) : side.nodes;
  const xs = nodes.map(n => n.x), ys = nodes.map(n => n.y);
  const bounds = !ids.length && side.tree.bounds;
  const minX = bounds ? bounds.minX : Math.min(...xs), maxX = bounds ? bounds.maxX : Math.max(...xs);
  const minY = bounds ? bounds.minY : Math.min(...ys), maxY = bounds ? bounds.maxY : Math.max(...ys);
  const minSpan = side.tree.isOfficialFull ? 1200 : 350;
  if (!nodes.length) return { x: 0, y: 0, spanX: minSpan, spanY: minSpan, zoom: 1 };
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, zoom: 1,
    spanX: Math.max(minSpan, maxX - minX), spanY: Math.max(minSpan, maxY - minY) };
}

function fit(diff: Diff) {
  const changes = diff.entries.filter(e => e.change !== 'shared');
  if (diff.overlaySupported) {
    const ids = (changes.length ? changes : diff.entries).map(e => (e.current ?? e.reference)!.id);
    const camera = frame(diff.current, ids);
    return { current: camera, reference: camera };
  }
  return { current: frame(diff.current, [...diff.current.allocated.keys()]),
    reference: frame(diff.reference, [...diff.reference.allocated.keys()]) };
}

function zoomAt(camera: Camera, factor: number, dx = 0, dy = 0): Camera {
  const zoom = Math.max(0.1, Math.min(60, camera.zoom * factor));
  const offset = 1 - camera.zoom / zoom;
  return { ...camera, zoom, x: camera.x + dx * offset, y: camera.y + dy * offset };
}

export function keyboardCamera(camera: Camera, key: string, scale: number): Camera | undefined {
  const step = 40 / scale;
  switch (key) {
    case 'ArrowLeft': return { ...camera, x: camera.x - step };
    case 'ArrowRight': return { ...camera, x: camera.x + step };
    case 'ArrowUp': return { ...camera, y: camera.y - step };
    case 'ArrowDown': return { ...camera, y: camera.y + step };
    case '+':
    case '=': return zoomAt(camera, 1.4);
    case '-': return zoomAt(camera, 1 / 1.4);
  }
}

function TreeCanvas({ side, overlaySide, label, camera, entries, matches, selected, move, inspect }: {
  overlaySide?: ComparedTreeSide;
  side: ComparedTreeSide; label: string; camera: Camera; entries: Map<number, TreeChange>;
  matches: Set<number>; selected?: number; move: (camera: Camera) => void;
  inspect: (id: number | undefined, pin: boolean) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; start: Camera; moved: boolean } | null>(null);
  const [size, setSize] = useState({ w: 1, h: 1 });
  const { w, h } = size;
  const scale = 0.86 * camera.zoom * Math.min(w / camera.spanX, h / camera.spanY);
  useEffect(() => {
    const canvas = ref.current!;
    const observer = new ResizeObserver(() => {
      setSize({ w: Math.max(1, canvas.clientWidth), h: Math.max(1, canvas.clientHeight) });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const canvas = ref.current!;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      move(zoomAt(camera, Math.exp(-Math.sign(event.deltaY) * 0.18),
        (event.clientX - rect.left - w / 2) / scale, (event.clientY - rect.top - h / 2) / scale));
    }
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => canvas.removeEventListener('wheel', wheel);
  }, [camera, move, w, h, scale]);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * ratio)) canvas.width = Math.round(w * ratio);
    if (canvas.height !== Math.round(h * ratio)) canvas.height = Math.round(h * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#090c14';
    ctx.fillRect(0, 0, w, h);
    const x = (node: PassiveNode) => (node.x - camera.x) * scale + w / 2;
    const y = (node: PassiveNode) => (node.y - camera.y) * scale + h / 2;
    ctx.beginPath();
    for (const id of entries.keys()) {
      const node = side.byId.get(id)!;
      if (node.isHideConnection) continue;
      for (const other of node.adjacent) {
        const next = side.byId.get(side.tree.nodes[other]?.shadowOfNodeId ?? other);
        if (!next || next.id <= id || next.isHideConnection) continue;
        const connected = (tree: ComparedTreeSide) => tree.allocated.has(id) && tree.allocated.has(next.id);
        if (!connected(side) && !(overlaySide && connected(overlaySide))) continue;
        ctx.moveTo(x(node), y(node));
        ctx.lineTo(x(next), y(next));
      }
    }
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#6e624c';
    ctx.stroke();
    const dot = (node: PassiveNode, radius: number) => {
      ctx.moveTo(x(node) + radius, y(node));
      ctx.arc(x(node), y(node), radius, 0, Math.PI * 2);
    };
    const visible = side.nodes.filter(n => x(n) >= -18 && x(n) <= w + 18 && y(n) >= -18 && y(n) <= h + 18);
    ctx.beginPath();
    for (const node of visible) {
      if (!entries.has(node.id)) dot(node, node.kind === 'small' ? 1.25 : 2.1);
    }
    ctx.fillStyle = '#1e2436';
    ctx.fill();
    for (const node of visible) {
      const change = entries.get(node.id);
      if (!change) continue;
      const large = node.kind === 'keystone' || node.kind === 'notable';
      const radius = node.kind === 'keystone' ? 5 : large ? 4 : node.kind === 'small' ? 2.4 : 3.3;
      ctx.beginPath();
      dot(node, radius);
      ctx.fillStyle = colors[change];
      ctx.fill();
      if (change === 'modified' || (large && change !== 'shared')) {
        ctx.beginPath();
        dot(node, radius + 2.4);
        ctx.strokeStyle = colors[change];
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
    ctx.beginPath();
    for (const node of visible) if (matches.has(node.id)) dot(node, 9);
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 2;
    ctx.stroke();
    const focus = selected === undefined ? undefined : side.byId.get(selected);
    if (focus) {
      ctx.beginPath();
      dot(focus, 12);
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }
  }, [camera, entries, matches, selected, side, overlaySide, w, h, scale]);

  function hit(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - rect.left - w / 2, py = event.clientY - rect.top - h / 2;
    let distance = event.pointerType === 'touch' ? 20 : 11;
    let id: number | undefined;
    for (const node of side.nodes) {
      const dx = (node.x - camera.x) * scale - px, dy = (node.y - camera.y) * scale - py;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < distance) { id = node.id; distance = d; }
    }
    return id;
  }
  return <div className="relative min-w-0 overflow-hidden rounded-lg border border-slate-700 bg-[#090c14]">
    <div className="pointer-events-none absolute left-2 top-2 rounded bg-black/60 px-2 py-1 text-xs text-slate-200">{label}</div>
    <canvas ref={ref} aria-label={label} tabIndex={0}
      className="block h-[min(52vh,480px)] min-h-64 w-full touch-none cursor-grab active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-300"
      onKeyDown={e => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const next = keyboardCamera(camera, e.key, scale);
        if (!next) return;
        e.preventDefault();
        move(next);
      }}
      onPointerDown={e => {
        if (drag.current || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, start: camera, moved: false };
      }}
      onPointerMove={e => {
        const d = drag.current;
        if (!d) { if (e.pointerType !== 'touch') inspect(hit(e), false); return; }
        if (d.id !== e.pointerId) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (Math.hypot(dx, dy) > 3) d.moved = true;
        if (d.moved) move({ ...d.start, x: d.start.x - dx / scale, y: d.start.y - dy / scale });
      }}
      onPointerUp={e => {
        if (drag.current?.id !== e.pointerId) return;
        if (!drag.current.moved) inspect(hit(e), true);
        drag.current = null;
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onPointerLeave={() => inspect(undefined, false)} />
  </div>;
}

function inspection(diff: Diff, selection: Selection) {
  const { side, id } = selection;
  const entry = diff.entries.find(e => e[side]?.id === id);
  const resolve = (key: Side) => {
    const tree = diff[key];
    if (entry?.[key]) return entry[key];
    if ((side !== key && !diff.overlaySupported) || !tree.byId.has(id)) return undefined;
    return tree.allocated.get(id) ?? tree.describe(id);
  };
  return { current: resolve('current'), reference: resolve('reference'), entry };
}

export async function loadComparisonTree(game: Build['game'], treeVersion: string) {
  if (hasOfficialTreeLoaded(game, treeVersion)) return;
  // The general loader can substitute the latest file and register it under a missing key.
  const version = normalizeTreeVersion(treeVersion);
  if (version && version !== 'latest') {
    const manifest = await loadDataManifest('/data');
    const available = manifest
      ? getAvailableTreeVersions(game, manifest).some(key => normalizeTreeVersion(key) === version)
      : OFFICIAL_TREE_FILES[game] === game + '-tree-' + version + '.json';
    if (!available) return;
  }
  await Promise.all([loadOfficialClasses(game, '/data'), loadOfficialTree(game, '/data', treeVersion)]);
}

export function CompareTreeView(props: CompareTreeViewProps) {
  const { current, effectiveReference } = props;
  const key = JSON.stringify([current.game, current.tree.treeVersion, effectiveReference.game, effectiveReference.tree.treeVersion]);
  return <TreeComparison key={key} {...props} />;
}

function TreeComparison(props: CompareTreeViewProps) {
  const { current, effectiveReference, locale } = props;
  const [attempted, setAttempted] = useState(false);
  const diff = useMemo(() => computeCrossBuildTreeDiff(current, effectiveReference, locale),
    [current, effectiveReference, locale, attempted]);
  const { currentTreeResolved, referenceTreeResolved, sameTreeVersion } = diff;
  useEffect(() => {
    if (attempted || (currentTreeResolved && referenceTreeResolved)) return;
    let cancelled = false;
    const loads = [];
    if (!currentTreeResolved) loads.push(loadComparisonTree(current.game, current.tree.treeVersion));
    if (!referenceTreeResolved && !sameTreeVersion) {
      loads.push(loadComparisonTree(effectiveReference.game, effectiveReference.tree.treeVersion));
    }
    void Promise.allSettled(loads).then(() => { if (!cancelled) setAttempted(true); });
    return () => { cancelled = true; };
  }, [current.game, current.tree.treeVersion, effectiveReference.game, effectiveReference.tree.treeVersion,
    currentTreeResolved, referenceTreeResolved, sameTreeVersion, attempted]);
  if (!diff.resolved) {
    return <p data-testid="compare-tree-view" role="status" className="text-sm text-slate-300">
      {attempted
        ? uiText(locale, '无法加载该版本的天赋树数据', 'Passive tree dataset is unavailable for this version', '無法載入該版本的天賦樹資料')
        : uiText(locale, '正在加载天赋树数据…', 'Loading passive tree data…', '正在載入天賦樹資料…')}
    </p>;
  }
  return <ResolvedComparison {...props} diff={diff} />;
}

function ResolvedComparison({ current, reference, effectiveReference, locale, onTransformBuild, diff }: CompareTreeViewProps & { diff: Diff }) {
  const t = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  const check = useMemo(() => canGraftReferenceTreeSpec(current, effectiveReference, locale), [current, effectiveReference, locale]);
  const [split, setSplit] = useState(false);
  const overlay = diff.overlaySupported && !split;
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'copied' | 'activated' | 'failed'>();
  const [pinned, setPinned] = useState<Selection>();
  const [hover, setHover] = useState<Selection>();
  const [cameras, setCameras] = useState(() => fit(diff));
  const canvasGroup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setCameras(fit(diff));
    setPinned(undefined);
    setHover(undefined);
  }, [diff]);
  useEffect(() => {
    setSplit(false);
    setStatus(undefined);
  }, [reference.id, diff.overlaySupported]);
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(undefined), 4000);
    return () => clearTimeout(timer);
  }, [status]);

  const currentMatches = useMatches(diff.current, query, locale);
  const referenceMatches = useMatches(diff.reference, query, locale);
  const combined = useMemo(() => new Set([...currentMatches, ...referenceMatches]), [currentMatches, referenceMatches]);
  const maps = useMemo(() => {
    const left = new Map<number, TreeChange>(), right = new Map<number, TreeChange>();
    for (const id of diff.current.allocated.keys()) left.set(id, 'shared');
    for (const id of diff.reference.allocated.keys()) right.set(id, 'shared');
    for (const e of diff.entries) {
      if (e.current) left.set(e.current.id, e.change);
      if (e.reference) right.set(e.reference.id, e.change);
    }
    return { current: left, reference: right, overlay: new Map([...left, ...right]) };
  }, [diff]);
  const selected = hover ?? pinned;
  const card = selected && inspection(diff, selected);
  const labels = { current: t('当前', 'Current', '目前'), reference: t('参考', 'Reference', '參考') };
  const changeLabels = {
    added: t('+ 新增', '+ Added', '+ 新增'), removed: t('− 移除', '− Removed', '− 移除'),
    modified: t('~ 修改', '~ Modified', '~ 修改'), shared: t('= 共有', '= Both', '= 共有'),
  };
  const kinds: Record<PassiveNode['kind'], string> = {
    keystone: t('基石', 'Keystone', '關鍵天賦'), notable: t('核心天赋', 'Notable', '核心天賦'),
    mastery: t('专精', 'Mastery', '專精'), small: t('小点', 'Small', '小點'),
    start: t('起点', 'Start', '起點'), jewel: t('珠宝孔', 'Jewel Socket', '珠寶洞'),
  };
  const overlayLabel = t('叠加差异视图', 'Overlay Diff', '疊加差異視圖');
  const searchLabel = t('搜索天赋名称或属性', 'Search names or stats', '搜尋天賦名稱或屬性');
  const sides: Side[] = ['current', 'reference'];
  const messages = {
    failed: t('未能复制天赋方案。', 'Could not copy the tree.', '未能複製天賦方案。'),
    activated: t('已复制并切换到新方案。', 'Copied and switched to the new tree.', '已複製並切換到新方案。'),
    copied: t('已复制为新天赋方案。', 'Copied as a new tree spec.', '已複製為新天賦方案。'),
  };

  function copy(activate: boolean) {
    const copied = onTransformBuild(cur => graftReferenceTreeSpec(cur, effectiveReference, { activate, locale }));
    setStatus(!copied ? 'failed' : activate ? 'activated' : 'copied');
  }
  function zoom(factor: number) {
    setCameras(prev => ({ current: zoomAt(prev.current, factor), reference: zoomAt(prev.reference, factor) }));
  }
  function focus(entry: TreeDiffEntry) {
    const side = entry.current ? 'current' : 'reference';
    const id = entry[side]!.id;
    setPinned({ side, id });
    setHover(undefined);
    const camera = frame(diff[side], [id]);
    if (diff.overlaySupported) setCameras({ current: camera, reference: camera });
    else setCameras(prev => ({
      current: entry.current ? frame(diff.current, [entry.current.id]) : prev.current,
      reference: entry.reference ? frame(diff.reference, [entry.reference.id]) : prev.reference,
    }));
    canvasGroup.current?.children[overlay || side === 'current' ? 0 : 1]?.scrollIntoView({ block: 'nearest' });
  }
  function canvas(side: Side) {
    return <TreeCanvas key={side} label={overlay ? overlayLabel : labels[side]} side={diff[side]}
      overlaySide={overlay ? diff.reference : undefined}
      camera={cameras[side]} entries={overlay ? maps.overlay : maps[side]}
      matches={overlay ? combined : side === 'current' ? currentMatches : referenceMatches}
      selected={card?.[side]?.id}
      move={camera => setCameras(prev => diff.overlaySupported ? { current: camera, reference: camera } : { ...prev, [side]: camera })}
      inspect={(id, pin) => {
        const next = id === undefined ? undefined : { side, id };
        if (pin) setPinned(next);
        setHover(prev => prev?.side === next?.side && prev?.id === next?.id ? prev : next);
      }} />;
  }
  function list(title: string, change: TreeChange, entries: TreeDiffEntry[], open = true) {
    const rows = entries.filter(e => !query.trim() || (e.current && currentMatches.has(e.current.id)) ||
      (e.reference && referenceMatches.has(e.reference.id)));
    return <details open={open} className="min-w-0 self-start overflow-hidden rounded-lg border border-slate-700">
      <summary className={'cursor-pointer px-3 py-2 text-xs font-semibold ' + badges[change]}>{title} · {rows.length}</summary>
      <div className="max-h-64 divide-y divide-slate-800 overflow-y-auto">
        {rows.length === 0 && <p className="px-3 py-2 text-xs text-slate-500">—</p>}
        {rows.map(entry => {
          const node = (entry.reference ?? entry.current)!;
          const jewels = [...new Set([entry.current?.jewel, entry.reference?.jewel].filter(Boolean))];
          return <button type="button" key={String(entry.current?.id) + '-' + entry.reference?.id}
            className="block w-full break-words px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800"
            onClick={() => focus(entry)}>
            {jewels.length > 0 && <span className={'mr-1 rounded px-1 ' + badges[entry.change]}>{changeLabels[entry.change]}</span>}
            {jewels.join(' → ') || node.name}
            <span className="mt-0.5 block text-slate-400">{entry.changes.join(' · ') || kinds[node.kind]}</span>
          </button>;
        })}
      </div>
    </details>;
  }
  function details(node: ComparedNode | undefined, side: Side) {
    return <div key={side} className="min-w-0 break-words text-xs text-slate-300">
      <span className="text-slate-400">{labels[side]} · {node?.mode || t('未分配', 'Unallocated', '未配置')}</span>
      {node && <>
        <div className="my-1 font-medium text-amber-100">{node.name} · {kinds[node.kind]}</div>
        {node.stats.map((stat, i) => <p className="whitespace-pre-line" key={i}>{stat}</p>)}
      </>}
    </div>;
  }
  return <div data-testid="compare-tree-view" className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
      {sides.map(side => {
        const { total, ascendancy, ws1, ws2, ws3 } = diff[side].points;
        return <span key={side} className="rounded-md bg-slate-800 px-2.5 py-1.5 text-slate-300">
          {labels[side]} <b className="text-slate-100">{total}</b> {t('天赋点', 'passives', '天賦點')} · {ascendancy} {t('升华', 'ascendancy', '昇華')}
          {diff[side].tree.game === 'poe2' && ' · ' + t('武器组', 'Sets', '武器組') + ' ' + [ws1, ws2, ws3].join(' / ')}
        </span>;
      })}
      {(['added', 'removed', 'modified', 'shared'] as const).map(key =>
        <span key={key} className={'rounded-md px-2 py-1.5 ' + badges[key]}>{changeLabels[key]} {diff[`${key}Count`]}</span>)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={button} data-testid="compare-tree-mode-overlay" disabled={!diff.overlaySupported}
        aria-pressed={overlay} onClick={() => setSplit(false)}>{overlayLabel}</button>
      <button type="button" className={button} data-testid="compare-tree-mode-split" aria-pressed={!overlay}
        onClick={() => setSplit(true)}>{t('左右并排双树', 'Side-by-Side', '左右並排雙樹')}</button>
      <label className="flex min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-md border border-slate-700 bg-slate-950 px-2 focus-within:border-amber-400">
        <Search size={15} className="shrink-0 text-slate-400" />
        <input type="search" data-testid="compare-tree-search" aria-label={searchLabel} placeholder={searchLabel}
          className="h-9 min-w-0 flex-1 bg-transparent text-xs text-slate-100 outline-none"
          value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-1">
        <button type="button" className={button} aria-label={t('放大', 'Zoom in', '放大')} onClick={() => zoom(1.4)}><Plus size={15} /></button>
        <button type="button" className={button} aria-label={t('缩小', 'Zoom out', '縮小')} onClick={() => zoom(1 / 1.4)}><Minus size={15} /></button>
        <button type="button" className={button} data-testid="compare-tree-fit" onClick={() => { setCameras(fit(diff)); setPinned(undefined); }}>
          <Maximize size={14} />{t('聚焦差异', 'Fit Diff', '聚焦差異')}</button>
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <button type="button" className={button} data-testid="compare-tree-copy-spec" disabled={!check.ok}
        onClick={() => copy(false)}><Copy size={14} />{t('复制为新天赋方案', 'Copy tree', '複製為新天賦方案')}</button>
      <button type="button" className={button} data-testid="compare-tree-copy-and-use" disabled={!check.ok}
        onClick={() => copy(true)}><CopyPlus size={14} />{t('复制并立即切换', 'Copy and use', '複製並立即切換')}</button>
      {!check.ok && <span className="rounded bg-amber-500/10 px-2 py-1 text-amber-200">{check.reason}</span>}
      {check.ok && check.omittedForeignAscendancy && <span className="text-amber-200">
        {t('不复制其他升华的天赋。', 'Other ascendancies are omitted.', '不複製其他昇華的天賦。')}</span>}
      {check.ok && check.omittedJewelsOrClusters && <span className="text-amber-200">
        {t('不复制珠宝及其相关效果与星团天赋。', 'Jewels, their effects and cluster passives are omitted.', '不複製珠寶及其相關效果與星團天賦。')}</span>}
      {status && <span role="status" className="text-slate-200">{messages[status]}</span>}
    </div>
    {!diff.overlaySupported && <p className="text-xs text-slate-400">
      {t('不同天赋树仅按名称对比基石、核心天赋与已镶嵌的珠宝孔。', 'Across different trees, counts compare keystones, notables and occupied sockets by name.',
        '不同天賦樹僅按名稱對比關鍵天賦、核心天賦與已鑲嵌的珠寶洞。')}
    </p>}
    <div ref={canvasGroup} className={overlay ? 'min-w-0' : 'grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2'}>
      {canvas('current')}{!overlay && canvas('reference')}
    </div>
    {card && <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-950/60 p-3">
      {card.entry && <div className="flex flex-wrap items-center gap-2 text-xs text-slate-200">
        <span className={'rounded px-2 py-1 ' + badges[card.entry.change]}>{changeLabels[card.entry.change]}</span>
        {card.entry.changes.join(' · ')}
      </div>}
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">{sides.map(side => details(card[side], side))}</div>
    </div>}
    <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-3">
      {list(t('+ 仅参考加点（核心/大点）', 'Reference Only (+)', '+ 僅參考加點（核心/大點）'), 'added', diff.addedNotableEntries)}
      {list(t('− 仅当前加点（核心/大点）', 'Current Only (-)', '− 僅目前加點（核心/大點）'), 'removed', diff.removedNotableEntries)}
      {diff.overlaySupported
        ? list(t('~ 同位差异（专精/武器组/纹身/珠宝）', 'Modified (~)', '~ 同位差異（專精/武器組/紋身/珠寶）'), 'modified', diff.modifiedEntries)
        : list(changeLabels.shared, 'shared', diff.sharedNotableEntries)}
    </div>
    {diff.jewelEntries.length > 0 && list(t('已镶嵌珠宝', 'Socketed jewels', '已鑲嵌珠寶'), 'shared', diff.jewelEntries)}
  </div>;
}
