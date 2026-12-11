import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Locale, LocalizedText, PassiveNode, PassiveTreeData } from '@webpob/core';
import { applyLocaleOverlayToTree, registerLocaleOverlay, type LocaleOverlayPack } from '../localeOverlay.js';
import { hydrateCompactTree, resolvePassiveNodeForClass, type CompactTreePayload } from '../treeLoader.js';
import { registerTreeData, setLatestTreeVersion } from '../trees.js';

// Runtime integration with the UI's formatter; i18n is not a production data dependency.
const i18n = await vi.importActual<{
  localizeText: (text: LocalizedText, locale: Locale) => string;
  localizeStatLine: (text: string, locale: Locale) => string;
  toTraditionalZh: (text: string) => string;
}>('@webpob/i18n');
const read = <T>(file: string): T => JSON.parse(readFileSync(new URL(`../../../../apps/web/public/data/${file}`, import.meta.url), 'utf8'));
const shipped = read<LocaleOverlayPack>('poe2-i18n-zh-TW.json');
const payloads = {
  '0_5': read<CompactTreePayload>('poe2-tree-0_5.json'),
  '1_0': read<CompactTreePayload>('poe2-tree-1_0.json'),
};
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const withoutScopes = (): LocaleOverlayPack => ({ ...clone(shipped), treeOverlays: {} });
function load(version: keyof typeof payloads): PassiveTreeData {
  const tree = hydrateCompactTree(clone(payloads[version]));
  registerTreeData(tree);
  return tree;
}
function display(node: PassiveNode, locale: Locale): { name: string; stats: string[] } {
  const lines = locale === 'en' ? node.stats
    : locale === 'zh-CN' ? node.statsZh ?? node.stats
      : node.statsZhTw ?? node.statsZh?.map(i18n.toTraditionalZh) ?? node.stats;
  return { name: i18n.localizeText(node.name, locale), stats: lines.map(line => /[\u4e00-\u9fff]/.test(line) || locale === 'en' ? line : i18n.localizeStatLine(line, locale)) };
}
function assertBothTrees(old: PassiveTreeData, current: PassiveTreeData): void {
  expect(display(old.nodes[151]!, 'en')).toEqual({ name: 'Accuracy', stats: ['16% increased Accuracy Rating at Close Range'] });
  expect(display(old.nodes[151]!, 'zh-CN')).toEqual({ name: '命中', stats: ['近程命中值提高 16%'] });
  expect(display(old.nodes[151]!, 'zh-TW')).toEqual({ name: '命中', stats: ['在近距離下，增加16%命中值'] });
  expect(display(current.nodes[151]!, 'en')).toEqual({ name: 'Frenzy Charge Duration', stats: ['20% increased Frenzy Charge Duration'] });
  expect(display(current.nodes[151]!, 'zh-CN')).toEqual({ name: '狂怒球持续时间', stats: ['狂怒球持续时间延长 20%'] });
  expect(display(current.nodes[151]!, 'zh-TW')).toEqual({ name: '狂怒球持續時間', stats: ['增加20%狂怒球持續時間'] });
  expect(display(old.nodes[60]!, 'zh-TW')).toEqual({ name: '致盲機率', stats: ['擊中敵人時有5%機率致盲'] });
  expect(display(current.nodes[60]!, 'en')).toEqual({ name: 'Blind Effect', stats: ['20% increased Blind Effect'] });
  expect(display(current.nodes[60]!, 'zh-CN')).toEqual({ name: '致盲效果', stats: ['致盲效果提高20%'] });
  expect(display(current.nodes[60]!, 'zh-TW')).toEqual({ name: '致盲效果', stats: ['增加20%致盲效果'] });
  expect(display(current.nodes[64340]!, 'zh-TW')).toEqual({ name: '幻影傷害', stats: ['幻影造成的傷害增加 12%'] });
  expect(display(current.nodes[65349]!, 'zh-TW')).toEqual({ name: '戰團：入門', stats: ['選擇一個戰團以揭示新的天賦技能'] });
}

describe('PoE 2 exact-version Traditional Chinese passive overlays', () => {
  it('ships a full 1.0 scope matching every canonical node and stat count', () => {
    const scope = shipped.treeOverlays?.['1_0'];
    expect(scope).toBeDefined();
    expect(Object.keys(scope!.nodes)).toHaveLength(payloads['1_0'].nodes.length);
    for (const node of payloads['1_0'].nodes) {
      expect(scope!.nodes[node.id], `${node.id} ${node.en}`).toMatch(/[\u4e00-\u9fff]/);
      expect(scope!.nodeStats[node.id]).toHaveLength(node.st?.length ?? 0);
      for (const line of scope!.nodeStats[node.id]!) expect(line).not.toMatch(/[A-Za-z]{3}|\[[^\]]+\]|<[^>]+>/);
    }
    expect(scope!.nodes['151']).not.toBe(shipped.nodes['151']);
    expect(scope!.nodeStats['151']).not.toEqual(shipped.nodeStats['151']);
  });

  it.each([['0_5', '1_0'], ['1_0', '0_5']] as const)('overlay before trees, loaded %s then %s, preserves both runtime versions', (first, second) => {
    registerLocaleOverlay('poe2', 'zh-TW', clone(shipped));
    const a = load(first), b = load(second);
    assertBothTrees(first === '0_5' ? a : b, first === '1_0' ? a : b);
    registerLocaleOverlay('poe2', 'zh-TW', clone(shipped));
    assertBothTrees(first === '0_5' ? a : b, first === '1_0' ? a : b);
  });

  it.each([['0_5', '1_0'], ['1_0', '0_5']] as const)('overlay after trees, loaded %s then %s, updates every registered version', (first, second) => {
    registerLocaleOverlay('poe2', 'zh-TW', withoutScopes());
    const a = load(first), b = load(second);
    setLatestTreeVersion('poe2', first); // The non-latest tree must be updated too.
    registerLocaleOverlay('poe2', 'zh-TW', clone(shipped));
    const old = first === '0_5' ? a : b, current = first === '1_0' ? a : b;
    assertBothTrees(old, current);
    // Hydration after an overlay replacement must behave identically to existing trees.
    assertBothTrees(load('0_5'), load('1_0'));
  });

  it('normalizes v1.0 and 1-0 to the exact 1_0 scope without using another version', () => {
    registerLocaleOverlay('poe2', 'zh-TW', clone(shipped));
    for (const version of ['v1.0', '1-0']) {
      const payload = clone(payloads['1_0']);
      payload.version = version;
      const tree = hydrateCompactTree(payload);
      expect(display(tree.nodes[151]!, 'zh-TW').name).toBe('狂怒球持續時間');
    }
    const future = clone(payloads['1_0']);
    future.version = '1_1';
    expect(hydrateCompactTree(future).nodes[151]!.name.zhTw).toBeUndefined();
  });

  it('missing/partial scopes restore current native text rather than stale global or prior scoped values', () => {
    registerLocaleOverlay('poe2', 'zh-TW', withoutScopes());
    const current = load('1_0');
    current.nodes[60]!.name.zhTw = '原生致盲效果';
    current.nodes[60]!.statsZhTw = ['原生致盲效果增加20%'];
    registerLocaleOverlay('poe2', 'zh-TW', clone(shipped));
    expect(display(current.nodes[60]!, 'zh-TW').name).toBe('致盲效果');
    const partial = clone(shipped);
    delete partial.treeOverlays!['1_0']!.nodes['60'];
    delete partial.treeOverlays!['1_0']!.nodeStats['60'];
    registerLocaleOverlay('poe2', 'zh-TW', partial);
    expect(display(current.nodes[60]!, 'zh-TW')).toEqual({ name: '原生致盲效果', stats: ['原生致盲效果增加20%'] });
    registerLocaleOverlay('poe2', 'zh-TW', withoutScopes());
    expect(current.nodes[151]!.name.zhTw).toBeUndefined();
    expect(current.nodes[151]!.statsZhTw).toBeUndefined();
    expect(display(current.nodes[151]!, 'zh-TW').name).toBe('狂怒球持續時間');
    expect(display(current.nodes[151]!, 'zh-TW').stats.join()).not.toContain('命中');
  });

  it('class-option shadow lookups use the selected version scope and restore on re-registration', () => {
    const pack = clone(shipped);
    pack.treeOverlays!['0_5'] = { nodes: { '31707': '版本限定法術與召喚物傷害' }, nodeStats: { '31707': ['版本限定法術傷害增加8%', '版本限定召喚物傷害增加8%'] } };
    registerLocaleOverlay('poe2', 'zh-TW', pack);
    const tree = load('0_5');
    const option = resolvePassiveNodeForClass(tree.nodes[1755]!, 'poe2', 'Witch', 'Blood Mage');
    expect(display(option, 'zh-TW')).toEqual({ name: '版本限定法術與召喚物傷害', stats: ['版本限定法術傷害增加8%', '版本限定召喚物傷害增加8%'] });
    pack.treeOverlays!['0_5'] = { nodes: {}, nodeStats: {} };
    registerLocaleOverlay('poe2', 'zh-TW', pack);
    const restored = resolvePassiveNodeForClass(tree.nodes[1755]!, 'poe2', 'Witch', 'Blood Mage');
    expect(restored.name.zhTw).toBeUndefined();
    expect(restored.statsZhTw).toBeUndefined();
    applyLocaleOverlayToTree(tree);
    expect(resolvePassiveNodeForClass(tree.nodes[1755]!, 'poe2', 'Witch', 'Blood Mage').name.zhTw).toBeUndefined();
  });

  it('keeps PoE 1 global overlay semantics', () => {
    const pack = read<LocaleOverlayPack>('poe1-i18n-zh-TW.json');
    registerLocaleOverlay('poe1', 'zh-TW', pack);
    const tree = hydrateCompactTree(read<CompactTreePayload>('poe1-tree-3_30.json'));
    const node = Object.values(tree.nodes).find(node => Boolean(pack.nodes[node.id]) && Boolean(pack.nodeStats[node.id]?.length))!;
    expect(display(node, 'zh-TW')).toEqual({ name: pack.nodes[node.id], stats: pack.nodeStats[node.id] });
  });
});
