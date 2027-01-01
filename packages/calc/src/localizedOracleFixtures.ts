import { readFileSync } from 'node:fs';
import type { Build, GameId } from '@webpob/core';
import { parseItemText, xmlToBuild } from '@webpob/codec';
import { findGemByName, getLocalizedUniqueName, registerLocaleOverlay, registerUniques } from '@webpob/data';

export const locales = ['en', 'zh-CN', 'zh-TW'] as const;
export type SampleLocale = typeof locales[number];

interface NativeInput {
  clipboard: string[];
  customMods: string;
  skills?: (string | null)[];
  extraCurse?: string;
  passive?: { id: number; name: string; lines: string[]; alternateLines?: string[] };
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
  variant?: string;
  moveGroup?: number;
  moveWeapons?: boolean;
  exchangeRings?: boolean;
  removeNode?: number;
  extraCurse?: boolean;
  removeFree?: boolean;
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
  fixedMods?: { item: number; bucket: 'implicit' | 'explicit'; index: number; line: string }[];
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
  if (step.swap) xml = xml.replace(/<(Items|ItemSet) /g, '<$1 weaponSet="2" useSecondWeaponSet="true" ');
  if (step.moveWeapons) xml = xml.replace(/Weapon [12]"/g, match => match.slice(0, -1) + ' Swap"');
  if (step.moveGroup) {
    let index = 0;
    xml = xml.replace(/<Skill [^>]+>/g, tag => ++index === step.moveGroup
      ? tag.replace(/slot="Weapon [12]/, '$& Swap') : tag);
  }
  if (step.removeNode) xml = xml.replace(',' + step.removeNode + ',', ',');
  if (step.exchangeRings) xml = xml.replace(/Slot name="Ring ([12])"/g, (_, n) => 'Slot name="Ring ' + (3 - Number(n)) + '"');
  if (step.extraCurse) xml = xml.replace('\n</Item>', '\nYou can apply an additional Curse\n</Item>');
  if (step.removeFree) xml = xml.replace('\nDetermination has no Reservation', '');
  if (step.disableGrant) xml = xml.replace('enableGlobal2="true"', 'enableGlobal2="false"');
  if (step.fullCost) xml = xml.replace('50%', '100%');
  if (step.emptySocket) xml = xml.replace(/<Sockets>.*?<\/Sockets>/, '');
  if (step.unequip) xml = xml.replace(/<Slot name="([^"]+)" itemId="\d+"\/>/g,
    (tag, slot) => slot === step.unequip ? '' : tag);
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
  if (input.skills) {
    if (input.passive && entry.step.removeNode !== input.passive.id &&
        !build.tree.allocatedNodeIds.includes(input.passive.id)) throw new Error('Missing native passive ' + input.passive.name);
    const gems = build.skills.flatMap(group => group.gems);
    if (input.skills.length !== gems.length) throw new Error('Unpaired skills in ' + entry.id);
    input.skills.forEach((name, index) => {
      const gem = gems[index]!;
      // The item-granted Raise Spiders has no Traditional Chinese gem name.
      if (name === null && locale === 'zh-TW' && gem.gemId === 'poe1_raisespiders') return;
      const native = name && findGemByName(entry.game, name);
      if (!native || native.id !== gem.gemId) throw new Error('Unpaired skill ' + name + ' / ' + gem.gemId);
      gem.gemId = native.id;
    });
  }
  const ids = Object.keys(build.items);
  if (ids.length !== input.clipboard.length) throw new Error('Unpaired items in ' + entry.id);
  build.items = Object.fromEntries(input.clipboard.map((text, i) => {
    const id = 'imp_item_' + (i + 1);
    if (!ids.includes(id)) throw new Error('Missing item ' + id);
    if (entry.step.extraCurse && i === 0) text += '\n' + input.extraCurse;
    const item = paste(entry.game, text, id);
    // A TW paste can populate the legacy nameZh slot. Keep both official
    // labels on the granted skill source across an English XML round trip.
    if (input.skills && item.rarity === 'UNIQUE' && locale === 'zh-TW') {
      item.nameZhTw = getLocalizedUniqueName(item.name, 'zh-TW', entry.game);
      item.nameZh = getLocalizedUniqueName(item.name, 'zh-CN', entry.game);
    }
    // Socket colours and links belong to the reference loadout, like gem levels.
    const source = build.items[id]!;
    if (source.sockets) {
      item.sockets = source.sockets;
      item.socketCount = source.socketCount;
      item.filledSocketCount = source.filledSocketCount;
    }
    if (entry.sample.fixedMods) {
      for (const mod of entry.sample.fixedMods) {
        if (mod.item !== i + 1 || (entry.step.removeFree && mod.line === 'Determination has no Reservation')) continue;
        const lines = mod.bucket === 'implicit' ? item.implicits : item.explicits;
        if (mod.index > lines.length) throw new Error('Missing native mod in ' + entry.id + ' / ' + mod.line);
        lines.splice(mod.index, 0, mod.line);
      }
      item.modLines = [
        ...item.implicits.map(line => ({ bucket: 'implicit' as const, line })),
        ...item.explicits.map(line => ({ bucket: 'explicit' as const, line })),
      ];
      delete item.rawText;
    }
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
