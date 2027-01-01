import { readFileSync } from 'node:fs';
import type { Build, GameId } from '@webpob/core';
import { parseItemText, xmlToBuild } from '@webpob/codec';
import { registerLocaleOverlay, registerUniques } from '@webpob/data';

export const locales = ['en', 'zh-CN', 'zh-TW'] as const;
export type SampleLocale = typeof locales[number];

interface NativeInput {
  clipboard: string[];
  customMods: string;
  amuletInstead?: { clipboard: string; customMods: string };
}

interface Step {
  oracleId: string;
  configXml?: string;
  parried?: boolean;
  main?: number;
  slot?: string;
  disableGroup?: number;
  disableGem?: string;
  disableGrant?: boolean;
  swap?: boolean;
  fullCost?: boolean;
  emptySocket?: boolean;
  unequip?: string;
  expected: Record<string, number>;
}

interface Sample {
  caseId: string;
  title: string;
  locales: Record<SampleLocale, NativeInput>;
  xml: string;
  steps: Step[];
  // Common mechanic lines absent from the bilingual item template tables.
  fixedMod?: string;
  passivePath?: number[];
}

export const shards = (['poe1', 'poe2'] as const).map(game => {
  const treeVersion = game === 'poe1' ? '3_30' : '1_0';
  const file = game + '/' + treeVersion + '.json';
  const url = new URL('../../../fixtures/oracle/localized/' + file, import.meta.url);
  return { game, treeVersion, file, cases: JSON.parse(readFileSync(url, 'utf8')) as Sample[] };
});

function reference(sample: Sample, step: Step) {
  let xml = sample.xml.replace('<!-- rotation -->', step.configXml ?? '');
  if (step.main) xml = xml.replace(/mainSocketGroup="\d+"/, `mainSocketGroup="${step.main}"`);
  if (step.slot) xml = xml.replace('slot="Weapon 1"', `slot="${step.slot}"`);
  if (step.swap) xml = xml.replace(/<(Items|ItemSet) /g, '<$1 useSecondWeaponSet="true" ');
  if (step.disableGrant) xml = xml.replace('enableGlobal2="true"', 'enableGlobal2="false"');
  if (step.fullCost) xml = xml.replace('50%', '100%');
  if (step.emptySocket) xml = xml.replace(/<Sockets>.*?<\/Sockets>/, '');
  if (step.unequip) xml = xml.replace(`<Slot name="${step.unequip}" itemId="1"/>`, '');
  let group = 0;
  if (step.disableGroup) xml = xml.replace(/<Skill enabled="true"/g,
    text => ++group === step.disableGroup ? '<Skill enabled="false"' : text);
  if (step.disableGem) xml = xml.replace(/<Gem [^>]+>/g,
    text => text.includes(`nameSpec="${step.disableGem}"`) ? text.replace('enabled="true"', 'enabled="false"') : text);
  return xml;
}

export const localizedCases = shards.flatMap(({ game, cases }) => cases.flatMap(sample =>
  sample.steps.map(step => ({
    game, sample, step, id: step.oracleId,
    xml: reference(sample, step),
  })),
));
export type LocalizedCase = typeof localizedCases[number];

export function localizedCase(id: string): LocalizedCase {
  const entry = localizedCases.find(row => row.id === id);
  if (!entry) throw new Error('Unknown localized oracle ' + id);
  return entry;
}

export function registerLocalizedItems() {
  const read = (file: string) => JSON.parse(readFileSync(
    new URL('../../../apps/web/public/data/' + file + '.json', import.meta.url), 'utf8'));
  for (const { game } of shards) {
    registerUniques(read(game + '-uniques'));
    registerLocaleOverlay(game, 'zh-TW', read(game + '-i18n-zh-TW'));
  }
}

function paste(game: GameId, text: string, id: string) {
  const item = parseItemText(text, id, game);
  if (!item) throw new Error('Invalid clipboard item ' + id);
  return item;
}

// The English XML supplies tree, slots and gem links. Replace the entire item collection
// and custom text before calculation, including the English clipboard control.
export function pasteBuild(entry: LocalizedCase, locale: SampleLocale, amulet = false): Build {
  const build = xmlToBuild(entry.xml);
  const input = entry.sample.locales[locale];
  const ids = Object.keys(build.items);
  if (ids.length !== input.clipboard.length) throw new Error('Unpaired items in ' + entry.id);
  build.items = Object.fromEntries(input.clipboard.map((text, i) => {
    const id = 'imp_item_' + (i + 1);
    if (!ids.includes(id)) throw new Error('Missing item ' + id);
    const item = paste(entry.game, text, id);
    // Keep the clipboard itself native. The helmet enchant and extra web line
    // are canonical setup modifiers, independent of item text recognition.
    const line = entry.sample.fixedMod;
    if (line && i === 0) {
      item.explicits.push(line);
      item.modLines = [...item.modLines ?? [], { bucket: 'explicit', line }];
      // Rebuild XML from the edited buckets instead of stale pasted text.
      delete item.rawText;
    }
    return [id, item];
  }));
  build.config.customMods = entry.step.fullCost ? input.customMods.replace('50%', '100%') : input.customMods;
  if (entry.step.parried !== undefined) {
    build.config.rawInputs = { ...build.config.rawInputs, parryActive: entry.step.parried };
  }
  if (amulet) {
    const alt = input.amuletInstead;
    if (!alt) throw new Error('Missing amulet variant for ' + entry.id);
    const id = 'imp_item_' + (ids.length + 1);
    build.items[id] = paste(entry.game, alt.clipboard, id);
    build.equipped.Amulet = id;
    build.config.customMods = alt.customMods;
  }
  return build;
}
