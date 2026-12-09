import type { GemEngravingPanelProps } from '../utils/gemEngravingContract';
import { GEM_ENGRAVING_TEST_IDS } from '../utils/gemEngravingContract';

export function GemEngravingPanel({ onClose }: GemEngravingPanelProps) {
  return (
    <div data-testid={GEM_ENGRAVING_TEST_IDS.panel}>
      <button type="button" data-testid={GEM_ENGRAVING_TEST_IDS.closeBtn} onClick={onClose}>
        ×
      </button>
    </div>
  );
}
