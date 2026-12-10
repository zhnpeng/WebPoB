import type { Build, GemDefinition, Locale } from '@webpob/core';

export type GemEngravingSubCategory = 'active' | 'spirit' | 'support' | 'all';

export interface GemEngravingEquipPayload {
  gem: GemDefinition;
  level: number;
  quality: number;
  /** `'__new__'` creates a new skill group; otherwise appends to the existing `SkillGroup.id`. */
  targetGroupId: string;
}

export interface GemEngravingInspectTarget {
  gemId: string;
  level?: number;
  quality?: number;
  targetGroupId?: string;
  nonce: number;
}

export interface GemEngravingPanelProps {
  build: Build;
  gemsCatalog: GemDefinition[];
  locale: Locale;
  /** Controlled search query synced with the SkillsTab top search bar. */
  query: string;
  onQueryChange: (nextQuery: string) => void;
  /** Optional external request to inspect a specific gem (e.g. clicking Info on a socketed gem or empty group). */
  inspectTarget?: GemEngravingInspectTarget | null;
  onEquipGem: (payload: GemEngravingEquipPayload) => void;
  onClose: () => void;
}

export const GEM_ENGRAVING_NEW_GROUP_ID = '__new__';

export const GEM_ENGRAVING_TEST_IDS = {
  topSearchInput: 'skills-top-gem-search-input',
  toggleBtn: 'toggle-gem-engraving-btn',
  panel: 'gem-engraving-panel',
  closeBtn: 'close-gem-engraving-btn',
  classBar: 'engraving-class-bar',
  classPillPrefix: 'engraving-class-',
  categoryBar: 'engraving-category-bar',
  categoryPillPrefix: 'engraving-category-',
  tierGrid: 'engraving-tier-grid',
  tierRow: 'engraving-tier-row',
  gemTile: 'engraving-gem-tile',
  detailCard: 'engraving-detail-card',
  detailLevelInput: 'engraving-detail-level-input',
  detailLevel21Btn: 'engraving-detail-level-21-btn',
  detailQualityInput: 'engraving-detail-quality-input',
  detailQualityToggle: 'engraving-detail-quality-toggle',
  detailQuality23Btn: 'engraving-detail-quality-23-btn',
  detailDescription: 'engraving-detail-description',
  detailStats: 'engraving-detail-stats',
  targetGroupSelect: 'engraving-target-group-select',
  equipBtn: 'engraving-equip-gem-btn',
  resetClassBtn: 'engraving-reset-class-btn',
  resetCategoryBtn: 'engraving-reset-category-btn',
  inspectSocketedBtn: 'inspect-socketed-gem-btn',
} as const;
