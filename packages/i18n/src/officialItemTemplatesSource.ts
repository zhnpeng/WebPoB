import rawTemplates from './officialItemTemplates.json';

export type OfficialItemTemplateTuple = readonly [string, string, string?];

export const INITIAL_OFFICIAL_ITEM_TEMPLATES: readonly OfficialItemTemplateTuple[] =
  rawTemplates as unknown as readonly OfficialItemTemplateTuple[];
