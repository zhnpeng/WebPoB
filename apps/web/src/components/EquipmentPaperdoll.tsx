import type { EquipmentPaperdollProps } from '../utils/itemIconContract';

export function EquipmentPaperdoll({
  equipmentSlots,
  selectedSlot,
  onSelectSlot,
}: EquipmentPaperdollProps) {
  return (
    <div data-testid="equipment-paperdoll" className="pob-panel rounded-lg p-2.5">
      <div className="flex flex-wrap gap-1">
        {equipmentSlots.map((slot) => (
          <button
            key={slot}
            type="button"
            data-testid={`paperdoll-slot-${slot}`}
            aria-pressed={selectedSlot === slot}
            onClick={() => onSelectSlot(slot)}
            className="rounded border border-[#252c40] px-1.5 py-1 text-[10px]"
          >
            {slot}
          </button>
        ))}
      </div>
    </div>
  );
}
