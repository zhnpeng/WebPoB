export type OfficialItemTemplateTuple = readonly [string, string, string?];

/**
 * Browser bundle entry: starts empty so the 360 kB official item template
 * dictionary is never duplicated in main-thread and Web Worker JS bundles.
 * Loaded once via `loadOfficialItemTemplates('/data')` from `/data/i18n-item-templates.json`.
 */
export const INITIAL_OFFICIAL_ITEM_TEMPLATES: readonly OfficialItemTemplateTuple[] = [];
