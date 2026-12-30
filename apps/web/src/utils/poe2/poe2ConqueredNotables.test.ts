import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createEmptyBuild, findShortestPathToNode, hydrateCompactTree, registerTimelessJewelData } from '@webpob/data';
import { POE2_TIMELESS_DESECRATED_OVERRIDES } from '@webpob/i18n';
import { workshopSeedInput } from '../../components/poe2/Poe2JewelWorkshopModal';
import {
  findPoe2TimelessContextForNode, formatPoe2ConqueredByKey, isPoe2NodeOverrideActiveForContext,
  lookupPoe2TimelessPassiveByName, localizePoe2TimelessStat, resolveActivePoe2TimelessContext,
  resolveActivePoe2TimelessContexts, resolvePoe2TimelessPassive,
} from './poe2ConqueredNotables';

const tree = hydrateCompactTree(JSON.parse(readFileSync(
  new URL('../../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8',
)));
function timelessBuild(abyss = false) {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = '1_0';
  build.items.timeless = {
    id: 'timeless', name: abyss ? 'Undying Hate' : 'Heroic Tragedy',
    baseName: 'Timeless Jewel', rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [],
    explicits: [abyss ? 'Glorifying the defilement of 79 souls in tribute to Amanamu'
      : 'Remembrancing 100 songworthy deeds by the line of Medved'],
  };
  build.tree.allocatedNodeIds = [38615, 16820];
  build.tree.socketedJewels = { 38615: 'timeless' };
  return build;
}

const official = JSON.parse(readFileSync(new URL('../../../public/data/poe2-timeless-jewels.json', import.meta.url), 'utf8'));
type Row = { id: string; dn: string; dnZh: string; dnZhTw: string; dnZhAliases?: string[]; sd: string[] };
const rows = (Object.values(official.legionPassives) as Row[]).filter(row => /^(kalguur|abyss)_/.test(row.id));

it('gives overlaps to the lowest active Historic socket and honors the limit when enabled', () => {
  registerTimelessJewelData('poe2', official);
  try {
    const build = timelessBuild();
    build.classId = 'Witch';
    const allocated = new Set([tree.classStartNodeIds.Witch!]);
    for (const id of [38615, 17820, 33722]) {
      for (const node of findShortestPathToNode(tree, allocated, id)) allocated.add(node);
    }
    build.tree.allocatedNodeIds = [...allocated];
    build.items.abyss = { ...timelessBuild(true).items.timeless!, id: 'abyss' };
    build.tree.socketedJewels![17820] = 'abyss';
    build.config.rawInputs = { ignoreJewelLimits: true };

    const contexts = resolveActivePoe2TimelessContexts(build, tree);
    expect(contexts.map(context => context.socketNodeId)).toEqual([17820, 38615]);
    const [first, second] = contexts;
    for (const id of [33722, 16820, 55048]) {
      expect(findPoe2TimelessContextForNode(contexts, id)).toBe(first);
      expect(second!.nodesInRadius.some(node => node.id === id)).toBe(false);
    }
    expect(first!.keystones.map(node => node.id)).toContain(55048);
    expect(second!.keystones.map(node => node.id)).not.toContain(55048);
    expect(first!.notables.map(node => node.id)).toContain(16820);
    expect(second!.notables.map(node => node.id)).not.toContain(16820);
    expect(findPoe2TimelessContextForNode(contexts, 28267)).toBe(second);
    const override = { name: 'Scorched Earth', stats: ['40% increased Fire Damage'], conqueredBy: 'Heroic Tragedy:Medved:100:38615' };
    for (const [id, active] of [[28267, true], [16820, false]] as const) {
      expect(isPoe2NodeOverrideActiveForContext(id, override, findPoe2TimelessContextForNode(contexts, id))).toBe(active);
    }

    build.config.rawInputs.ignoreJewelLimits = false;
    expect(resolveActivePoe2TimelessContexts(build, tree).map(context => context.socketNodeId)).toEqual([17820]);
    expect(resolveActivePoe2TimelessContext(build, tree)?.socketNodeId).toBe(17820);
  } finally {
    registerTimelessJewelData('poe2', null);
  }
});

it.each([false, true])('matches official names and stats with metadata registered = %s', loaded => {
  registerTimelessJewelData('poe2', loaded ? official : null);
  try {
    expect(rows).toHaveLength(77);
    const notables = rows.filter(row => row.id.includes('_notable'));
    expect(notables).toHaveLength(67);
    expect(notables.flatMap(row => row.dnZhAliases ?? [])).toHaveLength(59);
    for (const [name, alias, en] of [
      ['炽炎之地', '焦土', 'Scorched Earth'],
      ['黑暗狂信者', '黑暗门徒', 'Disciple of Darkness'],
      ['远古要塞', '远古坚堡', 'Ancient Bastion'],
    ] as const) {
      const canonical = lookupPoe2TimelessPassiveByName(name);
      expect(canonical).toMatchObject({ en, zhCn: name, aliases: [alias] });
      expect(lookupPoe2TimelessPassiveByName(alias)).toBe(canonical);
    }
    for (const row of rows) {
      for (const name of [row.dn.toUpperCase(), row.dnZh, row.dnZhTw, ...(row.dnZhAliases ?? [])]) {
        const passive = lookupPoe2TimelessPassiveByName(' ' + name + ' ')!;
        expect(passive).toMatchObject({ en: row.dn, zhCn: row.dnZh, zhTw: row.dnZhTw });
        expect(passive.aliases).toEqual(row.dnZhAliases ?? []);
        if (row.dn !== 'Tribute') expect(passive).toMatchObject({ id: row.id, stats: row.sd });
      }
      for (const line of row.sd) {
        for (const locale of ['zh-CN', 'zh-TW'] as const) {
          const stat = localizePoe2TimelessStat(line, locale);
          expect(stat, line).toMatch(/[\u3400-\u9fff]/);
          expect(stat, line).not.toMatch(/[a-z\[\]|]/i);
          if (line.includes('Tribute')) expect(stat).toContain(locale === 'zh-CN' ? '贡品' : '貢禮');
        }
      }
    }
    expect(lookupPoe2TimelessPassiveByName('Unknown')).toBeUndefined();
    expect(localizePoe2TimelessStat('+5 to [Tribute|Tribute]', 'zh-TW')).toBe('+5貢禮');
    expect(POE2_TIMELESS_DESECRATED_OVERRIDES).toHaveLength(25);
    for (const option of POE2_TIMELESS_DESECRATED_OVERRIDES) {
      const { id, en, zhCn, zhTw, stats, statsZh, statsZhTw } = option;
      const expected = { id, en, zhCn, zhTw, stats, statsZh, statsZhTw };
      for (const name of [en, zhCn, zhTw]) {
        expect(lookupPoe2TimelessPassiveByName(name)).toMatchObject(expected);
      }
    }
    const kingslayer = lookupPoe2TimelessPassiveByName('Kingslayer')!;
    for (const stats of [kingslayer.stats, kingslayer.statsZh, kingslayer.statsZhTw]) {
      expect(resolvePoe2TimelessPassive({ stats })).toBe(kingslayer);
    }
  } finally {
    registerTimelessJewelData('poe2', null);
  }
});

it('merges additional catalog aliases with legacy spellings', () => {
  const row = rows.find(row => row.id === 'abyss_notable_1')!;
  registerTimelessJewelData('poe2', {
    ...official,
    legionPassives: { [row.id]: { ...row, dnZhAliases: ['旧译名'] } },
  });
  try {
    const canonical = lookupPoe2TimelessPassiveByName('黑暗狂信者');
    expect(canonical?.aliases).toEqual(['黑暗门徒', '旧译名']);
    expect(lookupPoe2TimelessPassiveByName('旧译名')).toBe(canonical);
    expect(lookupPoe2TimelessPassiveByName('黑暗门徒')).toBe(canonical);
  } finally {
    registerTimelessJewelData('poe2', null);
  }
});

it.each([false, true])('resolves the 1_0 socket, active allocation order and candidate pool (abyss = %s)', abyss => {
  const build = timelessBuild(abyss);
  const context = resolveActivePoe2TimelessContext(build, tree)!;
  expect(context.socketNodeId).toBe(38615);
  expect(context.parsed).toMatchObject({ conqueror: abyss ? 'Amanamu' : 'Medved', seed: abyss ? 79 : 100, radiusLabel: 'Very Large' });
  expect(context.radiusPx).toBe(1260);
  expect(context.keystones.map(node => node.id)).toEqual([55048]);
  expect(context.notables.map(node => node.id)).toEqual([
    16820, 4091, 11428, 17229, 21784, 23078, 27388, 28267, 35966, 43939, 45632, 45874, 48565, 53030, 53910, 55450, 59433,
  ]);
  expect(context.candidates.map(p => p.id)).toEqual(Array.from({ length: abyss ? 30 : 37 },
    (_, i) => (abyss ? 'abyss_notable_' : 'kalguur_notable') + (i + 1)));
  expect(context.solved).toBeNull();
  expect(context.desecratedOverrides).toHaveLength(abyss ? 25 : 0);
});

it('uses the exact solver candidate set for a socket near a Sinister Jewel Socket', () => {
  registerTimelessJewelData('poe2', official);
  try {
    const build = timelessBuild();
    build.tree.allocatedNodeIds = [33631];
    build.tree.socketedJewels = { 33631: 'timeless' };
    const context = resolveActivePoe2TimelessContext(build, tree);
    expect(context?.solved?.notables.size).toBe(3);
    expect(context?.notables.map(node => node.id).sort()).toEqual([...context!.solved!.candidateNodeIds].sort());
    expect(context?.notables.map(node => node.id)).not.toContain(11184);
  } finally {
    registerTimelessJewelData('poe2', null);
  }
});

it('prunes a disconnected socket when the class root is allocated', () => {
  const build = timelessBuild();
  build.tree.allocatedNodeIds.push(tree.classStartNodeIds[build.classId]!);
  expect(resolveActivePoe2TimelessContext(build, tree)).toBeNull();
});

it.each([
  ['Undying Hate', 79, 30977],
  ['Heroic Tragedy', 100, 8000],
] as const)('uses %s bounds on input and on blur', (kind, min, max) => {
  let value = '';
  const input = workshopSeedInput(value, next => { value = next; }, kind);
  expect(input).toMatchObject({ min, max });
  for (const n of [min - 1, min, max, max + 1]) {
    input.onChange({ currentTarget: { value: String(n) } });
    expect(value).toBe(String(n));
    input.onBlur({ currentTarget: { value } });
    expect(value).toBe(String(Math.max(min, Math.min(max, n))));
  }
});

it('requires a matching jewel, conqueror, seed, socket and covered Notable for a keyed replacement', () => {
  const context = resolveActivePoe2TimelessContext(timelessBuild(), tree)!;
  const key = formatPoe2ConqueredByKey(context.parsed, context.socketNodeId);
  expect(key).toBe('Heroic Tragedy:Medved:100:38615');
  const override = { name: 'Custom', stats: ['+1 to Strength'], conqueredBy: ` ${key.toUpperCase()} ` };
  expect(isPoe2NodeOverrideActiveForContext(28267, override, context)).toBe(true);
  expect(isPoe2NodeOverrideActiveForContext(28267, override, null)).toBe(false);
  expect(isPoe2NodeOverrideActiveForContext(33722, override, context)).toBe(false);
  expect(isPoe2NodeOverrideActiveForContext(28267, override, { ...context, notables: [] })).toBe(false);
  for (const conqueredBy of ['Undying Hate:Medved:100:38615', 'Heroic Tragedy:Vorana:100:38615',
    'Heroic Tragedy:Medved:200:38615', 'Heroic Tragedy:Medved:100:63132', 'Heroic Tragedy:Medved:0100:38615']) {
    expect(isPoe2NodeOverrideActiveForContext(28267, { ...override, conqueredBy }, context)).toBe(false);
  }
  expect(isPoe2NodeOverrideActiveForContext(28267, undefined, context)).toBe(false);
  expect(isPoe2NodeOverrideActiveForContext(28267, { ...override, stats: [' ', '{0}'] }, context)).toBe(false);
});

it.each([false, true])('restricts unkeyed exclusive names, aliases and exact stats to their jewel family (abyss = %s)', abyss => {
  const context = resolveActivePoe2TimelessContext(timelessBuild(abyss), tree)!;
  const other = resolveActivePoe2TimelessContext(timelessBuild(!abyss), tree)!;
  for (const passive of context.candidates) {
    const names = [passive.en, passive.zhCn, passive.zhTw, ...(passive.aliases ?? [])];
    for (const override of [{ stats: passive.stats }, ...names.map(name => ({ name, stats: ['+1 to Strength'] }))]) {
      expect(isPoe2NodeOverrideActiveForContext(28267, override, context)).toBe(true);
      expect(isPoe2NodeOverrideActiveForContext(28267, override, other)).toBe(false);
      expect(isPoe2NodeOverrideActiveForContext(28267, override, null)).toBe(false);
      expect(isPoe2NodeOverrideActiveForContext(33722, override, context)).toBe(false);
    }
  }
  for (const name of ['Abyssal Command', 'Clean Notable', 'Long Scrollable Override']) {
    const custom = { name, stats: ['40% increased Fire Damage'] };
    expect(isPoe2NodeOverrideActiveForContext(28267, custom, null)).toBe(true);
    expect(isPoe2NodeOverrideActiveForContext(28267, custom, context)).toBe(true);
  }
});

it('matches unnamed legacy XML overrides with reversed or localized stats across all 67 Timeless Notables while keeping custom manual overrides active', () => {
  const heroic = resolveActivePoe2TimelessContext(timelessBuild(false), tree)!;
  const abyss = resolveActivePoe2TimelessContext(timelessBuild(true), tree)!;
  for (const [ctx, other] of [[heroic, abyss], [abyss, heroic]] as const) {
    for (const passive of ctx.candidates) {
      const reversedEn = { stats: [...passive.stats].reverse() };
      const localizedCn = { stats: passive.stats.map(s => localizePoe2TimelessStat(s, 'zh-CN')) };
      const localizedTw = { stats: passive.stats.map(s => localizePoe2TimelessStat(s, 'zh-TW')) };
      for (const unnamed of [reversedEn, localizedCn, localizedTw]) {
        expect(isPoe2NodeOverrideActiveForContext(28267, unnamed, ctx), passive.id).toBe(true);
        expect(isPoe2NodeOverrideActiveForContext(28267, unnamed, other), passive.id).toBe(false);
        expect(isPoe2NodeOverrideActiveForContext(28267, unnamed, null), passive.id).toBe(false);
      }
    }
  }
  const manualUnnamed = { stats: ['+17 to Intelligence'] };
  expect(isPoe2NodeOverrideActiveForContext(28267, manualUnnamed, null)).toBe(true);
  expect(isPoe2NodeOverrideActiveForContext(28267, manualUnnamed, heroic)).toBe(true);
  expect(isPoe2NodeOverrideActiveForContext(28267, manualUnnamed, abyss)).toBe(true);
});
