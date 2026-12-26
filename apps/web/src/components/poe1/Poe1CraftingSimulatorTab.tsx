import { useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { ClipboardPaste, Copy as CopyIcon, Hammer, Lock, Plus, Redo2, Save, Trash2, Undo2, Unlock, X } from 'lucide-react';
import type { Build, CalcOutput, EquipmentSlotId, Item, Locale } from '@webpob/core';
import {
  loadOfficialBaseItems, loadOfficialCraftMeta, loadOfficialItemMods, lookupBaseNameZh, lookupBaseNameZhTw,
  type CompactEssenceEntry, type CompactItemModEntry,
} from '@webpob/data';
import {
  POE1_CONQUEROR_EXALT_DEFS, POE1_CURRENCY_DEFS, POE1_ELDRITCH_CURRENCY_DEFS, POE1_FOSSIL_DEFS, POE1_HARVEST_TAGS, POE1_INFLUENCE_LABELS,
  applyPoe1CraftAction, buildPoe1CraftDataContext, computePoe1PoolProbabilities, createBlankPoe1CraftingItem,
  exportPoe1CraftingItemToCore, importCoreItemToPoe1Crafting, listPoe1BenchCrafts, stripPoe2Markup, validatePoe1CraftAction,
  type Poe1CraftActionPayload as Action, type Poe1CraftAffix, type Poe1CraftDataContext as Context,
  type Poe1CraftingItemState as CraftItem, type Poe1CraftValidationResult, type Poe1HarvestTag, type Poe1InfluenceType,
} from '@webpob/craft';
import { formatItemToPobText, parseItemText } from '@webpob/codec';
import { getSlotLabel, localizeStatLine, toTraditionalZh, uiText } from '@webpob/i18n';
import { ItemIcon } from '../ItemIcon';
import { CRAFT_DRAFT_MAX_HISTORY, readCraftSession, writeCraftSession } from '../../storage/craftStorage';
import { useWebPobStore } from '../../store/useWebPobStore';
import { calculateBuildInWorker } from '../../workers/calcWorkerClient';
import { addItemToBuild, normalizeActiveBuildSets } from '../../utils/itemBuildTransition';

const slots = [
  'Weapon 1', 'Weapon 2', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt',
  'Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5',
] as const satisfies readonly EquipmentSlotId[];
type Slot = typeof slots[number];
type Side = 'P' | 'S';
type Copy = [zh: string, en: string, zhTw: string];
const panel = 'pob-panel min-w-0 max-w-full space-y-2 p-3';
const heading = 'text-sm font-semibold text-amber-200';
const field = 'pob-input w-full min-w-0 max-w-full px-2 py-1.5';
const button = 'inline-flex min-w-0 max-w-full items-center justify-center gap-1 rounded border px-2 py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-45';
const normal = button + ' border-slate-700 bg-slate-900/70 text-slate-200 enabled:hover:border-amber-400/70 enabled:hover:text-amber-100';
const accent = button + ' border-amber-500/50 bg-amber-400/10 text-amber-200 enabled:hover:bg-amber-400/20';
const badge = 'inline-block rounded border border-current/25 bg-black/25 px-1.5 py-0.5 text-[11px]';
const title: Copy = ['流放之路 1 模拟做装台', 'PoE 1 Crafting Simulator', '流亡黯道 1 模擬做裝台'];
const unavailable: Copy = ['当前无法使用', 'Unavailable for this item', '目前無法使用'];
const empty: Copy = ['没有匹配项', 'No matches', '沒有符合的項目'];
const rarityLabels: Record<CraftItem['rarity'], Copy> = {
  NORMAL: ['普通', 'Normal', '普通'], MAGIC: ['魔法', 'Magic', '魔法'], RARE: ['稀有', 'Rare', '稀有'],
};
const sides: Record<Side, Copy> = { P: ['前缀', 'Prefixes', '前綴'], S: ['后缀', 'Suffixes', '後綴'] };
const pick = (locale: Locale, label: { en: string; zh: string; zhTw: string }) =>
  uiText(locale, label.zh, label.en, label.zhTw);
const matches = (query: string, ...parts: (string | undefined)[]) =>
  parts.join(' ').toLowerCase().includes(query.trim().toLowerCase());

export function poe1SlotMatchesItemClass(slot: EquipmentSlotId, itemClass: string): boolean {
  if (/^Ring [12]$/.test(slot)) return itemClass === 'Ring';
  if (/^Flask [1-5]$/.test(slot)) return /^(?:(?:Life|Mana|Hybrid|Utility) )?Flask$|^Tincture$/.test(itemClass);
  if (slot === 'Weapon 1' || slot === 'Weapon 2') {
    if (/^(Shield|Quiver)$/.test(itemClass)) return slot === 'Weapon 2';
    if (/^(Bow|Staff|Warstaff|Two Handed (Sword|Axe|Mace))$/.test(itemClass)) return slot === 'Weapon 1';
    return /^(One Handed (Sword|Axe|Mace)|Thrusting One Handed Sword|Wand|Sceptre|Claw|Dagger|Rune Dagger)$/.test(itemClass);
  }
  return slots.some(s => s === slot && s === itemClass);
}

function basesFor(ctx: Context, slot: Slot) {
  return Object.keys(ctx.bases).filter(name => {
    const base = ctx.bases[name]!;
    return poe1SlotMatchesItemClass(slot, base.itemType ?? base.itemClass ?? '');
  });
}

function baseLabel(locale: Locale, name: string) {
  const zh = lookupBaseNameZh(name, 'poe1') || '未翻译基底';
  return translated(locale, uiText(locale, zh, name, lookupBaseNameZhTw(name, 'poe1') || toTraditionalZh(zh)),
    uiText(locale, '未翻译基底', 'Unknown base', '未翻譯基底'));
}

// Engine messages and community item text can be incomplete even when the UI is localized.
function translated(locale: Locale, text: string | undefined, fallback: string) {
  const clean = stripPoe2Markup(text ?? '').trim();
  return !clean || (locale !== 'en' && /[a-z]{4,}|[a-z]+_[a-z]+/i.test(clean)) ? fallback : clean;
}

type Lines = Pick<Poe1CraftAffix, 'enLines' | 'zhLines' | 'zhTwLines'>;
export function formatPoe1AffixLines(affix: Lines, locale: Locale): string[] {
  const { enLines, zhLines, zhTwLines } = affix;
  if (locale === 'en') return enLines.map(stripPoe2Markup);
  return Array.from({ length: Math.max(enLines.length, zhLines.length, zhTwLines.length) }, (_, i) => {
    const source = stripPoe2Markup(enLines[i] ?? '');
    const localized = uiText(locale, zhLines[i] ?? '', source, zhTwLines[i] || undefined);
    const fallback = uiText(locale, '未翻译词缀', 'Untranslated modifier', '未翻譯詞綴');
    return translated(locale, localized, '') || translated(locale, localizeStatLine(source, locale, 'poe1'), fallback);
  });
}

function modText(mod: CompactItemModEntry, locale: Locale) {
  return formatPoe1AffixLines({ enLines: mod.s, zhLines: mod.sz ?? [], zhTwLines: mod.stw ?? [] }, locale).join(' · ');
}

const extraTags: Record<string, Copy> = {
  mana: ['魔力', 'Mana', '魔力'], attribute: ['属性', 'Attributes', '屬性'], poison: ['中毒', 'Poison', '中毒'],
  bleed: ['流血', 'Bleeding', '流血'], ailment: ['异常状态', 'Ailments', '異常狀態'], elemental: ['元素', 'Elemental', '元素'],
  minion: ['召唤生物', 'Minions', '召喚物'], aura: ['光环', 'Auras', '光環'], curse: ['诅咒', 'Curses', '詛咒'],
};

export function formatPoe1FossilTags(ids: readonly string[], locale: Locale) {
  const factors = new Map<string, number>();
  for (const fossil of POE1_FOSSIL_DEFS.filter(f => ids.includes(f.id))) {
    for (const tag of fossil.moreTags) factors.set(tag, (factors.get(tag) ?? 1) * fossil.moreMultiplier);
    for (const tag of fossil.noTags) factors.set(tag, 0);
  }
  return Array.from(factors, ([tag, factor]) => {
    const known = POE1_HARVEST_TAGS.find(t => t.id === tag);
    const label = known ? pick(locale, known) : uiText(locale, ...(extraTags[tag] ?? ['其他', 'Other', '其他'] as Copy));
    return `${factor}× ${label}`;
  });
}

export interface Poe1Snapshot {
  craftState: CraftItem;
  targetSlot: Slot;
  consumption: Record<string, number>;
  log: Copy[];
}

export function clonePoe1Checkpoint(snapshot: Poe1Snapshot) {
  return structuredClone(snapshot);
}

function exportedItem(build: Build, state: CraftItem, slot: Slot) {
  // Import can retain the equipped item's ID. Never overwrite it or other saved item sets.
  let id = state.id;
  let serial = 0;
  while (Object.hasOwn(build.items, id)) id = `${state.id}_craft_${++serial}`;
  return { ...exportPoe1CraftingItemToCore(state), id, slotType: slot };
}

export function poe1BuildPreviewItem(build: Build, state: CraftItem, slot: Slot): Build {
  return normalizeActiveBuildSets(addItemToBuild(build, exportedItem(build, state, slot), slot));
}

const POE2_ONLY_PASTE_MARKER = /(?:^\s*(?:Charm Slots|Spirit|精魂|咒符栏位?|护符栏位?|Rune|符文|Soul Core|魂核)\s*[:：]|^\s*(?:Item Class|物品类别)\s*[:：]\s*(?:Crossbows|Quarterstaves|Spears|Flails|Foci|Charms|Soul Cores|Waystones|弩|战杖|长矛|链枷|法器|护符|魂核)|^\s*(?:Sanctified|Twice Corrupted|已圣化|双重腐化|双倍腐化)\s*$|\{(?:desecrated|bloodforged|forgemark:|forgemarkside:|mutated)\})/im;
const POE2_ONLY_MOD_MARKER = /(?:\bto (?:maximum )?Spirit\b|\b(?:increased|reduced) Spirit\b|\bCharm (?:Slots?|Charges?|Effect|Duration)\b|\bRunic Ward\b|\bHeavy Stun\b|\bPresence Area of Effect\b|\bGlory\b|精魂|护符栏|符文结界|重度晕眩)/i;

export function hasPoe2CrossGameMarker(item: Item, rawText?: string): boolean {
  const source = rawText ?? item.rawText ?? '';
  if (source && POE2_ONLY_PASTE_MARKER.test(source)) return true;
  if (item.spiritBase !== undefined || item.charmSlots !== undefined || item.sanctified || item.doubleCorrupted || item.runes?.length) return true;
  const allLines = [...item.implicits, ...item.explicits, ...(item.modLines?.map(m => m.line) ?? [])];
  if (allLines.some(line => POE2_ONLY_MOD_MARKER.test(line))) return true;
  if (item.modLines?.some(m => m.desecrated || m.bloodforged || m.mutated || m.forgemarkId)) return true;
  return false;
}

function imported(ctx: Context, item: Item, preferred: Slot, rawText?: string) {
  if (item.rarity === 'UNIQUE' || !Object.hasOwn(ctx.bases, item.baseName) || hasPoe2CrossGameMarker(item, rawText)) return null;
  const state = importCoreItemToPoe1Crafting(structuredClone(item), ctx);
  const slot = [preferred, ...slots].find(s => poe1SlotMatchesItemClass(s, state.itemClass));
  return slot ? { targetSlot: slot, craftState: { ...state, slotType: slot } } : null;
}

export function startPoe1Workbench(ctx: Context | null, preferred: Slot = 'Ring 1'): Poe1Snapshot | null {
  if (!ctx?.mods.length) return null;
  const targetSlot = [preferred, ...slots].find(s => basesFor(ctx, s).length);
  if (!targetSlot) return null;
  const bases = basesFor(ctx, targetSlot);
  const base = bases.includes('Amethyst Ring') ? 'Amethyst Ring' : bases[0]!;
  return {
    targetSlot, craftState: createBlankPoe1CraftingItem(base, ctx, { slotType: targetSlot, itemLevel: 86 }),
    consumption: {}, log: [],
  };
}

type Timeline = { past: Poe1Snapshot[]; current: Poe1Snapshot; future: Poe1Snapshot[] };

type Checkpoint = { label: string; snapshot: Poe1Snapshot; damage?: number };
type StoredSession = Timeline & { checkpoints: Checkpoint[] };
const SESSION_KEY = 'webpob.craftSession.poe1.v1';

function validSnapshot(snapshot: Poe1Snapshot, ctx: Context): boolean {
  const item = snapshot?.craftState;
  const lines = (value: unknown) => Array.isArray(value) && value.every(line => typeof line === 'string');
  const mod = (value: Poe1CraftAffix | CraftItem['exarchImplicit']) => !!value && typeof value.modId === 'string'
    && lines(value.enLines) && lines(value.zhLines) && lines(value.zhTwLines) && Array.isArray(value.rolls);
  const affixes = (list: Poe1CraftAffix[]) => Array.isArray(list) && list.every(mod);
  return !!item && slots.includes(snapshot.targetSlot) && Object.hasOwn(ctx.bases, item.baseName)
    && typeof item.id === 'string' && typeof item.name === 'string' && poe1SlotMatchesItemClass(snapshot.targetSlot, item.itemClass)
    && Number.isInteger(item.itemLevel) && item.itemLevel >= 1 && item.itemLevel <= 100
    && Object.hasOwn(rarityLabels, item.rarity) && Number.isFinite(item.quality)
    && lines(item.influences) && lines(item.implicits) && (!item.corruptedImplicits || lines(item.corruptedImplicits))
    && affixes(item.prefixes) && affixes(item.suffixes) && (!item.pendingVeiled || affixes(item.pendingVeiled.choices))
    && (!item.exarchImplicit || mod(item.exarchImplicit)) && (!item.eaterImplicit || mod(item.eaterImplicit))
    && !!snapshot.consumption && typeof snapshot.consumption === 'object' && Object.values(snapshot.consumption).every(Number.isFinite)
    && Array.isArray(snapshot.log) && snapshot.log.every(entry => lines(entry) && entry.length === 3);
}

export function readPoe1CraftSession(ctx: Context, initial: Poe1Snapshot): StoredSession {
  const raw = readCraftSession(SESSION_KEY) as Partial<StoredSession> | null;
  const checkpoints = Array.isArray(raw?.checkpoints) ? raw.checkpoints.filter(entry =>
    typeof entry?.label === 'string' && validSnapshot(entry.snapshot, ctx)
    && (entry.damage == null || Number.isFinite(entry.damage))).slice(0, 5) : [];
  if (!raw?.current || !validSnapshot(raw.current, ctx)) return { current: initial, past: [], future: [], checkpoints };
  const valid = (snapshot: Poe1Snapshot) => validSnapshot(snapshot, ctx);
  return {
    current: raw.current, checkpoints,
    past: Array.isArray(raw.past) ? raw.past.slice(-CRAFT_DRAFT_MAX_HISTORY).filter(valid) : [],
    future: Array.isArray(raw.future) ? raw.future.slice(0, CRAFT_DRAFT_MAX_HISTORY).filter(valid) : [],
  };
}

export function writePoe1CraftSession({ past, current, future }: Timeline, checkpoints: Checkpoint[]) {
  writeCraftSession(SESSION_KEY, {
    current, checkpoints: checkpoints.slice(0, 5),
    past: past.slice(-CRAFT_DRAFT_MAX_HISTORY), future: future.slice(0, CRAFT_DRAFT_MAX_HISTORY),
  });
}

export function poe1HistoryStep(history: Timeline, step: 'undo' | 'redo' | Poe1Snapshot): Timeline {
  const { past, current, future } = history;
  if (step === 'undo') return past.length
    ? { past: past.slice(0, -1), current: past.at(-1)!, future: [current, ...future] } : history;
  if (step === 'redo') return future.length
    ? { past: [...past, current], current: future[0]!, future: future.slice(1) } : history;
  return { past: [...past.slice(-99), current], current: step, future: [] };
}

const dps = (result: CalcOutput) => result.offence.fullDps ?? result.offence.totalDps;
const signed = (n: number, precision = 0) => (n > 0 ? '+' : '') + n.toFixed(precision);
const pct = (before: number, after: number) => before > 0 ? signed((after - before) * 100 / before, 1) + '%' : '—';
const deltaColor = (n: number) => n > 0 ? 'text-emerald-300' : n < 0 ? 'text-rose-300' : 'text-slate-300';

function usePreview(build: Build, snapshot: Poe1Snapshot, ctx: Context, locale: Locale) {
  const [result, setResult] = useState<{
    build: Build; snapshot: Poe1Snapshot; current?: CalcOutput; choices?: (CalcOutput | null)[];
  }>();
  useEffect(() => {
    let cancelled = false;
    const { craftState, targetSlot } = snapshot;
    async function compare() {
      const calculate = (state: CraftItem) => calculateBuildInWorker(poe1BuildPreviewItem(build, state, targetSlot), locale);
      try {
        const current = await calculate(craftState);
        if (cancelled) return;
        setResult({ build, snapshot, current });
        if (!craftState.pendingVeiled) return;
        const choices = await Promise.all(craftState.pendingVeiled.choices.map(async (_, choiceIndex) => {
          const pick = applyPoe1CraftAction(craftState, { kind: 'pick_veiled', choiceIndex }, ctx);
          return pick.ok ? calculate(pick.nextState).catch(() => null) : null;
        }));
        if (!cancelled) setResult({ build, snapshot, current, choices });
      } catch {
        if (!cancelled) setResult({ build, snapshot });
      }
    }
    const timer = setTimeout(compare, 100);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [build, snapshot, ctx, locale]);
  return result?.build === build && result.snapshot === snapshot ? result : undefined;
}

type Session = { locale: Locale; ctx: Context; state: CraftItem; run: (action: Action) => void };
function reason(locale: Locale, validation: Poe1CraftValidationResult) {
  return translated(locale, uiText(locale, validation.reasonZh ?? '', validation.reasonEn ?? '', validation.reasonZhTw), uiText(locale, ...unavailable));
}

function CraftButton({ session, action, children, hint, className = normal, label }: {
  session: Session; action: Action; children: ReactNode; hint?: string; className?: string; label?: string;
}) {
  const { state, locale, ctx, run } = session;
  const validation = validatePoe1CraftAction(state, action, ctx);
  const tip = validation.valid ? hint ?? label : reason(locale, validation);
  return <button type="button" className={className} disabled={!validation.valid} title={tip} aria-label={label}
    aria-pressed={action.kind === 'set_influences' ? action.influences.length < state.influences.length : undefined}
    onClick={() => run(action)}>{children}</button>;
}

function CurrencyGrid({ session, eldritch = false }: { session: Session; eldritch?: boolean }) {
  const { locale } = session;
  const currencies = eldritch
    ? POE1_ELDRITCH_CURRENCY_DEFS.map(def => ({ def, action: { kind: 'eldritch_currency', id: def.id } as const }))
    : [
        ...POE1_CURRENCY_DEFS.map(def => ({ def, action: { kind: 'currency', id: def.id } as const })),
        ...POE1_CONQUEROR_EXALT_DEFS.map(def => ({ def, action: { kind: 'conqueror_exalt', influence: def.influence } as const })),
      ];
  return <div className="grid min-w-0 grid-cols-2 gap-1.5">
    {currencies.map(({ def, action }) =>
      <CraftButton key={def.id} session={session} action={action}
        hint={uiText(locale, def.descZh, def.descEn, def.descZhTw)}>
        {pick(locale, def)}
      </CraftButton>)}
  </div>;
}

function essenceLabel(locale: Locale, essence: CompactEssenceEntry) {
  return translated(locale, uiText(locale, essence.zh ?? '', essence.en, essence.zhTw),
    uiText(locale, '精华', 'Essence', '精髓') + ' · ' + essence.lv);
}

const essenceTiers: Record<NonNullable<CompactEssenceEntry['tier']>, Copy> = {
  lesser: ['低阶', 'Lesser', '低階'], normal: ['普通', 'Normal', '普通'], greater: ['高阶', 'Greater', '高階'],
  perfect: ['完美', 'Perfect', '完美'], corrupted: ['腐化', 'Corrupted', '汙染'],
};

function EssenceList({ session }: { session: Session }) {
  const { state, ctx, locale } = session;
  const [query, setQuery] = useState('');
  const [tier, setTier] = useState('');
  const options = ctx.essences.flatMap(essence => {
    const id = essence.mods[state.itemClass] ?? essence.mods[state.itemClass.replaceAll(' ', '')] ?? essence.mods[state.slotType]
      ?? essence.mods[state.slotType.replace(/ [1-5]$/, '')];
    const mod = id && ctx.modById.get(id);
    return mod ? [{ essence, mod }] : [];
  });
  const levels = [...new Set(options.map(o => o.essence.tier ?? o.essence.lv))];
  const results = options.filter(({ essence, mod }) => (!tier || String(essence.tier ?? essence.lv) === tier)
    && matches(query, essence.en, essence.zh, essence.zhTw, modText(mod, locale), ...mod.s));
  return <>
    <input className={field} type="search" placeholder={uiText(locale, '搜索精华或词缀', 'Search essences or modifiers', '搜尋精髓或詞綴')}
      value={query} onChange={e => setQuery(e.target.value)} />
    <select className={field} value={tier} onChange={e => setTier(e.target.value)}>
      <option value="">{uiText(locale, '所有精华等级', 'All essence tiers', '所有精髓等級')}</option>
      {levels.map(level => <option key={level} value={level}>
        {typeof level === 'number' ? level : uiText(locale, ...essenceTiers[level])}
      </option>)}
    </select>
    <div className="grid max-h-[50vh] gap-1 overflow-y-auto">
      {!results.length && uiText(locale, ...empty)}
      {results.map(({ essence, mod }) => <CraftButton key={essence.id} session={session} action={{ kind: 'essence', id: essence.id }}
        className={normal + ' flex-col items-start text-left'}>
        <span className="text-amber-100">{essenceLabel(locale, essence)}</span>
        <span className="text-indigo-300">{modText(mod, locale)}</span>
      </CraftButton>)}
    </div>
  </>;
}

function Harvest({ session }: { session: Session }) {
  const { locale } = session;
  const [tag, setTag] = useState<Poe1HarvestTag>('life');
  const modes = [
    ['reforge', '重铸', 'Reforge', '重鑄'],
    ['reforge_more_likely', '重铸，更易出现同类词缀', 'Reforge More Likely', '重鑄，更易出現同類詞綴'],
    ['augment', '增幅（添加并移除）', 'Augment (add/remove)', '增幅（新增並移除）'],
  ] as const;
  return <div className="grid gap-2">
    <select className={field} value={tag} onChange={e => setTag(e.target.value as Poe1HarvestTag)}>
      {POE1_HARVEST_TAGS.map(t => <option value={t.id} key={t.id}>{pick(locale, t)}</option>)}
    </select>
    {modes.map(([mode, zh, en, tw]) => <CraftButton key={mode} session={session} action={{ kind: 'harvest', mode, tag }}>
      {uiText(locale, zh, en, tw)}
    </CraftButton>)}
    <p className="text-slate-400">{uiText(locale,
      '重铸保证所选标签。增幅会新增一条该标签词缀并移除一条可变词缀。锁前、锁后及禁用标签工艺会限制可变词缀。',
      'Reforge guarantees the selected tag. Augment adds a tagged modifier and removes a changeable one. Side locks and blocked tags restrict eligible modifiers.',
      '重鑄保證所選標籤。增幅會新增一條該標籤詞綴並移除一條可變詞綴。鎖前、鎖後及禁用標籤工藝會限制可變詞綴。')}</p>
  </div>;
}

const metamods: [RegExp, Copy][] = [
  [/prefixes cannot be changed/i, ['前缀无法被改变', 'Prefixes Cannot Be Changed', '前綴無法被改變']],
  [/suffixes cannot be changed/i, ['后缀无法被改变', 'Suffixes Cannot Be Changed', '後綴無法被改變']],
  [/cannot roll attack/i, ['无法骰出攻击词缀', 'Cannot roll Attack Modifiers', '無法骰出攻擊詞綴']],
  [/cannot roll caster/i, ['无法骰出法术词缀', 'Cannot roll Caster Modifiers', '無法骰出法術詞綴']],
  [/up to 3 crafted/i, ['最多可有 3 条工艺词缀', 'Can have up to 3 Crafted Modifiers', '最多可有 3 條工藝詞綴']],
];

const eldritchNames = {
  exarch: ['炙阳 · 余烬', 'Exarch · Ember', '熾陽 · 餘燼'],
  eater: ['灭界 · 灵液', 'Eater · Ichor', '滅界 · 靈液'],
} satisfies Record<string, Copy>;

function Bench({ session }: { session: Session }) {
  const { state, ctx, locale } = session;
  const [query, setQuery] = useState('');
  const crafts = useMemo(() => listPoe1BenchCrafts(state, ctx), [state, ctx]);
  const results = crafts.filter(m => matches(query, ...m.s, ...(m.sz ?? []), ...(m.stw ?? []), modText(m, locale)));
  const exMin = state.exarchImplicit ? (state.exarchImplicit.tierAmbiguous && state.exarchImplicit.candidateTiers?.length ? state.exarchImplicit.candidateTiers[0]! : state.exarchImplicit.tier) : 0;
  const exMax = state.exarchImplicit ? (state.exarchImplicit.tierAmbiguous && state.exarchImplicit.candidateTiers?.length ? state.exarchImplicit.candidateTiers.at(-1)! : state.exarchImplicit.tier) : 0;
  const eaMin = state.eaterImplicit ? (state.eaterImplicit.tierAmbiguous && state.eaterImplicit.candidateTiers?.length ? state.eaterImplicit.candidateTiers[0]! : state.eaterImplicit.tier) : 0;
  const eaMax = state.eaterImplicit ? (state.eaterImplicit.tierAmbiguous && state.eaterImplicit.candidateTiers?.length ? state.eaterImplicit.candidateTiers.at(-1)! : state.eaterImplicit.tier) : 0;
  const dominance = exMin > eaMax ? 1 : eaMin > exMax ? -1 : (state.exarchImplicit?.tierAmbiguous || state.eaterImplicit?.tierAmbiguous) ? null : 0;
  return <>
    <h3 className={heading}>{uiText(locale, '大师工艺', 'Metamods', '大師工藝')}</h3>
    <div className="grid gap-1">
      {metamods.map(([pattern, label]) => {
        const mod = crafts.find(m => pattern.test(m.s.join(' ')));
        return mod
          ? <CraftButton key={label[1]} session={session} action={{ kind: 'bench_craft', modId: mod.id }}>{uiText(locale, ...label)}</CraftButton>
          : <button key={label[1]} className={normal} disabled title={uiText(locale, ...unavailable)}>{uiText(locale, ...label)}</button>;
      })}
      <CraftButton session={session} action={{ kind: 'remove_crafted' }} className={accent}>
        {uiText(locale, '移除工艺词缀', 'Remove Crafted Modifiers', '移除工藝詞綴')}
      </CraftButton>
    </div>
    {['Helmet', 'Body Armour', 'Gloves', 'Boots'].includes(state.itemClass) && <>
      <h3 className={heading}>{uiText(locale, '古灵基底', 'Eldritch implicits', '古靈基底')}</h3>
      <span className={badge}>{dominance === null ? uiText(locale, '阶位待确认', 'Tier ambiguous', '階級待確認')
        : dominance > 0 ? uiText(locale, '炙阳主导 → 前缀', 'Exarch dominant → Prefixes', '熾陽主導 → 前綴')
        : dominance < 0 ? uiText(locale, '灭界主导 → 后缀', 'Eater dominant → Suffixes', '滅界主導 → 後綴')
          : uiText(locale, '势均力敌', 'Equal', '勢均力敵')}</span>
      {(['exarch', 'eater'] as const).map(kindType => <div key={kindType} className={kindType === 'exarch' ? 'text-orange-300' : 'text-sky-300'}>
        {uiText(locale, ...eldritchNames[kindType])}
        <div className="mt-1 grid grid-cols-4 gap-1">
          {([1, 2, 3, 4] as const).map(tier => <CraftButton key={tier} session={session} action={{ kind: 'eldritch_implicit', kindType, tier }}
            label={uiText(locale, ...eldritchNames[kindType]) + ' T' + tier}>T{tier}</CraftButton>)}
        </div>
      </div>)}
      <CurrencyGrid session={session} eldritch />
    </>}
    <input type="search" className={field} placeholder={uiText(locale, '搜索全部工艺', 'Search all bench crafts', '搜尋全部工藝')}
      value={query} onChange={e => setQuery(e.target.value)} />
    <div className="grid max-h-72 gap-1 overflow-y-auto">
      {!results.length && uiText(locale, ...empty)}
      {results.map(m => <CraftButton key={m.id} session={session} action={{ kind: 'bench_craft', modId: m.id }}>
        {modText(m, locale)}
      </CraftButton>)}
    </div>
  </>;
}

const tools = {
  orbs: ['通货', 'Orbs', '通貨'], essences: ['精华', 'Essences', '精髓'], fossils: ['化石', 'Fossils', '化石'],
  harvest: ['丰收', 'Harvest', '豐收'], bench: ['工艺台与古灵', 'Bench & Eldritch', '工藝台與古靈'],
} satisfies Record<string, Copy>;
type Tool = keyof typeof tools;

export function Poe1CraftTools({ session, tool, select, fossils, setFossils }: {
  session: Session; tool: Tool; select: (tool: Tool) => void; fossils: string[]; setFossils: (ids: string[]) => void;
}) {
  const { locale } = session;
  return <section data-testid="poe1-craft-tools" className={panel}>
    <div className="flex flex-wrap gap-1">
      {(Object.keys(tools) as Tool[]).map(id => <button key={id} aria-pressed={id === tool} onClick={() => select(id)}
        className={id === tool ? accent : normal}>{uiText(locale, ...tools[id])}</button>)}
    </div>
    {tool === 'orbs' && <CurrencyGrid session={session} />}
    {tool === 'essences' && <EssenceList session={session} />}
    {tool === 'harvest' && <Harvest session={session} />}
    {tool === 'bench' && <Bench session={session} />}
    {tool === 'fossils' && <>
      <h3 className={heading}>{uiText(locale, '共振器', 'Resonator', '共振器')} · {fossils.length}/4</h3>
      <div className="grid grid-cols-2 gap-1">
        {POE1_FOSSIL_DEFS.map(f => {
          const active = fossils.includes(f.id);
          return <button key={f.id} className={active ? accent : normal} aria-pressed={active}
            title={uiText(locale, f.descZh, f.descEn, f.descZhTw)} disabled={!active && fossils.length >= 4}
            onClick={() => setFossils(active ? fossils.filter(id => id !== f.id) : [...fossils, f.id])}>{pick(locale, f)}</button>;
        })}
      </div>
      <div className="flex flex-wrap gap-1">{formatPoe1FossilTags(fossils, locale).map(tag =>
        <span key={tag} className={badge + (tag.startsWith('0×') ? ' text-rose-300' : ' text-emerald-300')}>{tag}</span>)}</div>
      <CraftButton className={accent + ' w-full'} session={session} action={{ kind: 'fossil', fossilIds: fossils }}>
        {uiText(locale, '使用共振器', 'Apply Resonator', '使用共振器')}
      </CraftButton>
    </>}
  </section>;
}

function odds(p: number) {
  return Number((p * 100).toPrecision(5)) + '%';
}

function ModPool({ session, fossilIds }: { session: Session; fossilIds: string[] }) {
  const { locale, ctx, state } = session;
  const [side, setSide] = useState<Side | 'all'>('all');
  const [query, setQuery] = useState('');
  const report = useMemo(() => computePoe1PoolProbabilities(state, ctx, {
    allowedSides: side === 'all' ? ['P', 'S'] : [side], fossilIds,
  }), [ctx, state, side, fossilIds]);
  const groups = [...report.prefixGroups, ...report.suffixGroups].filter(group =>
    group.tiers.length && (!query || group.tiers.some(({ mod }) =>
      matches(query, ...mod.s, ...(mod.sz ?? []), ...(mod.stw ?? []), mod.a, modText(mod, locale)))));
  const exact = groups.length > 0 && groups.every(group => group.confidence === 'ggg_exact');
  const [expanded, setExpanded] = useState<string[]>([]);
  return <section data-testid="poe1-craft-pool" className={panel}>
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h2 className={heading}>{uiText(locale, '词缀池', 'Mod Pool', '詞綴池')}</h2>
      <span className={badge + ' text-emerald-300'}>{exact ? uiText(locale, 'GGG 官方权重', 'Official GGG weights', 'GGG 官方權重') : uiText(locale, '总权重', 'Total weight', '總權重')} · {report.totalWeight}</span>
    </div>
    {!!fossilIds.length && <p className="text-amber-200">{formatPoe1FossilTags(fossilIds, locale).join(' · ')}</p>}
    <input className={field} type="search" placeholder={uiText(locale, '搜索词缀', 'Search modifiers', '搜尋詞綴')}
      value={query} onChange={e => setQuery(e.target.value)} />
    <div className="grid grid-cols-3 gap-1">
      {(['all', 'P', 'S'] as const).map(key =>
        <button key={key} className={side === key ? accent : normal} aria-pressed={side === key} onClick={() => setSide(key)}>
          {key === 'all' ? uiText(locale, '全部', 'All', '全部') : uiText(locale, ...sides[key])}
        </button>)}
    </div>
    <p className="text-slate-400">{uiText(locale, '展开查看阶位、等级、权重与概率。＋ 沙盒添加。', 'Expand for tier, level, weight and odds. ＋ adds in sandbox.', '展開查看階級、等級、權重與機率。＋ 沙盒新增。')}</p>
    <div className="max-h-[60vh] divide-y divide-slate-700/60 overflow-y-auto">
      {!groups.length && uiText(locale, ...empty)}
      {groups.map(group => {
        const key = group.side + group.group;
        const open = expanded.includes(key);
        return <div key={key}>
          <button className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 py-2 text-left hover:bg-slate-800"
            aria-expanded={open} onClick={() => setExpanded(open ? expanded.filter(k => k !== key) : [...expanded, key])}>
            <span className={group.side === 'P' ? 'text-amber-300' : 'text-teal-300'}>{locale === 'en' ? group.side : uiText(locale, ...sides[group.side])[0]}</span>
            <span>{modText(group.tiers[0]!.mod, locale)}</span>
            <span className="text-right text-sky-200">{odds(group.motherProbability)}<br /><small className="text-slate-400">{group.totalWeight} {open ? '▴' : '▾'}</small></span>
          </button>
          {open && group.tiers.map(tier => <div key={tier.mod.id} data-confidence={tier.confidence} className="mb-1 rounded bg-black/30 p-2">
            <div className="flex flex-wrap items-center gap-2 text-slate-300">
              <b className="text-amber-200">T{tier.tierRank}</b>
              {uiText(locale, '等级', 'Lv.', '等級')} {tier.mod.lv}
              <span>{tier.baseWeight}{tier.effectiveWeight !== tier.baseWeight && ' → ' + tier.effectiveWeight}</span>
              <span className="text-sky-200">{odds(tier.probability)}</span>
              <CraftButton className={accent + ' ml-auto'} session={session}
                label={uiText(locale, '沙盒添加词缀', 'Sandbox add modifier', '沙盒新增詞綴')}
                action={{ kind: 'sandbox_add_mod', modId: tier.mod.id, side: tier.side, tierRank: tier.tierRank }}><Plus size={13} /></CraftButton>
            </div>
            {modText(tier.mod, locale)}
          </div>)}
        </div>;
      })}
    </div>
  </section>;
}

function ItemCard({ session }: { session: Session }) {
  const { locale, state } = session;
  const color = { NORMAL: 'text-zinc-100', MAGIC: 'text-blue-300', RARE: 'text-yellow-200' }[state.rarity];
  const implicitLines = (enLines: string[]) => formatPoe1AffixLines({ enLines, zhLines: [], zhTwLines: [] }, locale).join(' · ');
  return <section data-testid="poe1-craft-item-card" className={panel}>
    <div className="flex items-center gap-3 rounded bg-gradient-to-r from-black/50 to-slate-900/60 p-2">
      <ItemIcon game="poe1" item={state} size="lg" decorative />
      <div className="min-w-0">
        <h2 className={'text-base font-bold ' + color}>{baseLabel(locale, state.baseName)}</h2>
        <div className="flex flex-wrap gap-x-2">
          <span className={color}>{uiText(locale, ...rarityLabels[state.rarity])}</span>
          {uiText(locale, '物品等级', 'Item Level', '物品等級')} {state.itemLevel}
          <span>{uiText(locale, '品质', 'Quality', '品質')} {state.quality}%</span>
        </div>
        {state.influences.map(id => <span key={id} className={badge + ' text-fuchsia-200'}>{pick(locale, POE1_INFLUENCE_LABELS[id])}</span>)}
      </div>
    </div>
    {state.implicits.length > 0 && <p className="text-indigo-200">{implicitLines(state.implicits)}</p>}
    {state.corruptedImplicits?.length ? <p className="text-rose-300">{implicitLines(state.corruptedImplicits)}</p> : null}
    {[state.exarchImplicit, state.eaterImplicit].map(implicit => implicit && <p key={implicit.kind}
      className={implicit.kind === 'exarch' ? 'text-orange-300' : 'text-cyan-300'}>
      <span className={badge}>{uiText(locale, ...eldritchNames[implicit.kind])} {implicit.tierAmbiguous && implicit.candidateTiers?.length
        ? `T${implicit.candidateTiers[0]}–T${implicit.candidateTiers.at(-1)}?`
        : `T${implicit.tier}`}</span> {formatPoe1AffixLines(implicit, locale).join(' · ')}
    </p>)}
    {(['P', 'S'] as const).map(side => {
      const rows = side === 'P' ? state.prefixes : state.suffixes;
      return <div key={side} className="space-y-1 border-t border-slate-700 pt-2">
        <h3 className={side === 'P' ? 'text-amber-200' : 'text-teal-200'}>{uiText(locale, ...sides[side])} · {rows.length}</h3>
        {rows.map(affix => <div key={affix.uid} className="flex items-center gap-1 rounded bg-black/20 p-1.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap gap-1 text-amber-200">
              {affix.tierRank && <span className={badge}>T{affix.tierRank}</span>}
              {affix.isFractured && <span className={badge}>{uiText(locale, '分裂', 'Fractured', '破裂')}</span>}
              {affix.isCrafted && <span className={badge}>{uiText(locale, '工艺', 'Crafted', '工藝')}</span>}
              {affix.isVeiled && <span className={badge}>{uiText(locale, '隐匿', 'Veiled', '隱匿')}</span>}
              {affix.isEssence && <span className={badge}>{uiText(locale, '精华', 'Essence', '精髓')}</span>}
              {affix.isInfluence && <span className={badge}>{pick(locale, POE1_INFLUENCE_LABELS[affix.isInfluence])}</span>}
            </div>
            <span className={affix.isFractured ? 'text-amber-300' : affix.isCrafted ? 'text-sky-200' : 'text-indigo-300'}>
              {formatPoe1AffixLines(affix, locale).join(' · ')}
            </span>
          </div>
          <CraftButton session={session} action={{ kind: 'sandbox_toggle_fracture', uid: affix.uid }}
            label={uiText(locale, '沙盒切换分裂锁定', 'Sandbox toggle fracture', '沙盒切換破裂鎖定')}>
            {affix.isFractured ? <Lock size={13} /> : <Unlock size={13} />}
          </CraftButton>
          <CraftButton session={session} action={{ kind: 'sandbox_remove_mod', uid: affix.uid }}
            label={uiText(locale, '沙盒移除词缀', 'Sandbox remove modifier', '沙盒移除詞綴')}><X size={13} /></CraftButton>
        </div>)}
      </div>;
    })}
    {state.corrupted && <p className="rounded bg-red-950/50 p-2 text-center font-bold text-red-400">{uiText(locale, '已腐化', 'Corrupted', '已汙染')}</p>}
    {state.mirrored && <p className="rounded bg-sky-950/50 p-2 text-center font-bold text-sky-300">{uiText(locale, '已复制', 'Mirrored', '已複製')}</p>}
    {state.synthesised && <p className="rounded bg-indigo-950/50 p-2 text-center font-bold text-indigo-300">{uiText(locale, '追忆物品', 'Synthesised', '追憶物品')}</p>}
    {state.fracturedItem && <p className="rounded bg-amber-950/50 p-2 text-center font-bold text-amber-300">{uiText(locale, '分裂物品', 'Fractured', '破裂物品')}</p>}
  </section>;
}

function BaseControls({ session, slot, change }: {
  session: Session; slot: Slot; change: (state: CraftItem, target: Slot, log: Copy) => void;
}) {
  const { state, locale, ctx } = session;
  const [query, setQuery] = useState('');
  const [level, setLevel] = useState(String(state.itemLevel));
  useEffect(() => setLevel(String(state.itemLevel)), [state.itemLevel]);
  const bases = useMemo(() => basesFor(ctx, slot).map(name => ({
    name, label: baseLabel(locale, name), zh: lookupBaseNameZh(name, 'poe1'), tw: baseLabel('zh-TW', name),
  })), [ctx, slot, locale]);
  const filtered = bases.filter(base => matches(query, base.name, base.zh, base.tw));
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const baseTitle = uiText(locale, '搜索基底', 'Search bases', '搜尋基底');
  function blank(base: string, target: Slot, rarity: CraftItem['rarity']) {
    if (!base) return;
    const next = createBlankPoe1CraftingItem(base, ctx, {
      slotType: target, rarity, itemLevel: state.itemLevel, influences: base === state.baseName ? state.influences : [],
    });
    change(next, target, ['新建基底', 'New base', '建立基底']);
    setQuery('');
    setOpen(false);
  }
  function updateLevel() {
    const value = Math.max(1, Math.min(100, Math.round(Number(level) || state.itemLevel)));
    setLevel(String(value));
    if (value !== state.itemLevel) change({ ...state, itemLevel: value }, slot, ['调整物品等级', 'Change item level', '調整物品等級']);
  }
  const incompatible = !!state.exarchImplicit || !!state.eaterImplicit || !!state.synthesised || !!state.fracturedItem || !!state.mirrored || [...state.prefixes, ...state.suffixes].some(a => a.isFractured);
  return <div className={panel}>
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_5rem] items-end gap-2 md:grid-cols-[9rem_minmax(0,1fr)_5rem_auto]">
      <label>{uiText(locale, '装备栏', 'Slot', '裝備欄')}
        <select className={field} value={slot} onChange={event => {
          const next = event.target.value as Slot;
          if (poe1SlotMatchesItemClass(next, state.itemClass)) {
            change({ ...state, slotType: next }, next, ['更换装备栏', 'Change slot', '更換裝備欄']);
          } else blank(basesFor(ctx, next)[0]!, next, 'NORMAL');
        }}>
          {slots.map(s => <option key={s} value={s}>{getSlotLabel(locale, s)}</option>)}
        </select>
      </label>
      <div className="relative col-span-2 min-w-0 md:col-span-1" onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget)) { setOpen(false); setQuery(''); }
      }}>
        <label>{baseTitle}
          <input role="combobox" aria-controls="poe1-base-options" aria-expanded={open} aria-autocomplete="list"
            aria-activedescendant={open && filtered[index] ? 'poe1-base-' + index : undefined}
            className={field} value={open ? query : baseLabel(locale, state.baseName)} placeholder={baseLabel(locale, state.baseName)}
            onFocus={() => { setOpen(true); setIndex(0); }} onClick={() => setOpen(true)}
            onChange={e => { setQuery(e.target.value); setOpen(true); setIndex(0); }}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') { setOpen(false); setQuery(''); }
              if (e.key === 'Enter' && open && filtered[index]) blank(filtered[index].name, slot, 'NORMAL');
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const next = Math.max(0, Math.min(filtered.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)));
                setOpen(true); setIndex(next);
                document.getElementById('poe1-base-' + next)?.scrollIntoView({ block: 'nearest' });
              }
            }} />
        </label>
        {open && <div id="poe1-base-options" role="listbox" className="absolute z-20 max-h-56 w-full overflow-auto rounded border border-slate-600 bg-slate-950 shadow-xl">
          {!filtered.length && <p className="p-2">{uiText(locale, ...empty)}</p>}
          {filtered.map(({ name, label }, i) => <button key={name} id={'poe1-base-' + i} role="option" aria-selected={index === i}
            tabIndex={-1} className="block w-full px-2 py-1.5 text-left hover:text-amber-200 aria-selected:bg-slate-800"
            onMouseDown={e => e.preventDefault()} onClick={() => blank(name, slot, 'NORMAL')}>{label}</button>)}
        </div>}
      </div>
      <label className="col-start-2 row-start-1 md:col-auto md:row-auto">{uiText(locale, '物等', 'iLvl', '物等')}
        <input className={field} type="number" min={1} max={100} value={level} onChange={e => setLevel(e.target.value)}
          onBlur={updateLevel} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      </label>
      <div className="col-span-2 flex flex-wrap gap-1 md:col-span-1">
        {(['NORMAL', 'MAGIC', 'RARE'] as const).map(rarity => {
          const disabled = rarity === 'RARE' && (state.itemClass === 'Flask' || state.itemClass === 'Tincture');
          return <button key={rarity} className={normal} disabled={disabled}
            title={uiText(locale, '重置为空白基底', 'Reset to blank base', '重設為空白基底')}
            onClick={() => blank(state.baseName, slot, rarity)}>{rarity === 'NORMAL' ? uiText(locale, '白装', 'White', '白裝') : uiText(locale, ...rarityLabels[rarity])}</button>;
        })}
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-1">
      <span className="mr-1 text-slate-400">{uiText(locale, '势力', 'Influence', '勢力')} {state.influences.length}/2</span>
      {(Object.keys(POE1_INFLUENCE_LABELS) as Poe1InfluenceType[]).map(id => {
        const active = state.influences.includes(id);
        const label = pick(locale, POE1_INFLUENCE_LABELS[id]);
        if (!active && (incompatible || state.influences.length >= 2)) return <button key={id} disabled className={normal}>{label}</button>;
        const influences = active ? state.influences.filter(i => i !== id) : [...state.influences, id];
        return <CraftButton key={id} session={session} className={active ? accent : normal} action={{ kind: 'set_influences', influences }}>{label}</CraftButton>;
      })}
      <span className="text-slate-400">{uiText(locale, '势力与古灵基底、分裂词缀互斥。', 'Influence excludes Eldritch implicits and fractured modifiers.', '勢力與古靈基底、破裂詞綴互斥。')}</span>
    </div>
  </div>;
}

type Preview = ReturnType<typeof usePreview>;
const resists = {
  fire: ['火焰', 'Fire', '火焰'], cold: ['冰霜', 'Cold', '冰冷'], lightning: ['闪电', 'Lightning', '閃電'], chaos: ['混沌', 'Chaos', '混沌'],
} satisfies Record<string, Copy>;
function Impact({ locale, base, preview, equip, slot, pending }: {
  locale: Locale; base?: CalcOutput; preview: Preview; equip: () => void; slot: Slot; pending: boolean;
}) {
  const next = preview?.current;
  const stats = base && next ? [
    [uiText(locale, '总秒伤', 'Full DPS', '總秒傷'), dps(base), dps(next)],
    [uiText(locale, '有效血池', 'EHP', '有效血池'), base.defence.effectiveHitPool, next.defence.effectiveHitPool],
    [uiText(locale, '生命', 'Life', '生命'), base.defence.life, next.defence.life],
    [uiText(locale, '护盾', 'ES', '護盾'), base.defence.energyShield, next.defence.energyShield],
    [uiText(locale, '魔力', 'Mana', '魔力'), base.defence.mana, next.defence.mana],
  ] as const : [];
  return <section className={panel} data-testid="poe1-craft-build-delta">
    <h2 className={heading}>{uiText(locale, '构筑变化', 'Live build impact', '流派變化')}</h2>
    {base && next ? <>
      <div className="grid grid-cols-2 gap-1">
        {stats.map(([label, before, after], i) => <div key={label} className="rounded bg-black/25 p-2">
          {label} <b className={deltaColor(after - before)}>{signed(after - before)} {i < 2 && pct(before, after)}</b>
        </div>)}
      </div>
      <h3 className="text-slate-400">{uiText(locale, '抗性 / 上限', 'Resistance / cap', '抗性 / 上限')}</h3>
      <div className="grid grid-cols-2 gap-1">
        {(Object.keys(resists) as (keyof typeof resists)[]).map(element => {
          const value = next.defence[`${element}Resist`];
          const cap = next.defence[`${element}MaxResist`];
          const delta = value - base.defence[`${element}Resist`];
          return <div key={element}>{uiText(locale, ...resists[element])} <span className={deltaColor(delta)}>{signed(delta)}%</span>{' '}
            <span className={badge + (value >= cap ? ' text-emerald-300' : ' text-amber-300')}>{value}/{cap}%</span>
          </div>;
        })}
      </div>
    </> : <p>{preview && !next ? uiText(locale, '无法计算预览', 'Preview unavailable', '無法計算預覽') : uiText(locale, '计算中…', 'Calculating…', '計算中…')}</p>}
    <button className={accent + ' w-full'} disabled={pending} onClick={equip}>
      {uiText(locale, '将成品装备至', 'Equip Crafted Item to', '將成品裝備至')} {getSlotLabel(locale, slot)}
    </button>
  </section>;
}

function VeiledPicker({ session, preview, base }: { session: Session; preview: Preview; base?: CalcOutput }) {
  const { locale, state } = session;
  if (!state.pendingVeiled) return null;
  return <section className={panel}>
    <h2 className={heading}>{uiText(locale, '揭露一条隐匿词缀', 'Unveil one modifier', '揭露一條隱匿詞綴')}</h2>
    {state.pendingVeiled.choices.map((choice, choiceIndex) => {
      const result = preview?.choices?.[choiceIndex];
      return <CraftButton key={choice.uid} session={session} className={normal + ' w-full flex-col'}
        action={{ kind: 'pick_veiled', choiceIndex }}>
        {formatPoe1AffixLines(choice, locale).join(' · ')}
        {result && base && <span className="text-sky-200">
          {uiText(locale, '秒伤', 'DPS', '秒傷')} {signed(dps(result) - dps(base))} · {uiText(locale, '有效血池', 'EHP', '有效血池')} {signed(result.defence.effectiveHitPool - base.defence.effectiveHitPool)}
        </span>}
      </CraftButton>;
    })}
  </section>;
}

const spent = (snapshot: Poe1Snapshot) => Object.values(snapshot.consumption).reduce((n, amount) => n + amount, 0);

function Checkpoints({ locale, snapshot, current, restore, saved, setSaved }: {
  saved: Checkpoint[]; setSaved: Dispatch<SetStateAction<Checkpoint[]>>;
  locale: Locale; snapshot: Poe1Snapshot; current?: CalcOutput; restore: (s: Poe1Snapshot) => void;
}) {
  const [label, setLabel] = useState('');
  const build = useWebPobStore(s => s.build);
  function save() {
    if (saved.length >= 5) return;
    const copy = clonePoe1Checkpoint(snapshot);
    setSaved([...saved, { label: label.trim(), snapshot: copy, damage: current && dps(current) }]);
    setLabel('');
    // A quick save can precede the debounced preview. Resolve that exact checkpoint even if crafting continues.
    if (!current) {
      void calculateBuildInWorker(poe1BuildPreviewItem(build, copy.craftState, copy.targetSlot), locale)
        .then(output => setSaved(entries => entries.map(entry =>
          entry.snapshot === copy ? { ...entry, damage: dps(output) } : entry)))
        .catch(() => { /* The checkpoint remains usable if the worker is unavailable. */ });
    }
  }
  return <section className={panel}>
    <div className="flex items-center gap-1">
      <input className={field} placeholder={uiText(locale, '存档名称', 'Checkpoint name', '存檔名稱')} value={label} maxLength={40}
        onChange={e => setLabel(e.target.value)} />
      <button className={accent + ' shrink-0'} disabled={saved.length >= 5} onClick={save}><Save size={13} />{uiText(locale, '保存', 'Save', '儲存')} {saved.length}/5</button>
    </div>
    {saved.map((entry, index) => <div className="flex items-center gap-1" key={index}>
      <div className="min-w-0 flex-1">{entry.label || baseLabel(locale, entry.snapshot.craftState.baseName)}
        <p className="text-slate-400">{uiText(locale, '消耗', 'Cost', '消耗')} Δ {signed(spent(snapshot) - spent(entry.snapshot))}
          {' · '}{uiText(locale, '秒伤', 'DPS', '秒傷')} Δ {current && entry.damage != null ? signed(dps(current) - entry.damage) : '—'}</p>
      </div>
      <button className={normal} onClick={() => restore(clonePoe1Checkpoint(entry.snapshot))}>{uiText(locale, '恢复', 'Restore', '還原')}</button>
      <button className={normal} aria-label={uiText(locale, '删除存档', 'Delete checkpoint', '刪除存檔')}
        onClick={() => setSaved(saved.filter(other => other !== entry))}><Trash2 size={13} /></button>
    </div>)}
  </section>;
}

function materialName(key: string, locale: Locale, ctx: Context) {
  const id = key.split(':').at(-1)!;
  const def = [...POE1_CURRENCY_DEFS, ...POE1_CONQUEROR_EXALT_DEFS, ...POE1_ELDRITCH_CURRENCY_DEFS, ...POE1_FOSSIL_DEFS].find(d => d.id === id || d.en === key);
  if (def) return pick(locale, def);
  const essence = ctx.essenceById.get(id);
  if (essence) return essenceLabel(locale, essence);
  if (/resonator/i.test(key)) return uiText(locale, '共振器', 'Resonator', '共振器');
  if (/harvest/i.test(key)) return uiText(locale, ...tools.harvest);
  if (/bench/i.test(key)) return uiText(locale, '工艺台', 'Bench', '工藝台');
  if (/ember|exarch/i.test(key)) return uiText(locale, ...eldritchNames.exarch);
  if (/ichor|eater/i.test(key)) return uiText(locale, ...eldritchNames.eater);
  return uiText(locale, '其他材料', 'Other materials', '其他材料');
}

function SessionLog({ session, snapshot }: { session: Session; snapshot: Poe1Snapshot }) {
  const { locale, ctx } = session;
  return <section className={panel}>
    <h2 className={heading}>{uiText(locale, '本次消耗', 'Session consumption', '本次消耗')} · {spent(snapshot)}</h2>
    <div className="flex flex-wrap gap-1">
      {Object.entries(snapshot.consumption).map(([id, count]) => <span className={badge} key={id}>{materialName(id, locale, ctx)} ×{count}</span>)}
    </div>
    <h3 className="text-slate-400">{uiText(locale, '操作记录', 'Action history', '操作紀錄')}</h3>
    <ol className="max-h-44 space-y-1 overflow-y-auto">{snapshot.log.map((entry, i) =>
      <li key={i}>{translated(locale, uiText(locale, ...entry), uiText(locale, '已完成操作', 'Action completed', '已完成操作'))}</li>)}</ol>
  </section>;
}

const panes = {
  materials: ['材料', 'Materials', '材料'], item: ['物品', 'Item', '物品'], pool: ['词缀池', 'Mod Pool', '詞綴池'],
} satisfies Record<string, Copy>;
type Pane = keyof typeof panes;
const noFossils: string[] = [];
const pasteLabel: Copy = ['粘贴游戏物品', 'Paste In-Game Item', '貼上遊戲物品'];
const invalidItem: Copy = ['请使用可制作的普通、魔法或稀有装备。', 'Use a craftable normal, magic or rare item.', '請使用可製作的普通、魔法或稀有裝備。'];

export function Poe1Workbench({ locale, ctx, initial }: { locale: Locale; ctx: Context; initial: Poe1Snapshot }) {
  const build = useWebPobStore(s => s.build);
  const base = useWebPobStore(s => s.calcReady ? s.calc : undefined);
  const addItem = useWebPobStore(s => s.addItem);
  const handoff = useWebPobStore(s => s.craftHandoff);
  const clearHandoff = useWebPobStore(s => s.clearCraftHandoff);
  const [restored] = useState(() => readPoe1CraftSession(ctx, initial));
  const [history, setHistory] = useState<Timeline>(restored);
  const [saved, setSaved] = useState(restored.checkpoints);
  useLayoutEffect(() => writePoe1CraftSession(history, saved), [history, saved]);
  const [pane, setPane] = useState<Pane>('item');
  const [tool, setTool] = useState<Tool>('orbs');
  const [fossils, setFossils] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  useEffect(() => setMessage(''), [locale]);
  const dialog = useRef<HTMLDialogElement>(null);
  const [paste, setPaste] = useState('');
  const [invalid, setInvalid] = useState(false);
  const { current } = history;
  const { craftState: state, targetSlot: slot } = current;
  const preview = usePreview(build, current, ctx, locale);
  const equipped = build.items[build.equipped[slot] ?? ''];
  function move(step: 'undo' | 'redo' | Poe1Snapshot) {
    setHistory(previous => poe1HistoryStep(previous, step));
    setMessage('');
  }
  function change(craftState: CraftItem, targetSlot: Slot, entry: Copy, cost: Record<string, number> = {}) {
    const consumption = { ...current.consumption };
    for (const [id, count] of Object.entries(cost)) consumption[id] = (consumption[id] ?? 0) + count;
    move({ craftState, targetSlot, consumption, log: [entry, ...current.log.slice(0, 99)] });
    if (craftState.pendingVeiled) setPane('item');
  }
  function run(action: Action) {
    const outcome = applyPoe1CraftAction(state, action, ctx);
    if (!outcome.ok) return setMessage(reason(locale, outcome.validation));
    change(outcome.nextState, slot, [outcome.logZh, outcome.logEn, outcome.logZhTw], outcome.consumedMaterials);
  }
  const session = { locale, ctx, state, run };
  function loadItem(item: Item | null, preferred = slot, rawText?: string) {
    try {
      const next = item && imported(ctx, item, preferred, rawText);
      if (!next) return false;
      change(next.craftState, next.targetSlot, ['导入装备', 'Import item', '匯入裝備']);
      setPane('item');
      return true;
    } catch {
      return false;
    }
  }
  useEffect(() => {
    if (!handoff || useWebPobStore.getState().craftHandoff !== handoff) return;
    const target = slots.find(s => s === handoff.slot) ?? slot;
    if (handoff.item) {
      if (!loadItem(handoff.item, target)) setMessage(uiText(locale, ...invalidItem));
    } else {
      const next = startPoe1Workbench(ctx, target);
      if (next) move(next);
    }
    clearHandoff();
  }, [handoff]);
  async function copyItem() {
    try {
      await navigator.clipboard.writeText(formatItemToPobText(exportPoe1CraftingItemToCore(state), 'poe1'));
      setMessage(uiText(locale, '已复制', 'Item copied', '已複製'));
    } catch {
      setMessage(uiText(locale, '无法写入剪贴板', 'Clipboard unavailable', '無法寫入剪貼簿'));
    }
  }
  function equip() {
    addItem(exportedItem(build, state, slot), slot);
    setMessage(uiText(locale, '已装备', 'Item equipped', '已裝備'));
  }
  const visible = (id: Pane) => 'min-w-0 max-w-full space-y-2 lg:block ' + (pane === id ? 'block' : 'hidden');
  return <div className="h-full w-full min-w-0 max-w-full space-y-2 overflow-y-auto break-words p-2 text-xs leading-relaxed tabular-nums text-slate-200 [overflow-wrap:anywhere] md:p-3">
    <header className={panel} data-testid="poe1-craft-header">
      <div className="flex flex-wrap items-center gap-2">
        <Hammer size={18} className="text-amber-400" />
        <h1 className="text-base font-semibold text-amber-100">{uiText(locale, ...title)}</h1>
        <span className={badge + ' text-amber-300'}>{uiText(locale, '实验', 'Beta', '實驗')}</span>
        <span className={badge + ' text-sky-200'}>{uiText(locale, '当前构筑秒伤', 'Live Build DPS', '目前流派秒傷')} {base && preview?.current ? pct(dps(base), dps(preview.current)) : '—'}</span>
      </div>
      <div className="flex flex-wrap gap-1">
        <button disabled={!history.past.length} className={normal} onClick={() => move('undo')}><Undo2 size={14} />{uiText(locale, '撤销', 'Undo', '復原')}</button>
        <button disabled={!history.future.length} className={normal} onClick={() => move('redo')}><Redo2 size={14} />{uiText(locale, '重做', 'Redo', '重做')}</button>
        <button disabled={!equipped} className={normal} onClick={() => {
          if (equipped && !loadItem(equipped)) setMessage(uiText(locale, ...invalidItem));
        }}><CopyIcon size={14} />{uiText(locale, '克隆已装备物品', 'Clone Equipped Item', '複製已裝備物品')}</button>
        <button className={normal} onClick={copyItem}><CopyIcon size={14} />{uiText(locale, '复制 PoB 物品文本', 'Copy PoB Item Text', '複製 PoB 物品文字')}</button>
        <button className={normal} onClick={() => { setInvalid(false); dialog.current?.showModal(); }}><ClipboardPaste size={14} />{uiText(locale, ...pasteLabel)}</button>
      </div>
      {message && <p role="status" className="text-amber-200">{message}</p>}
    </header>
    <BaseControls key={slot + state.baseName} session={session} slot={slot} change={change} />
    <div className="sticky top-0 z-10 grid grid-cols-3 gap-1 bg-slate-950 py-1 lg:hidden">
      {(Object.keys(panes) as Pane[]).map(id => <button key={id} className={pane === id ? accent : normal}
        aria-pressed={pane === id} onClick={() => setPane(id)}>{uiText(locale, ...panes[id])}</button>)}
      {pane !== 'item' && <div className="col-span-3 flex flex-wrap justify-between gap-1 px-1 text-slate-300" aria-live="polite">
        <span>{baseLabel(locale, state.baseName)} · {uiText(locale, ...rarityLabels[state.rarity])}</span>
        <span>{uiText(locale, ...sides.P)} {state.prefixes.length} · {uiText(locale, ...sides.S)} {state.suffixes.length}</span>
        {current.log[0] && <span className="text-amber-200">{translated(locale, uiText(locale, ...current.log[0]), '')}</span>}
      </div>}
    </div>
    <div className="grid min-w-0 grid-cols-1 items-start gap-2 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.25fr)_minmax(0,1fr)]">
      <div className={visible('materials')}>
        <Poe1CraftTools session={session} tool={tool} select={setTool} fossils={fossils} setFossils={setFossils} />
      </div>
      <div className={visible('item')}>
        <Checkpoints saved={saved} setSaved={setSaved} locale={locale} snapshot={current} current={preview?.current} restore={move} />
        <ItemCard session={session} />
        <VeiledPicker session={session} preview={preview} base={base} />
        <Impact locale={locale} base={base} preview={preview} slot={slot} pending={!!state.pendingVeiled} equip={equip} />
        <SessionLog session={session} snapshot={current} />
      </div>
      <div className={visible('pool')}>
        <ModPool session={session} fossilIds={tool === 'fossils' ? fossils : noFossils} />
      </div>
    </div>
    <dialog ref={dialog} onKeyDown={e => e.stopPropagation()} aria-label={uiText(locale, ...pasteLabel)} className="m-auto w-[min(30rem,90vw)] rounded border border-slate-600 bg-slate-950 p-4 text-slate-200 backdrop:bg-black/70">
      <label className={heading}>{uiText(locale, ...pasteLabel)}
        <textarea className={field + ' my-2 text-xs'} rows={12} value={paste} onChange={e => setPaste(e.target.value)} />
      </label>
      {invalid && <p role="alert" className="text-rose-300">{uiText(locale, ...invalidItem)}</p>}
      <div className="flex justify-end gap-2">
        <button className={normal} onClick={() => dialog.current?.close()}>{uiText(locale, '取消', 'Cancel', '取消')}</button>
        <button className={accent} onClick={() => {
          try {
            if (loadItem(parseItemText(paste, undefined, 'poe1', { preserveCraftTags: true }), slot, paste)) {
              setPaste('');
              dialog.current?.close();
              return;
            }
          } catch { /* Malformed clipboard input. */ }
          setInvalid(true);
        }}>{uiText(locale, '导入', 'Import', '匯入')}</button>
      </div>
    </dialog>
  </div>;
}

export function Poe1CraftingSimulatorTab() {
  const locale = useWebPobStore(s => s.locale);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<{ ctx: Context; initial: Poe1Snapshot } | null>();
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        await Promise.all([
          loadOfficialBaseItems('poe1', '/data'), loadOfficialItemMods('poe1', '/data'), loadOfficialCraftMeta('poe1', '/data'),
        ]);
        const ctx = buildPoe1CraftDataContext();
        const initial = startPoe1Workbench(ctx);
        if (!cancelled) setData(ctx && initial ? { ctx, initial } : null);
      } catch {
        if (!cancelled) setData(null);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [attempt]);
  if (data) return <Poe1Workbench locale={locale} {...data} />;
  return <section className={panel + ' m-3 text-center text-xs text-slate-300'} data-testid="poe1-craft-header">
    <h1 className={heading}>{uiText(locale, ...title)}</h1>
    {data === undefined ? <p role="status">{uiText(locale, '加载做装数据中…', 'Loading crafting data…', '載入做裝資料中…')}</p>
      : <>
        <p role="alert">{uiText(locale, '做装数据暂不可用。', 'Crafting data is unavailable.', '做裝資料暫時無法使用。')}</p>
        <button className={normal} onClick={() => { setData(undefined); setAttempt(attempt + 1); }}>{uiText(locale, '重试', 'Retry', '重試')}</button>
      </>}
  </section>;
}
