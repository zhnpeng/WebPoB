import type { Poe2TimelessFinderJewelId } from '@webpob/calc';

export interface Poe2TimelessJewelFinderModalProps {
  socketNodeId?: number;
  initialJewelKey?: Poe2TimelessFinderJewelId;
  initialConqueror?: string;
  initialExactSeed?: number;
  initialDesecratedOverrides?: readonly string[];
  onClose: () => void;
}

export function Poe2TimelessJewelFinderModal(_props: Poe2TimelessJewelFinderModalProps) {
  return null;
}
