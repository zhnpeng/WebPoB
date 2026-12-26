import { useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { EquipmentSlotId, Locale } from '@webpob/core';
import type { CraftingItemState } from '@webpob/craft';
import { uiText } from '@webpob/i18n';

export interface WorkbenchSnapshot {
  craftState: CraftingItemState;
  consumption: Record<string, number>;
  targetSlot: EquipmentSlotId;
  activeOmenIds: string[];
}

export interface CraftCheckpoint extends WorkbenchSnapshot {
  id: number;
  label: string;
  createdAt: number;
  totalCostEx: number;
  dpsDeltaPct: number | null;
}

export function checkpointDiff(point: CraftCheckpoint, current: Pick<CraftCheckpoint, 'totalCostEx' | 'dpsDeltaPct'>, locale: Locale) {
  const signed = (value: number) => value.toLocaleString(locale, { signDisplay: 'exceptZero', maximumFractionDigits: 2 });
  const cost = signed(point.totalCostEx - current.totalCostEx) + ' Ex';
  if (point.dpsDeltaPct == null || current.dpsDeltaPct == null || current.dpsDeltaPct <= -100) return cost;
  const relative = 100 * (point.dpsDeltaPct - current.dpsDeltaPct) / (100 + current.dpsDeltaPct);
  return `${cost} · DPS ${signed(relative)}%`;
}

export function cloneWorkbenchSnapshot(snap: WorkbenchSnapshot): WorkbenchSnapshot {
  return {
    craftState: structuredClone(snap.craftState),
    consumption: { ...snap.consumption },
    targetSlot: snap.targetSlot,
    activeOmenIds: [...snap.activeOmenIds],
  };
}

export function createCraftCheckpoint(
  current: Omit<CraftCheckpoint, 'id' | 'label' | 'createdAt'>,
  id: number,
  customLabel: string,
  locale: Locale,
  createdAt = Date.now(),
): CraftCheckpoint {
  const cloned = cloneWorkbenchSnapshot(current);
  const { prefixes, suffixes } = cloned.craftState;
  const fractured = [...prefixes, ...suffixes].some(a => a.isFractured);
  const auto = fractured ? uiText(locale, '破溃后', 'Post-Fracture', '分裂後') : `${prefixes.length}P / ${suffixes.length}S`;
  return {
    ...cloned,
    totalCostEx: current.totalCostEx,
    dpsDeltaPct: current.dpsDeltaPct,
    id,
    createdAt,
    label: customLabel.trim() || `#${id} ${auto}`,
  };
}

export function CraftCheckpointsBar({ locale, current, onRestore }: {
  locale: Locale;
  current: Omit<CraftCheckpoint, 'id' | 'label' | 'createdAt'>;
  onRestore(point: CraftCheckpoint): void;
}) {
  const [points, setPoints] = useState<CraftCheckpoint[]>([]);
  const [label, setLabel] = useState('');
  const serial = useRef(0);
  function save() {
    if (points.length >= 5) return;
    const id = ++serial.current;
    setPoints(prev => [...prev, createCraftCheckpoint(current, id, label, locale)]);
    setLabel('');
  }
  return (
    <div className="pob-panel space-y-1 rounded-lg p-2 text-[11px]" data-testid="craft-checkpoints">
      <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); save(); }}>
        <input value={label} onChange={e => setLabel(e.target.value)} maxLength={40} disabled={points.length >= 5}
          className="pob-input min-w-0 flex-1 rounded px-2 py-1"
          placeholder={uiText(locale, '名称（可选）', 'Optional label', '名稱（選填）')} />
        <button type="submit" data-testid="craft-checkpoint-save" disabled={points.length >= 5}
          className="rounded border border-sky-400/40 bg-sky-500/10 px-2 py-1 text-sky-200 disabled:opacity-50">
          {uiText(locale, '保存检查点', 'Save Checkpoint', '儲存檢查點')} · {points.length}/5
        </button>
      </form>
      {points.map(point => <div key={point.id} className="flex items-center gap-1">
        <button type="button" data-testid="craft-checkpoint-restore" onClick={() => onRestore({ ...point, ...cloneWorkbenchSnapshot(point) })}
          title={uiText(locale, '恢复检查点', 'Restore Checkpoint', '還原檢查點')}
          className="flex min-w-0 flex-1 flex-wrap justify-between gap-1 rounded bg-white/5 p-1.5 text-left hover:bg-white/10">
          <span className="min-w-0 break-words text-sky-200">↶ {point.label}</span>
          <span className="tabular-nums text-zinc-300">{checkpointDiff(point, current, locale)}</span>
        </button>
        <button type="button" data-testid="craft-checkpoint-delete" onClick={() => setPoints(points.filter(p => p.id !== point.id))}
          className="p-2 text-zinc-400 hover:text-rose-300" aria-label={uiText(locale, '删除', 'Delete', '刪除') + ' ' + point.label}>
          <Trash2 size={13} />
        </button>
      </div>)}
    </div>
  );
}
