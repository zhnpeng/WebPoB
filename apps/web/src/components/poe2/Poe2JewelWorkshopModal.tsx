import { useEffect, useMemo, useRef, useState } from 'react';
import type { Item } from '@webpob/core';
import {
  isHistoricTimelessJewel,
  parseTimelessJewel,
  POE2_SPLIT_PERSONALITY_VARIANTS,
  createPoe2SplitPersonalityItem,
  detectPoe2SplitPersonalityClassId,
  isPoe2SplitPersonalityJewel,
  type Poe2SplitPersonalityClassId,
} from '@webpob/calc';
import { getGemsForGame, getTreeForGame, loadOfficialTimelessJewels } from '@webpob/data';
import { localizeStatLine, localizeText, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../../store/useWebPobStore';
import { calculateBatchInWorker } from '../../workers/calcWorkerClient';
import { resolveJewelRadiusSpec } from '../../utils/jewelRadius';
import { socketJewelInBuild } from '../../utils/itemBuildTransition';

const names = [
  ['Against the Darkness', '抗衡黑暗', '抗衡黑暗'], ['Controlled Metamorphosis', '可控变形', '可控變形'],
  ['From Nothing', '无根之源', '無根之源'], ['Undying Hate', '不朽之恨', '不朽恨意'],
  ['Heroic Tragedy', '英雄的悲歌', '英雄悲劇'], ['Prism of Belief', '信念的棱镜', '信念的稜鏡'], ['Time-Lost', '时迭珠宝', '時迭珠寶'],
  ['Split Personality', '人格分裂', '人格分裂'],
] as const;
const rings = ['Very Small', 'Small', 'Medium-Small', 'Medium', 'Medium-Large', 'Large', 'Very Large', 'Massive'];
const ringZh = ['极小型', '小型', '中小型', '中型', '中大型', '大型', '极大型', '巨型'];
const bonuses = ['5% increased maximum Life', '5% increased maximum Mana', '10% increased Damage',
  '10% increased maximum Energy Shield', '+5 to Strength', '+5 to Dexterity', '+5 to Intelligence'];
type Conqueror = { jewel: string; conqueror: string; name: string; stats: string[]; keystoneId: string };
const conquerorZh: Record<string, string> = { Vorana: '沃拉娜', Medved: '梅德伟德', Olroth: '奥尔罗斯', Amanamu: '阿曼纳姆', Kulemak: '库勒马克', Kurgal: '库尔加尔', Tecrod: '特克罗德', Ulaman: '乌拉曼' };
const keystoneZh: Record<string, string> = { kalguur_keystone_1: '黑镰训练', kalguur_keystone_2: '循环教诲', kalguur_keystone_3: '骑士信条',
  abyss_keystone_1: '血肉献祭', abyss_keystone_2: '忠诚献祭', abyss_keystone_3: '心智献祭', abyss_keystone_4: '鲜血献祭', abyss_keystone_5: '视野献祭' };

export function Poe2JewelWorkshopModal({ socketNodeId, onClose, onOpenPicker }: { socketNodeId?: number; onClose: () => void; onOpenPicker?: (nodeId: number) => void }) {
  const { build, locale, socketJewel } = useWebPobStore();
  const text = (zh: string, en: string) => uiText(locale, zh, en);
  const tree = getTreeForGame('poe2', build.tree.treeVersion);
  const allocated = useMemo(() => new Set([...build.tree.allocatedNodeIds, ...(build.activeWeaponSet === 2 ? build.tree.weaponSet2NodeIds : build.tree.weaponSet1NodeIds)]), [build.tree, build.activeWeaponSet]);
  const sockets = useMemo(() => Object.values(tree.nodes).filter(node => node.kind === 'jewel' && allocated.has(node.id)), [tree, allocated]);
  const [socket, setSocket] = useState(socketNodeId ?? sockets[0]?.id ?? 0);
  const currentJewel = build.items[build.tree.socketedJewels?.[socket] ?? ''];
  const [kind, setKind] = useState<string>(() => currentJewel && isPoe2SplitPersonalityJewel(currentJewel, 'poe2') ? 'Split Personality' : 'Against the Darkness');
  const [splitClass, setSplitClass] = useState<Poe2SplitPersonalityClassId>(() => currentJewel ? detectPoe2SplitPersonalityClassId(currentJewel) ?? 'Warrior' : 'Warrior');
  const [radius, setRadius] = useState('Medium');
  const [ring, setRing] = useState('Large');
  const [seed, setSeed] = useState(100);
  const [conquerors, setConquerors] = useState<Conqueror[]>([]);
  const [conqueror, setConqueror] = useState('');
  const [filter, setFilter] = useState('');
  const keystones = useMemo(() => Object.values(tree.nodes).filter(node => node.kind === 'keystone' && !node.ascendancyId), [tree]);
  const [keystone, setKeystone] = useState(keystones[0]?.id ?? 0);
  const gems = getGemsForGame('poe2').filter(gem => gem.category === 'active');
  const [gemId, setGemId] = useState(gems[0]?.id ?? '');
  const [level, setLevel] = useState(3);
  const [bonus1, setBonus1] = useState(bonuses[0]!);
  const [bonus2, setBonus2] = useState(bonuses[2]!);
  const [resists, setResists] = useState([-12, -13]);
  const [preview, setPreview] = useState<{ dps: number; ehp: number } | null>(null);
  const [error, setError] = useState(false);
  const [metadataError, setMetadataError] = useState(false);
  const dialog = useRef<HTMLElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let alive = true;
    void loadOfficialTimelessJewels('poe2').then(data => {
      if (!alive) return;
      if (!Array.isArray(data?.conquerorKeystones)) { setMetadataError(true); return; }
      setConquerors(data.conquerorKeystones as Conqueror[]);
    });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'Tab') {
        const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input,select') ?? []);
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); previous?.focus(); };
  }, [onClose]);
  const timeless = kind === 'Undying Hate' || kind === 'Heroic Tragedy';
  const minSeed = kind === 'Heroic Tragedy' ? 100 : 79;
  const maxSeed = kind === 'Heroic Tragedy' ? 8000 : 30977;
  const clampSeed = (raw: number, nextKind = kind) => {
    const lo = nextKind === 'Heroic Tragedy' ? 100 : 79;
    const hi = nextKind === 'Heroic Tragedy' ? 8000 : 30977;
    if (!Number.isFinite(raw)) return lo;
    return Math.max(lo, Math.min(hi, Math.trunc(raw)));
  };
  const choices = conquerors.filter(entry => entry.jewel === kind);
  const selected = choices.find(entry => entry.conqueror === conqueror) ?? choices[0];
  const gem = gems.find(entry => entry.id === gemId);
  const item = useMemo<Item>(() => {
    if (kind === 'Split Personality') return createPoe2SplitPersonalityItem(splitClass, 'poe2-workshop-preview');
    const explicits: string[] = [];
    const radiusLabel =
      kind === 'From Nothing'
        ? 'Small'
        : timeless
          ? 'Very Large'
          : kind === 'Against the Darkness'
            ? 'Large'
            : radius;
    const safeSeed = clampSeed(seed, kind);
    if (timeless && selected) {
      explicits.push('Limited to: 1 Historic');
      explicits.push(kind === 'Undying Hate'
        ? `Glorifying the defilement of ${safeSeed} souls in tribute to ${selected.conqueror}`
        : `Remembrancing ${safeSeed} songworthy deeds by the line of ${selected.conqueror}`);
      explicits.push(`Passives in radius are Conquered by the ${kind === 'Undying Hate' ? 'Abyssals' : 'Kalguur'}`);
    } else if (kind === 'Controlled Metamorphosis') {
      explicits.push(`Only affects Passives in ${ring} Ring`, 'Passives in Radius can be Allocated without being connected to your tree',
        `${resists[0]}% to all Elemental Resistances`, `${resists[1]}% to Chaos Resistance`);
    } else if (kind === 'From Nothing') {
      const target = tree.nodes[keystone];
      if (target) explicits.push(`Passives in Radius of ${target.name.en} can be Allocated without being connected to your tree`);
    } else if (kind === 'Prism of Belief' && gem) {
      explicits.push(`+${level} to Level of all ${gem.name.en} Skills`);
    } else {
      explicits.push(`Notable Passive Skills in Radius also grant ${bonus1}`, `Small Passive Skills in Radius also grant ${bonus2}`);
    }
    const baseName = timeless
      ? 'Timeless Jewel'
      : kind === 'Time-Lost' || kind === 'Against the Darkness'
        ? 'Time-Lost Diamond'
        : 'Diamond';
    const header = kind === 'Controlled Metamorphosis' ? `${ring} Ring` : radiusLabel;
    return { id: 'poe2-workshop-preview', name: kind, nameZh: locale === 'zh-TW' ? names.find(entry => entry[0] === kind)?.[2] : names.find(entry => entry[0] === kind)?.[1], baseName,
      rarity: kind === 'Time-Lost' ? 'RARE' : 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits,
      rawText: [`Rarity: ${kind === 'Time-Lost' ? 'Rare' : 'Unique'}`, kind, baseName, '--------',
        ...(kind === 'Prism of Belief' ? [] : [`Radius: ${header}`]), '--------', ...explicits].join('\n') };
  }, [kind, splitClass, timeless, selected, seed, ring, resists, radius, tree, keystone, gem, level, bonus1, bonus2, locale]);
  const geometry = useMemo(() => resolveJewelRadiusSpec(item, 'poe2', tree, tree.nodes[socket]), [item, tree, socket]);
  const affected = (geometry?.affectedNodeIds ?? []).map(id => tree.nodes[id]!);
  const seedValid = Number.isInteger(seed) && seed >= minSeed && seed <= maxSeed;
  const valid = sockets.some(node => node.id === socket) && (!timeless || (!!selected && seedValid && parseTimelessJewel(item, 'poe2') !== null));
  const conflictingHistoricSockets = useMemo(() => {
    if (!timeless && kind !== 'Split Personality') return [] as Array<{ nodeId: number; item: Item }>;
    const entries: Array<{ nodeId: number; item: Item }> = [];
    for (const [nodeIdStr, itemId] of Object.entries(build.tree.socketedJewels ?? {})) {
      const nodeId = Number(nodeIdStr);
      if (!Number.isFinite(nodeId) || nodeId <= 0 || nodeId === socket) continue;
      if (!tree.nodes[nodeId] || tree.nodes[nodeId]!.kind !== 'jewel') continue;
      const existing = build.items[itemId];
      if (existing && (timeless ? isHistoricTimelessJewel(existing, 'poe2') : isPoe2SplitPersonalityJewel(existing, 'poe2'))) {
        entries.push({ nodeId, item: existing });
      }
    }
    return entries;
  }, [timeless, kind, build.tree.socketedJewels, build.items, socket, tree.nodes]);
  useEffect(() => {
    let alive = true;
    setPreview(null); setError(false);
    if (!valid) return;
    const timer = window.setTimeout(() => {
      const next = socketJewelInBuild(build, socket, item, tree);
      void calculateBatchInWorker([{ key: 'before', build }, { key: 'after', build: next }], locale).then(results => {
        if (!alive) return;
        const before = results.before!, after = results.after!;
        setPreview({ dps: before.offence.totalDps ? (after.offence.totalDps / before.offence.totalDps - 1) * 100 : 0,
          ehp: before.defence.effectiveHitPool ? (after.defence.effectiveHitPool / before.defence.effectiveHitPool - 1) * 100 : 0 });
      }).catch(() => { if (alive) setError(true); });
    }, 200);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [build, item, socket, locale, valid, tree]);
  const control = 'w-full min-w-0 max-w-full rounded border border-slate-600 bg-slate-950 p-2 text-sm';
  const matches = (value: string) => value.toLowerCase().includes(filter.trim().toLowerCase());
  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-3" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby="poe2-workshop-title" data-testid="poe2-jewel-workshop-modal"
      className="max-h-[90dvh] w-full max-w-full overflow-y-auto overflow-x-hidden rounded-xl border border-purple-500/40 bg-[#101421] p-4 text-slate-200 shadow-xl sm:max-w-xl">
      <div className="mb-4 flex items-start justify-between gap-2"><h2 id="poe2-workshop-title" className="font-semibold text-purple-200">{text('PoE 2 特殊珠宝工坊', 'PoE 2 Jewel Workshop')}</h2>
        <button ref={close} type="button" onClick={onClose} aria-label={text('关闭', 'Close')} className="px-2">×</button></div>
      <div className="grid min-w-0 gap-3">
        <label>{text('珠宝', 'Jewel')}<select data-testid="poe2-workshop-kind" className={control} value={kind} onChange={e => { const nextKind = e.target.value; setKind(nextKind); setFilter(''); if (nextKind === 'Heroic Tragedy' || nextKind === 'Undying Hate') setSeed(prev => clampSeed(prev, nextKind)); }}>
          {names.map(([en, zhCn, zhTw]) => <option key={en} value={en}>{locale === 'zh-TW' ? zhTw : text(zhCn, en)}</option>)}</select></label>
        <label>{text('已分配的珠宝插槽', 'Allocated jewel socket')}<select data-testid="poe2-workshop-socket" className={control} value={socket} onChange={e => setSocket(Number(e.target.value))}>
          {!sockets.length && <option value={0}>{text('请先分配一个珠宝插槽', 'Allocate a jewel socket first')}</option>}
          {sockets.map(node => <option key={node.id} value={node.id}>{localizeText(node.name, locale)} #{node.id}</option>)}</select></label>
        {kind === 'Split Personality' && <>
          <label>{text('职业起点', 'Class starting point')}<select data-testid="poe2-workshop-split-class" className={control}
            value={splitClass} onChange={e => setSplitClass(e.target.value as Poe2SplitPersonalityClassId)}>
            {POE2_SPLIT_PERSONALITY_VARIANTS.map(v => <option key={v.id} value={v.id}>{uiText(locale, v.zh, v.en, v.zhTw)}</option>)}
          </select></label>
          <p data-testid="poe2-workshop-split-preview" className="rounded bg-amber-950/30 p-2 text-sm">{item.explicits.map(line => {
            const localized = localizeStatLine(line, locale);
            const v = POE2_SPLIT_PERSONALITY_VARIANTS.find(entry => entry.id === splitClass)!;
            return localized !== line || locale === 'en' ? localized : uiText(locale,
              `可以从${v.zh}的起点配置天赋`, line, `可以從${v.zhTw}的起點配置天賦`);
          }).join(' · ')}</p>
          {conflictingHistoricSockets.length > 0 && <p role="status" data-testid="poe2-workshop-split-conflict" className="rounded border border-amber-500/40 p-2 text-xs text-amber-200">
            {text(`仅限 1 颗人格分裂珠宝：镶嵌将自动取下插槽 ${conflictingHistoricSockets.map(c => `#${c.nodeId}`).join('、')} 中的珠宝，并移除失去起点支持的天赋。`,
              `Limited to: 1 Split Personality: socketing replaces the jewel in ${conflictingHistoricSockets.map(c => `#${c.nodeId}`).join(', ')} and removes passives that lose their starting point.`)}
          </p>}
        </>}
        {timeless && <>
          <label>{text('征服者 / 替换基石', 'Conqueror / replacement keystone')}<select className={control} value={selected?.conqueror ?? ''} onChange={e => setConqueror(e.target.value)}>
            {choices.map(entry => <option key={entry.conqueror} value={entry.conqueror}>{text(`${conquerorZh[entry.conqueror]} — ${keystoneZh[entry.keystoneId]}`, `${entry.conqueror} — ${entry.name}`)}</option>)}</select></label>
          <label>{text('种子', 'Seed')}<input type="number" step={1} min={minSeed} max={maxSeed} className={control} value={seed} onChange={e => setSeed(clampSeed(Number(e.target.value), kind))} /></label>
          {selected && <div data-testid="poe2-workshop-keystone-preview" className="rounded bg-purple-950/30 p-2 text-sm">{selected.stats.map(line => <p key={line}>{localizeStatLine(line, locale)}</p>)}
            <p>{text('范围内已分配基石替换数量', 'Allocated keystones replaced in radius')}: {affected.filter(node => node.kind === 'keystone' && allocated.has(node.id)).length}</p>
            {affected.filter(node => node.kind === 'keystone').map(node => <p key={node.id}>{localizeText(node.name, locale)} → {text(keystoneZh[selected.keystoneId]!, selected.name)}</p>)}
            <p className="mt-2 text-slate-400">{text('预览包含基石替换和已加载数据支持的天赋效果；种子专属天赋词缀受现有数据覆盖限制。', 'Preview includes keystone replacements and passive effects supported by loaded data; seed-specific passive rolls depend on available data coverage.')}</p></div>}
          {conflictingHistoricSockets.length > 0 && <p role="status" data-testid="poe2-workshop-historic-conflict" className="rounded border border-amber-500/40 bg-amber-950/30 p-2 text-xs text-amber-200">
            {text(
              `仅限 1 颗史实（Historic）珠宝：插槽 ${conflictingHistoricSockets.map(c => `#${c.nodeId}`).join('、')} 已装备史实珠宝，制作并镶嵌将自动替换原有史实珠宝。`,
              `Limited to 1 Historic jewel: socket ${conflictingHistoricSockets.map(c => `#${c.nodeId}`).join(', ')} already holds a Historic jewel and will be unsocketed on equip.`,
            )}
          </p>}
          {metadataError && <p role="alert">{text('珠宝数据加载失败', 'Could not load jewel data')}</p>}
        </>}
        {kind === 'Controlled Metamorphosis' && <>
          <label>{text('环形范围', 'Ring size')}<select className={control} value={ring} onChange={e => setRing(e.target.value)}>{rings.map((value, index) => <option key={value} value={value}>{text(ringZh[index]!, value)}</option>)}</select></label>
          {resists.map((value, index) => <label key={index}>{text(['所有元素抗性', '混沌抗性'][index]!, ['All elemental resistances', 'Chaos resistance'][index]!)} %<input className={control} type="number" min={-40} max={0} value={value} onChange={e => setResists(previous => previous.map((roll, i) => i === index ? Math.max(-40, Math.min(0, Number(e.target.value))) : roll))} /></label>)}
        </>}
        {(kind === 'From Nothing' || kind === 'Prism of Belief') && <>
          <label>{text('搜索', 'Search')}<input className={control} value={filter} onChange={e => setFilter(e.target.value)} /></label>
          {kind === 'From Nothing' ? <label>{text('基石', 'Keystone')}<select className={control} value={keystone} onChange={e => setKeystone(Number(e.target.value))}>
            {keystones.filter(node => matches(`${node.name.en} ${localizeText(node.name, locale)}`) || node.id === keystone).map(node => <option key={node.id} value={node.id}>{localizeText(node.name, locale)}</option>)}</select></label>
            : <><label>{text('技能宝石', 'Skill gem')}<select className={control} value={gemId} onChange={e => setGemId(e.target.value)}>{gems.filter(entry => matches(`${entry.name.en} ${localizeText(entry.name, locale)}`) || entry.id === gemId).map(entry => <option key={entry.id} value={entry.id}>{localizeText(entry.name, locale)}</option>)}</select></label>
              <label>{text('宝石等级加成', 'Added gem levels')}<select className={control} value={level} onChange={e => setLevel(Number(e.target.value))}>{[1,2,3].map(value => <option key={value} value={value}>+{value}</option>)}</select></label></>}
        </>}
        {kind === 'Time-Lost' && <label>{text('范围', 'Radius')}<select className={control} value={radius} onChange={e => setRadius(e.target.value)}>{['Small', 'Medium', 'Large', 'Very Large', 'Massive'].map((value, index) => <option key={value} value={value}>{text(['小型','中型','大型','极大型','巨型'][index]!, value)}</option>)}</select></label>}
        {(kind === 'Against the Darkness' || kind === 'Time-Lost') && [bonus1, bonus2].map((value, index) => <label key={index}>{text(index ? '小天赋额外加成' : '核心天赋额外加成', index ? 'Small passive bonus' : 'Notable bonus')}<select className={control} value={value} onChange={e => (index ? setBonus2 : setBonus1)(e.target.value)}>{bonuses.map(line => <option key={line} value={line}>{localizeStatLine(line, locale)}</option>)}</select></label>)}
        {kind !== 'Split Personality' && <div data-testid="poe2-workshop-affected" className="rounded border border-purple-500/25 p-2 text-sm" data-count={affected.length}>
          {text('范围内天赋', 'Passives in radius')}: {affected.length} · {text('核心天赋', 'Notables')}: {affected.filter(node => node.kind === 'notable').length}<br />
          {text('已分配核心 / 小天赋', 'Allocated notables / small passives')}: {affected.filter(node => node.kind === 'notable' && allocated.has(node.id)).length} / {affected.filter(node => node.kind === 'small' && allocated.has(node.id)).length}
        </div>}
        <div data-testid="poe2-workshop-worker-preview" data-ready={preview !== null} role="status" className="text-sm text-emerald-300">
          {preview ? `DPS ${preview.dps >= 0 ? '+' : ''}${preview.dps.toFixed(2)}% · EHP ${preview.ehp >= 0 ? '+' : ''}${preview.ehp.toFixed(2)}%` : error ? text('计算失败，请重试', 'Calculation failed; try again') : text('正在计算影响…', 'Calculating impact…')}
        </div>
        <button type="button" data-testid="poe2-workshop-equip" disabled={!valid || !preview} onClick={() => {
          socketJewel(socket, { ...item, id: `poe2-workshop-${crypto.randomUUID()}` });
          onClose();
        }}
          className="w-full rounded border border-purple-400/50 bg-purple-500/20 p-3 font-semibold text-purple-100 disabled:opacity-40">{text('制作并镶嵌', 'Create & socket jewel')}</button>
        {onOpenPicker && <button type="button" disabled={!sockets.some(node => node.id === socket)} onClick={() => onOpenPicker(socket)} className="rounded border border-slate-600 p-2 text-sm disabled:opacity-40">{text('其他珠宝 / 管理插槽', 'Other jewels / manage socket')}</button>}
      </div>
    </section>
  </div>;
}
