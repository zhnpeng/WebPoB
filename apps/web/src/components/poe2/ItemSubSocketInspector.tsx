import { useState, type ComponentProps } from 'react';
import type { Item } from '@webpob/core';
import { parseItemText } from '@webpob/codec';
import { getSlotLabel, localizeStatLine, t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../../store/useWebPobStore';
import { resolveLocalizedItemDisplay } from '../../utils/itemDisplayName';
import {
  acceptsSocketJewel, ensureParentSocketsForSubSocket, instantiateSubSocketPresetJewel,
  listStashJewelsForSubSocket, requiredJewelBase, SUB_SOCKET_JEWEL_PRESETS,
} from '../../utils/itemSubSockets';
import { ItemSubSocketInspector as SharedInspector } from '../ItemSubSocketInspector';

export function ItemSubSocketInspector(props: ComponentProps<typeof SharedInspector>) {
  const { parentItem, subSocket, onClose } = props;
  const { locale, build, updateItem, equipItem, unequipSlot, addItem } = useWebPobStore();
  const [paste, setPaste] = useState('');
  const [error, setError] = useState(false);
  const required = requiredJewelBase(parentItem);
  if (!parentItem || !required || build.game !== 'poe2') return <SharedInspector {...props} />;

  const preset = SUB_SOCKET_JEWEL_PRESETS.find(p => p.kind === 'jewel' && acceptsSocketJewel(parentItem, p));
  const label = (j: Item) => resolveLocalizedItemDisplay(j, locale, 'poe2').listTitle;
  const equip = (jewel: Item | null, create = false) => {
    if (!jewel || !acceptsSocketJewel(parentItem, jewel)) { setError(true); return; }
    const parent = ensureParentSocketsForSubSocket(parentItem, 'jewel', subSocket.index, 'poe2');
    if (parent !== parentItem) updateItem(parent);
    if (create) addItem(jewel, subSocket.slotKey);
    else equipItem(subSocket.slotKey, jewel.id);
    setError(false);
    setPaste('');
  };
  const button = 'rounded border border-emerald-500/40 px-2 py-1 text-emerald-200 hover:bg-emerald-500/20';
  const current = subSocket.equippedItem;
  return <section data-testid="item-sub-socket-inspector" className="pob-panel min-w-0 rounded-lg p-3 text-xs space-y-2 [overflow-wrap:anywhere]">
    <div className="flex flex-wrap justify-between gap-2">
      <strong>{getSlotLabel(locale, subSocket.slotKey)}</strong>
      <button type="button" className={button} onClick={onClose}>{uiText(locale, '返回', 'Back', '返回')}</button>
    </div>
    <p>{t(locale, 'socket.only')} {uiText(locale, preset?.baseNameZh ?? required, required)}</p>
    {current && <div>
      {label(current)} <button type="button" data-testid="sub-socket-unequip-btn" className={button}
        onClick={() => unequipSlot(subSocket.slotKey)}>{uiText(locale, '卸下', 'Unequip')}</button>
      {[...current.implicits, ...current.explicits].map((line, i) => <div key={i}>{localizeStatLine(line, locale, 'poe2')}</div>)}
    </div>}
    <div className="flex flex-wrap gap-2">
      {preset && <button type="button" data-testid={'sub-socket-preset-' + preset.id} className={button}
        onClick={() => equip(instantiateSubSocketPresetJewel(preset, locale), true)}>+ {uiText(locale, preset.nameZh, preset.name)}</button>}
      {listStashJewelsForSubSocket(build, 'jewel').filter(j => acceptsSocketJewel(parentItem, j)).map(j =>
        <button type="button" className={button} key={j.id} onClick={() => equip(j)}>{label(j)}</button>)}
    </div>
    <textarea className="pob-input w-full p-2" value={paste} onChange={e => setPaste(e.target.value)}
      placeholder={uiText(locale, '粘贴珠宝文本', 'Paste jewel text', '貼上珠寶文字')} />
    <button type="button" disabled={!paste.trim()} className={button}
      onClick={() => equip(parseItemText(paste, undefined, 'poe2'), true)}>{uiText(locale, '解析并镶嵌', 'Parse & Socket')}</button>
    {error && <p role="alert" className="text-rose-300">{t(locale, 'socket.invalid')}</p>}
  </section>;
}
