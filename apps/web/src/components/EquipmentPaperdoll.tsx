import { POE2_WEAPON_SET_3_SLOTS, getWeaponSlotsForSet, getWeaponSetRomanLabel, hasThirdWeaponSetState,
  POE2_SQUIRE_SLOTS, hasPoe2SquireUiState, isPoe2SquireSlot, getPoe2SquireBaseSlot } from '@webpob/core';
import { getEquipmentSlotGroupLabel } from '../utils/itemSlotGroups';
import { isSquireOffhandDisabled } from '../utils/itemSlotRules';
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { getDisplayItemModEntries, type EquipmentSlotId, type GameId, type Item, type Locale } from '@webpob/core';
import { resolveItemEffectiveStats } from '@webpob/calc/localItem';
import { getSlotLabel, localizeStatLine, uiText } from '@webpob/i18n';
import type { EquipmentPaperdollProps } from '../utils/itemIconContract';
import { resolveLocalizedItemDisplay } from '../utils/itemDisplayName';
import { getPoe2WeaponSetTokens } from '../utils/poe2/weaponSetPalette';
import { formatItemCatalystQualityLine } from '../utils/rareWorkbench';
import { ItemIcon } from './ItemIcon';

const standardSlots = new Set<EquipmentSlotId>(['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap', 'Weapon 1 Set 3', 'Weapon 2 Set 3', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt']);
export const POE1_WICKERMAN_SLOTS: readonly EquipmentSlotId[] = ['Head', 'Body', 'Arm', 'Leg'];
export function isPoe1WickermanActive(build: EquipmentPaperdollProps['build']): boolean {
  return build.game === 'poe1' && (/3_30/.test(build.tree.treeVersion || '3_30') || POE1_WICKERMAN_SLOTS.some(slot => Boolean(build.equipped[slot])));
}
const rarityColors = { UNIQUE: 'text-orange-400', RARE: 'text-yellow-300', MAGIC: 'text-blue-300', NORMAL: 'text-zinc-200' };

/** Strip PoE 2 `[Key|Display]` link markup and avoid leaking untranslated pure-ASCII labels in CJK locales. */
function stripLinkMarkup(value: string): string {
  return value.replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1').trim();
}

function isLocalizedPreviewLine(clean: string, locale: Locale): boolean {
  if (!clean) return false;
  if (locale === 'en') return true;
  // Require CJK and reject untranslated lowercase English words while preserving uppercase abbreviations (ES, DPS, T1, I/II).
  return /[\u3400-\u9fff]/.test(clean) && !/[a-z]/.test(clean);
}

function localizedText(value: string, locale: Locale, fallback = ''): string {
  const clean = stripLinkMarkup(value);
  return isLocalizedPreviewLine(clean, locale) ? clean : fallback;
}

export interface PaperdollHoverPreviewModel {
  title: string;
  base: string;
  stats: string[];
  entries: string[];
  omittedCount: number;
  omittedNotice: string;
}

export function buildPaperdollHoverPreviewModel(
  item: Item,
  game: GameId,
  locale: Locale,
  playerLevel?: number,
): PaperdollHoverPreviewModel {
  const display = resolveLocalizedItemDisplay(item, locale, game);
  const title = localizedText(display.listTitle, locale, uiText(locale, '装备', 'Equipment', '裝備'));
  const base = localizedText(display.displayBase, locale);
  const effective = resolveItemEffectiveStats(item, game, { playerLevel });
  const armour = effective.armourStats;
  const weapon = effective.weaponStats;
  const elePairs = weapon?.elementalDamage
    ? (['Fire', 'Cold', 'Lightning'] as const)
        .flatMap(type => {
          const range = weapon.elementalDamage?.[type];
          return range && (range[0] > 0 || range[1] > 0) ? [{ type, range }] : [];
        })
    : [];
  const elementalLabel = elePairs.length === 1 ? {
    Fire: uiText(locale, '火焰伤害', 'Fire Damage', '火焰傷害'),
    Cold: uiText(locale, '冰霜伤害', 'Cold Damage', '冰冷傷害'),
    Lightning: uiText(locale, '闪电伤害', 'Lightning Damage', '閃電傷害'),
  }[elePairs[0]!.type] : uiText(locale, '元素伤害', 'Elemental Damage', '元素傷害');
  const chaosPair = weapon?.elementalDamage?.Chaos;
  const hasChaos = Boolean(chaosPair && (chaosPair[0] > 0 || chaosPair[1] > 0));
  const stats = [
    item.quality > 0 ? `${uiText(locale, '品质', 'Quality', '品質')}: +${item.quality}%` : '',
    item.catalyst && item.catalystQuality && item.catalystQuality > 0
      ? formatItemCatalystQualityLine(item.catalyst, item.catalystQuality, locale) : '',
    armour?.armour ? `${uiText(locale, '护甲', 'Armour', '護甲')}: ${armour.armour}` : '',
    armour?.evasion ? `${uiText(locale, '闪避', 'Evasion', '閃避值')}: ${armour.evasion}` : '',
    armour?.energyShield ? `${uiText(locale, '能量护盾', 'Energy Shield', '能量護盾')}: ${armour.energyShield}` : '',
    armour?.ward ? `${uiText(locale, '结界', 'Ward', '結界')}: ${armour.ward}` : '',
    armour?.blockChance ? `${uiText(locale, '格挡', 'Block', '格擋')}: ${armour.blockChance}%` : '',
    weapon && (weapon.physicalMin > 0 || weapon.physicalMax > 0)
      ? `${uiText(locale, '物理伤害', 'Physical Damage', '物理傷害')}: ${weapon.physicalMin}–${weapon.physicalMax}`
      : '',
    elePairs.length > 0
      ? `${elementalLabel}: ${elePairs.map(({ range: [mn, mx] }) => `${mn}–${mx}`).join(', ')}`
      : '',
    hasChaos && chaosPair
      ? `${uiText(locale, '混沌伤害', 'Chaos Damage', '混沌傷害')}: ${chaosPair[0]}–${chaosPair[1]}`
      : '',
    weapon ? `${uiText(locale, '每秒攻击次数', 'Attacks per Second', '每秒攻擊次數')}: ${weapon.attacksPerSecond}` : '',
    weapon ? `${uiText(locale, '暴击率', 'Critical Strike Chance', '暴擊率')}: ${weapon.critChance}%` : '',
  ].filter(Boolean);

  const rawModEntries = getDisplayItemModEntries([...item.implicits, ...item.explicits], item.variant ?? item.selectedVariant);
  const localizedMods: string[] = [];
  let unlocalizedCount = 0;
  for (const entry of rawModEntries) {
    const clean = stripLinkMarkup(localizeStatLine(entry.text, locale, game));
    if (!clean) continue;
    if (isLocalizedPreviewLine(clean, locale)) {
      localizedMods.push(clean);
    } else {
      unlocalizedCount++;
    }
  }
  const entries = localizedMods.slice(0, 6);
  const omittedCount = Math.max(0, localizedMods.length - entries.length) + unlocalizedCount;
  const omittedNotice =
    omittedCount > 0
      ? uiText(
          locale,
          `另有 ${omittedCount} 条词缀（点击槽位查看完整详情）`,
          `+${omittedCount} more modifier(s) (click slot to inspect)`,
          `另有 ${omittedCount} 條詞綴（點擊槽位查看完整詳情）`,
        )
      : '';
  return { title, base, stats, entries, omittedCount, omittedNotice };
}

type HoverItem = { item: Item; left: number; top: number };

function HoverPreview({ hover, game, locale, playerLevel }: { playerLevel: number; hover: HoverItem; game: EquipmentPaperdollProps['build']['game']; locale: Locale }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 8, top: 8, width: 260, maxHeight: 400 });
  useLayoutEffect(() => {
    const place = () => {
      const width = Math.max(0, Math.min(260, window.innerWidth - 16));
      const maxHeight = Math.max(0, window.innerHeight - 16);
      const height = Math.min(ref.current?.getBoundingClientRect().height ?? 400, maxHeight);
      setPosition({ width, maxHeight,
        left: Math.max(8, Math.min(hover.left, window.innerWidth - width - 8)),
        top: Math.max(8, Math.min(hover.top, window.innerHeight - height - 8)),
      });
    };
    place();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    if (ref.current) observer?.observe(ref.current);
    window.addEventListener('resize', place);
    return () => { observer?.disconnect(); window.removeEventListener('resize', place); };
  }, [hover]);
  const { item } = hover;
  const model = buildPaperdollHoverPreviewModel(item, game, locale, playerLevel);
  return createPortal(<div ref={ref} data-testid="paperdoll-hover-preview" role="tooltip"
    className="pointer-events-none fixed z-50 max-w-[260px] overflow-hidden break-words rounded-md border border-[#3b4154] bg-[#0b0e18] p-3 text-xs shadow-2xl"
    style={position}>
    <div className={`font-semibold ${rarityColors[item.rarity]}`}>{model.title}</div>
    {model.base && model.base !== model.title && <div className="mt-0.5 text-zinc-400">{model.base}</div>}
    {model.stats.length > 0 && <div className="mt-2 space-y-0.5 border-t border-[#252c40] pt-2 text-zinc-300">{model.stats.map(line => <div key={line}>{line}</div>)}</div>}
    {(model.entries.length > 0 || model.omittedNotice) && <div className="mt-2 space-y-1 border-t border-[#252c40] pt-2 text-blue-300">
      {model.entries.map((line, index) => <div key={index}>{line}</div>)}
      {model.omittedNotice && <div className="text-[11px] text-zinc-400">{model.omittedNotice}</div>}
    </div>}
  </div>, document.body);
}

export function EquipmentPaperdoll({ build, locale, equipmentSlots, selectedSlot, selectedJewelSocketId, selectedSubSocketKey, disabledSlots, jewelEntries,
  onSelectSlot, onSelectJewelSocket, onOpenJewelSection, onToggleFlaskActive, onSwitchWeaponSet
}: EquipmentPaperdollProps & { onOpenJewelSection?: () => void }) {
  const [expanded, setExpanded] = useState(true);
  const [hover, setHover] = useState<HoverItem | null>(null);
  useEffect(() => { setHover(null); }, [build, locale, expanded]);
  const hasSwap = hasThirdWeaponSetState(build) || equipmentSlots.some(slot => slot.endsWith(' Swap'));
  const { main: mainWeaponSlot, off: offWeaponSlot } = getWeaponSlotsForSet(build.game === 'poe2' || hasSwap ? build.activeWeaponSet : 1);
  const itemAt = (slot: EquipmentSlotId) => build.items[build.equipped[slot] ?? ''];
  const mainWeapon = itemAt(mainWeaponSlot);
  const mainWeaponTwoHanded = Boolean(
    mainWeapon?.weaponStats?.twoHanded ??
      (mainWeapon ? resolveItemEffectiveStats(mainWeapon, build.game, { playerLevel: build.level }).weaponStats?.twoHanded : false),
  );
  const supplies = equipmentSlots.filter(slot => /^(Flask|Charm) /.test(slot));
  const wickermanActive = isPoe1WickermanActive(build);
  const squireActive = hasPoe2SquireUiState(build);
  const squireCount = POE2_SQUIRE_SLOTS.filter(slot => itemAt(slot)).length;
  const squireTwoHanded = squireActive && isSquireOffhandDisabled(build.equipped, build.items);
  const playerSlots = equipmentSlots.filter(slot => !POE1_WICKERMAN_SLOTS.includes(slot) && !isPoe2SquireSlot(slot));
  const extras = playerSlots.filter(slot => !standardSlots.has(slot) && !supplies.includes(slot));
  const availableSlots = [...new Set([...playerSlots,
    ...(hasThirdWeaponSetState(build) ? POE2_WEAPON_SET_3_SLOTS : []),
    ...(wickermanActive ? POE1_WICKERMAN_SLOTS : []),
    ...(squireActive ? POE2_SQUIRE_SLOTS : []),
  ])];
  const visibleSlots = availableSlots.filter(slot => !slot.startsWith('Weapon ') || slot === mainWeaponSlot || slot === offWeaponSlot);
  const count = visibleSlots.filter(slot => itemAt(slot)).length;
  const enter = (event: MouseEvent<HTMLElement>, item?: Item) => {
    if (!item) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setHover({ item, left: rect.right + 8, top: rect.top });
  };
  const slotCell = (slot: EquipmentSlotId, width: number, height: number, extraClass = '') => {
    if (!availableSlots.includes(slot)) return null;
    const item = itemAt(slot);
    const blocked = slot === 'Squire Weapon 2' && squireTwoHanded && !item;
    const ghost = blocked ? itemAt('Squire Weapon 1') :
      slot === offWeaponSlot && !item && mainWeaponTwoHanded ? mainWeapon : undefined;
    const selected = selectedJewelSocketId === null && !selectedSubSocketKey && selectedSlot === slot;
    const disabledReason = disabledSlots?.[slot];
    const disabled = blocked || Boolean(disabledReason);
    const localizedDisabledReason = disabledReason ? localizedText(disabledReason, locale) : '';
    const supply = supplies.includes(slot);
    const active = !disabled && Boolean(build.activeFlaskSlots?.[slot]);
    const slotLabel = getSlotLabel(locale, slot);
    const compactLabel = POE1_WICKERMAN_SLOTS.includes(slot) || isPoe2SquireSlot(slot) ? slotLabel.replace(/^.*?(?: · |: )/, '') : slotLabel;
    const display = item ? resolveLocalizedItemDisplay(item, locale, build.game) : null;
    const title = display ? localizedText(display.listTitle, locale, slotLabel) : uiText(locale, '空槽位', 'Empty slot', '空槽位');
    const disabledLabel = uiText(locale, '已禁用', 'Disabled', '已停用');
    const disabledSuffix = localizedDisabledReason ? ` (${localizedDisabledReason})` : '';
    return <div key={slot} className={`relative min-w-0 ${extraClass}`}>
      <button type="button" data-testid={`paperdoll-slot-${slot}`} aria-pressed={selected}
        disabled={blocked}
        aria-label={`${slotLabel}: ${title}${disabled ? ` · ${disabledLabel}${disabledSuffix}` : ''}`}
        title={disabled ? `${slotLabel} · ${disabledLabel}${disabledSuffix}` : `${slotLabel}: ${title}`}
        onClick={() => onSelectSlot(slot)} onMouseEnter={event => enter(event, item)} onMouseLeave={() => setHover(null)} onBlur={() => setHover(null)}
        className={`relative flex h-full w-full min-w-0 flex-col items-center justify-center gap-0.5 overflow-hidden rounded border px-0.5 py-1 transition-colors hover:bg-[#171d2b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${selected ? 'ring-2 ring-amber-400/90 bg-[#171d2b]' : 'bg-[#0b0f19]'} ${disabled ? 'border-rose-500/70' : 'border-[#252c40]'}`}>
        <ItemIcon game={build.game} item={item ?? ghost} slotHint={getPoe2SquireBaseSlot(slot) ?? slot} variant="slot" width={width} height={height} decorative className={ghost ? 'opacity-30 grayscale' : ''} />
        <span className="block w-full truncate text-center text-[9px] leading-3 text-zinc-400">{compactLabel}</span>
        {supply && <span data-active={active} title={active ? uiText(locale, '已启用', 'Active', '已啟用') : uiText(locale, '未启用', 'Inactive', '未啟用')} className={`absolute bottom-1 right-1 h-1.5 w-1.5 rounded-full ${active ? 'bg-emerald-400' : 'bg-zinc-600'}`} />}
        {disabled && <span className="absolute left-0.5 top-0.5 rounded bg-rose-950 px-1 text-[8px] text-rose-300">{disabledLabel}</span>}
        {item?.corrupted && <span title={uiText(locale, '已腐化', 'Corrupted', '已汙染')} className="absolute bottom-4 left-1 h-1.5 w-1.5 rounded-full bg-red-500" />}
        {build.game === 'poe2' && Boolean(item?.runes?.length) && <span title={uiText(locale, '符文', 'Runes', '符文')} className="absolute bottom-4 right-1 rounded bg-cyan-950 px-0.5 text-[9px] text-cyan-300">×{item!.runes!.length}</span>}
      </button>
      {slot.startsWith('Flask ') && !disabled && onToggleFlaskActive && item && <button type="button" data-testid={`paperdoll-flask-toggle-${slot}`}
        aria-pressed={active} aria-label={`${slotLabel}: ${active ? uiText(locale, '停用药剂', 'Deactivate flask', '停用藥劑') : uiText(locale, '启用药剂', 'Activate flask', '啟用藥劑')}`}
        onClick={event => { event.stopPropagation(); onToggleFlaskActive(slot); }}
        className={`absolute right-0 top-0 flex h-5 w-5 items-center justify-center rounded-bl border border-[#364058] text-[10px] ${active ? 'bg-emerald-950 text-emerald-300' : 'bg-[#111724] text-zinc-400'}`}>
        <span aria-hidden="true">{active ? '●' : '○'}</span>
      </button>}
    </div>;
  };

  return <section data-testid="equipment-paperdoll" className="w-full min-w-0 max-w-full rounded-lg border border-[#2a3147] bg-[#101521] p-2.5">
    <div className="mb-2 flex min-w-0 flex-wrap items-center gap-1.5">
      <h3 className="min-w-0 flex-1 text-xs font-semibold text-zinc-200">{uiText(locale, '装备', 'Equipment', '裝備')} <span className="font-normal text-zinc-500">{count}/{visibleSlots.length}</span></h3>
      {hasSwap && <div className="flex shrink-0 gap-0.5" aria-label={uiText(locale, '武器组', 'Weapon set', '武器組')}>
        {(hasThirdWeaponSetState(build) ? [1, 2, 3] as const : [1, 2] as const).map(set => <button key={set} type="button" data-testid={`paperdoll-weapon-set-${set}`} aria-pressed={build.activeWeaponSet === set}
          aria-label={`${uiText(locale, '武器组', 'Weapon set', '武器組')} ${getWeaponSetRomanLabel(set)}`} onClick={() => { setHover(null); onSwitchWeaponSet?.(set); }} disabled={!onSwitchWeaponSet}
          className={`h-6 min-w-6 rounded border px-1 text-[10px] ${build.activeWeaponSet === set
            ? getPoe2WeaponSetTokens(set).pillActiveClass
            : `border-[#252c40] text-zinc-500 ${getPoe2WeaponSetTokens(set).pillIdleHoverClass}`}`}>{getWeaponSetRomanLabel(set)}</button>)}
      </div>}
      <button type="button" data-testid="paperdoll-collapse-toggle" aria-expanded={expanded} aria-label={expanded ? uiText(locale, '收起装备', 'Collapse equipment', '收起裝備') : uiText(locale, '展开装备', 'Expand equipment', '展開裝備')}
        onClick={() => { setHover(null); setExpanded(value => !value); }} className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-zinc-400 hover:bg-[#1a2132]">
        <svg aria-hidden="true" viewBox="0 0 16 16" className={`h-3 w-3 ${expanded ? '' : '-rotate-90'}`}><path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
      </button>
    </div>
    {expanded && <div className="space-y-1.5">
      <div className="grid w-full grid-cols-3 gap-1.5">
        {slotCell(mainWeaponSlot, 68, 116, 'row-span-2')}
        {slotCell('Helmet', 58, 54)}
        {slotCell(offWeaponSlot, 68, 116, 'row-span-2')}
        {slotCell('Body Armour', 58, 70)}
      </div>
      <div className="grid w-full grid-cols-3 gap-1.5">{slotCell('Ring 1', 44, 44)}{slotCell('Amulet', 44, 44)}{slotCell('Ring 2', 44, 44)}</div>
      {extras.length > 0 && <div className="grid w-full grid-cols-3 gap-1.5">{extras.map(slot => slotCell(slot, 40, 40))}</div>}
      {wickermanActive && <section data-testid="poe1-wickerman-paperdoll" className="min-w-0 rounded border border-[#252c40] p-1.5">
        <h4 className="mb-1 text-[10px] text-zinc-300">{uiText(locale, '柳条人', 'Wickerman', '柳條人')} <span className="text-zinc-500">{POE1_WICKERMAN_SLOTS.filter(slot => itemAt(slot)).length}/4</span></h4>
        <div className="grid w-full min-w-0 grid-cols-4 gap-1">{POE1_WICKERMAN_SLOTS.map(slot => slotCell(slot, 32, 36))}</div>
      </section>}
      <div className="grid w-full grid-cols-3 items-end gap-1.5">{slotCell('Gloves', 52, 54)}{slotCell('Belt', 58, 38)}{slotCell('Boots', 52, 54)}</div>
      {squireActive && <section data-testid="poe2-squire-paperdoll" className="min-w-0 space-y-1.5 rounded border border-[#364058] p-1.5">
        <h4 className="text-xs text-amber-200">{getEquipmentSlotGroupLabel('squire', locale)} <span className="text-zinc-400">{squireCount}/6</span></h4>
        {squireCount === 0 && <p data-testid="poe2-squire-empty-hint" className="break-words rounded bg-sky-950/50 p-2 text-[11px] leading-relaxed text-sky-200">
          {uiText(locale,
            'GGG 和国服官方角色导出暂不含侍从装备。可在此手动装备、粘贴物品或从下方「构筑暂存箱」一键穿戴，装备会随 WebPoB 分享码保存。',
            'GGG and WeGame character exports omit Squire gear. Equip or paste items here, or equip from the Build Stash below. WebPoB share codes save this gear.',
            'GGG 和中國大陸官方角色匯出暫不含侍從裝備。可在此手動裝備、貼上物品或從下方「流派暫存箱」一鍵穿戴，裝備會隨 WebPoB 分享碼儲存。')}
        </p>}
        <div className="grid min-w-0 grid-cols-3 gap-1">
          {slotCell('Squire Weapon 1', 44, 54)}{slotCell('Squire Helmet', 44, 54)}{slotCell('Squire Weapon 2', 44, 54)}
          {slotCell('Squire Gloves', 44, 48)}{slotCell('Squire Body Armour', 44, 48)}{slotCell('Squire Boots', 44, 48)}
        </div>
      </section>}
      {supplies.length > 0 && <div className="grid w-full grid-cols-5 gap-1 border-t border-[#1e2538] pt-1.5">{supplies.map(slot => slotCell(slot, 38, 52))}</div>}
      {jewelEntries?.length ? <div className="flex flex-wrap items-center gap-1 border-t border-[#1e2538] pt-1.5" aria-label={uiText(locale, '珠宝', 'Jewels', '珠寶')}>
        {jewelEntries.map(entry => {
          const label = localizedText(entry.label, locale, uiText(locale, '珠宝插槽', 'Jewel socket', '珠寶插槽'));
          return <button key={entry.nodeId} type="button" data-testid={`paperdoll-jewel-${entry.nodeId}`} aria-label={label} title={label} aria-pressed={selectedJewelSocketId === entry.nodeId}
            onClick={() => onSelectJewelSocket?.(entry.nodeId)} onMouseEnter={event => enter(event, entry.item)} onMouseLeave={() => setHover(null)}
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded ${selectedJewelSocketId === entry.nodeId ? 'ring-2 ring-emerald-400/85' : ''} ${entry.allocated ? '' : 'opacity-40'}`}>
            <ItemIcon game={build.game} item={entry.item} slotHint="Jewel" size="sm" decorative />
          </button>;
        })}
      </div> : (
        <button type="button" data-testid="paperdoll-jewel-empty-cta" onClick={onOpenJewelSection}
          className="w-full rounded border border-dashed border-emerald-500/40 bg-emerald-500/10 px-2 py-1.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20">
          {uiText(locale, '天赋珠宝槽 (0 已点亮 · 点击选配)', 'Passive Jewel Sockets (0 allocated · Set up)', '天賦珠寶槽 (0 已點亮 · 點擊選配)')}
        </button>
      )}
    </div>}
    {hover && expanded && typeof document !== 'undefined' && <HoverPreview hover={hover} game={build.game} locale={locale} playerLevel={build.level} />}
  </section>;
}
