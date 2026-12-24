import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hydrateCompactTree, type CompactTreePayload } from '../treeLoader.js';
import { areNodeUnlockConstraintsMet, findShortestPathToNode, getSelectedPassiveVariantEffect, inferPassiveVariantEffects, resolvePassiveUnlockSet } from '../trees.js';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../../../apps/web/public/data/${name}`, import.meta.url), 'utf8'));
const payload: CompactTreePayload = read('poe2-tree-1_0.json');
const tree = hydrateCompactTree(payload);
const historical: CompactTreePayload = read('poe2-tree-0_5.json');
const overlay = read('poe2-i18n-zh-TW.json');
const branches = [
  [19007, [15234, 15479, 29066, 52449]],
  [19993, [26959, 38214, 40578, 54987]],
  [20051, [2349, 5252, 9029, 62321]],
] as const;
const parentAllocation = new Set([62386, 42459, 635]);

describe('official PoE 2 1.0 Warband choices', () => {
  it.each(branches)('infers legacy effect %i from agreeing allocated branch notables', (effectId, ids) => {
    expect(inferPassiveVariantEffects(tree, [...parentAllocation, ...ids], {}, 'Master at Arms')).toEqual({ 635: String(effectId) });
  });

  it('preserves explicit selections and unrelated metadata without mutating inputs', () => {
    const explicit = { 635: '19007', 999: 'unrelated' };
    expect(inferPassiveVariantEffects(tree, [...parentAllocation, 2349], explicit, 'Master at Arms')).toEqual(explicit);
    expect(inferPassiveVariantEffects(tree, [...parentAllocation, 2349], { 635: 'invalid' }, 'Master at Arms')).toEqual({ 635: '20051' });
    expect(explicit).toEqual({ 635: '19007', 999: 'unrelated' });
  });

  it.each([
    [635, 2349, 40578], [635, 2349, 40578, 5252], [2349], [635, 65349, 2714, 56149, 36093],
  ])('does not infer from conflicting, missing-parent or preview-only allocations %j', (...ids) => {
    expect(inferPassiveVariantEffects(tree, ids, {}, 'Master at Arms')).toEqual({});
  });

  it('requires matching parent and dependant ascendancies when an active ascendancy is supplied', () => {
    expect(inferPassiveVariantEffects(tree, [635, 2349], {}, 'Knight')).toEqual({});
    expect(inferPassiveVariantEffects(tree, [635, 2349], {}, '  MASTER AT ARMS  ')).toEqual({ 635: '20051' });
    expect(inferPassiveVariantEffects(tree, [635, 2349])).toEqual({ 635: '20051' });
    const foreignBranch = { ...tree, nodes: { ...tree.nodes, 2349: { ...tree.nodes[2349]!, unlockConstraint: { nodes: [20051], ascendancy: 'Knight' } } } };
    expect(inferPassiveVariantEffects(foreignBranch, [635, 2349], {}, 'Master at Arms')).toEqual({});
  });

  it('publishes the three official variant effect IDs on Lessons in War, not as graph nodes', () => {
    expect(tree.nodes[635]!.variantEffects?.map(effect => effect.id)).toEqual([19007, 19993, 20051]);
    expect(tree.nodes[635]!.name.en).toBe('Lessons in War');
    expect(tree.nodes[635]!.variantEffects?.map(effect => effect.stats)).toEqual([
      ['Grants Skill: Forge of the Molten One'],
      ['Grants Skill: Tempest of the Snowy Peaks'],
      ['Grants Skill: Conduit of the Stormy Seas'],
    ]);
    for (const [id] of branches) expect(tree.nodes[id]).toBeUndefined();
  });

  it.each(branches)('effect %i reveals exactly its four overlapping notables and permits real-node paths', (effectId, expectedIds) => {
    const unlock = resolvePassiveUnlockSet(tree, parentAllocation, { 635: String(effectId) }, 'Master at Arms');
    const unlocked = branches.flatMap(([, ids]) => ids).filter(id => areNodeUnlockConstraintsMet(tree.nodes[id], unlock, 'Master at Arms'));
    expect(unlocked.sort((a, b) => a - b)).toEqual([...expectedIds].sort((a, b) => a - b));
    for (const id of expectedIds) {
      const path = findShortestPathToNode(tree, new Set(unlock), id);
      expect(path).toEqual([id]);
      expect(path.every(nodeId => Boolean(tree.nodes[nodeId]))).toBe(true);
    }
    for (const [other] of branches) expect(unlock.has(other)).toBe(other === effectId);
    expect([...parentAllocation]).toEqual([62386, 42459, 635]);
  });

  it('does not unlock unselected, invalid, unallocated-parent, foreign-ascendancy or injected effect IDs', () => {
    for (const unlock of [
      resolvePassiveUnlockSet(tree, parentAllocation, {}, 'Master at Arms'),
      resolvePassiveUnlockSet(tree, parentAllocation, { 635: 'bogus' }, 'Master at Arms'),
      resolvePassiveUnlockSet(tree, new Set([62386, 42459]), { 635: '19007' }, 'Master at Arms'),
      resolvePassiveUnlockSet(tree, parentAllocation, { 635: '19007' }, 'Knight'),
      resolvePassiveUnlockSet(tree, new Set([19007, 19993, 20051]), {}, 'Master at Arms'),
    ]) {
      for (const [id, nodes] of branches) {
        expect(unlock.has(id)).toBe(false);
        expect(nodes.every(nodeId => !areNodeUnlockConstraintsMet(tree.nodes[nodeId], unlock))).toBe(true);
      }
    }
    expect(getSelectedPassiveVariantEffect(tree.nodes[635], '019007')).toBeUndefined();
    expect(getSelectedPassiveVariantEffect(tree.nodes[635], '19007')?.id).toBe(19007);
  });

  it('every 1.0 unlock prerequisite is a real node or a published official choice', () => {
    const effects = new Set(Object.values(tree.nodes).flatMap(node => node.variantEffects?.map(effect => effect.id) ?? []));
    for (const node of Object.values(tree.nodes)) {
      for (const required of node.unlockConstraint?.nodes ?? []) expect(Boolean(tree.nodes[required]) || effects.has(required), `${node.id} requires ${required}`).toBe(true);
    }
  });
});

describe('PoE 2 1.0 reviewed Chinese node displays', () => {
  it.each([
    [64340, 'Shade Damage', '幽影伤害', '幻影傷害', '12% increased damage with Shades', '幻影造成的伤害提高 12%', '幻影造成的傷害增加 12%'],
    [65349, 'Warband: Introduction', '军团：入门', '戰團：入門', 'Select a Warband to reveal new Passive Skills', '选择一个战团以揭示新的天赋技能', '選擇一個戰團以揭示新的天賦技能'],
  ] as const)('renders exact EN/CN/TW names and stats for node %i', (id, en, cn, tw, statEn, statCn, statTw) => {
    const node = tree.nodes[id]!;
    expect(node.name.en).toBe(en);
    expect(node.name.zh).toBe(cn);
    expect(overlay.nodes[id]).toBe(tw);
    expect(node.stats).toEqual([statEn]);
    expect(node.statsZh).toEqual([statCn]);
    expect(overlay.nodeStats[id]).toEqual([statTw]);
  });

  it('all newly introduced and renamed/changed nodes have complete Chinese display text', () => {
    const previous = new Map(historical.nodes.map(node => [node.id, node]));
    let added = 0;
    for (const node of payload.nodes) {
      const old = previous.get(node.id);
      if (!old) added++;
      if (!old || old.en !== node.en) expect(node.zh, `${node.id}: ${node.en}`).toMatch(/[\u4e00-\u9fff]/);
      if (!old || JSON.stringify(old.st) !== JSON.stringify(node.st)) {
        expect(node.sz?.length ?? 0, `${node.id}: ${node.en}`).toBe(node.st?.length ?? 0);
        for (const line of node.sz ?? []) {
          expect(line, `${node.id}: ${node.en}`).toMatch(/[\u4e00-\u9fff]/);
          expect(line).not.toMatch(/[A-Za-z]{3}|\[[^\]]+\]|<[^>]+>|\{\d+\}/);
        }
      }
    }
    // 553 base 1.0 tree additions + 19 PoB2 v0.27.0 campaign quest reward nodes (#2970) + 15 PoE 2 1.0.1 cluster nodes
    expect(added).toBe(587);
  });

  it('localizes all 12 Warband notables and the parent/option labels without code markup', () => {
    expect(tree.nodes[635]!.name.zh).toBe('战争之课');
    expect(overlay.nodes[635]).toBe('戰爭教誨');
    expect(tree.nodes[635]!.variantEffects?.map(effect => effect.name.zh)).toEqual([
      '熔岩者的锻炉', '雪峰风暴', '怒海导体',
    ]);
    expect(tree.nodes[635]!.variantEffects?.map(effect => effect.name.zhTw)).toEqual([
      '熔火之主的鍛爐', '雪峰風暴', '風暴海洋的導體',
    ]);
    // Tencent 1.0 Rearm notes call Hazard 危害 and chance that can Surpass 100% 溢出几率.
    expect(tree.nodes[55114]!.statsZh).toContain('危害有 10% 溢出几率重新布置');
    for (const id of [635, ...branches.flatMap(([, ids]) => ids)]) {
      const node = tree.nodes[id]!;
      expect(node.name.zh).toMatch(/[\u4e00-\u9fff]/);
      expect(overlay.nodes[id]).toMatch(/[\u4e00-\u9fff]/);
      for (const line of [...node.statsZh ?? [], ...overlay.nodeStats[id] ?? []]) {
        expect(line).toMatch(/[\u4e00-\u9fff]/);
        expect(line).not.toMatch(/[A-Za-z]{3}|\[[^\]]+\]|<[^>]+>/);
      }
    }
    for (const effect of tree.nodes[635]!.variantEffects ?? []) {
      expect(effect.name.zh).toMatch(/[\u4e00-\u9fff]/);
      expect(effect.name.zhTw).toMatch(/[\u4e00-\u9fff]/);
      expect(effect.statsZh?.[0]).toMatch(/^赋予技能：/);
      expect(effect.statsZhTw?.[0]).toMatch(/^賦予技能：/);
    }
  });
});
