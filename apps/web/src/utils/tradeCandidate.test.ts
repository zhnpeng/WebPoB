import { describe, expect, it, vi } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { parseItemText } from '@webpob/codec';
import { resolveItemEffectiveStats } from '../../../../packages/calc/src/localItem';
import type { Item } from '@webpob/core';
import { buildWithCandidate, candidateDraft, candidateFitsSlot, materializeCandidate, startCandidateComparison } from './tradeCandidate';
import { calculateBatchInWorker } from '../workers/calcWorkerClient';
import { createEmptyCalcOutput as emptyOutput } from './emptyCalcOutput';
import { withCandidateContext } from './testSupport/candidateContext';
const createEmptyCalcOutput = (build: Parameters<typeof emptyOutput>[0]) => withCandidateContext(emptyOutput(build), build);

vi.mock('../workers/calcWorkerClient', () => ({ calculateBatchInWorker: vi.fn() }));

function item(overrides: Partial<Item> = {}): Item {
  return { id: 'source', name: 'Example', baseName: 'Hubris Circlet', rarity: 'RARE', slotType: 'Helmet', quality: 20,
    implicits: [], explicits: ['+100 to maximum Life'], ...overrides };
}

const modifierRepresentations = [
  { label: 'packed LF', implicits: ['+10 to maximum Mana\n+3 to Strength'], explicits: ['100% increased Energy Shield\n+50 to maximum Life'] },
  { label: 'packed CRLF', implicits: ['+10 to maximum Mana\r\n+3 to Strength'], explicits: ['100% increased Energy Shield\r\n+50 to maximum Life'] },
  { label: 'packed CR', implicits: ['+10 to maximum Mana\r+3 to Strength'], explicits: ['100% increased Energy Shield\r+50 to maximum Life'] },
  { label: 'leading/trailing whitespace and blank entries', implicits: [' \t+10 to maximum Mana  ', '', '\t+3 to Strength\t'], explicits: [' 100% increased Energy Shield\t ', '\t+50 to maximum Life  ', '  '] },
];

describe('candidate item metadata and compatible destinations', () => {
  it('materializes one meaningful canonical name for preview/save and retains same-name translations', () => {
    const source = item({ name: 'The Anvil', nameZh: '信念之砧', nameZhTw: '信念之砧' });
    const draft = candidateDraft(source, 'draft');
    for (const name of ['  The Anvil  ', '   ']) {
      expect(materializeCandidate({ ...draft, name }, undefined, 'Helmet', false)).toMatchObject({ name: 'The Anvil', nameZh: source.nameZh, nameZhTw: source.nameZhTw });
    }
    const renamed = materializeCandidate({ ...draft, name: '  Different Name  ' }, undefined, 'Helmet', false);
    expect(renamed.name).toBe('Different Name'); expect(renamed.nameZh).toBeUndefined();
    expect(materializeCandidate({ ...draft, source: undefined, name: '   ', baseName: 'Example Base' }, undefined, 'Helmet', false).name).toBe('Example Base');
  });
  for (const knownBase of [true, false]) {
    it.each(modifierRepresentations)(`preserves untouched ${knownBase ? 'known' : 'unknown precomputed'} base with $label`, representation => {
      const source = item({ baseName: knownBase ? 'Hubris Circlet' : 'Uncatalogued Circlet',
        implicits: representation.implicits, explicits: representation.explicits,
        localStatsPrecomputed: true, armourStats: { energyShield: 777 }, rawText: 'Energy Shield: 777' });
      const original = structuredClone(source);
      const draft = candidateDraft(source, 'draft');
      const base = knownBase ? { itemType: 'Helmet', armour: { energyShield: 90 } } : undefined;
      // The untouched controlled state and a browser-normalized textarea value
      // must both round-trip the original modifier arrays, not rebuild them.
      for (const rendered of [draft, { ...draft, implicits: draft.implicits.replace(/\r\n?/g, '\n'), explicits: draft.explicits.replace(/\r\n?/g, '\n') }]) {
        const unchanged = materializeCandidate(rendered, base, 'Helmet', false);
        expect(unchanged).toMatchObject({ armourStats: { energyShield: 777 }, localStatsPrecomputed: true, rawText: 'Energy Shield: 777' });
        expect(unchanged.implicits).toEqual(source.implicits);
        expect(unchanged.explicits).toEqual(source.explicits);
        expect(unchanged.implicits).not.toBe(draft.source!.implicits);
        expect(unchanged.explicits).not.toBe(draft.source!.explicits);
      }
      const edited = materializeCandidate({ ...draft, explicits: draft.explicits.replace(/\r\n?/g, '\n').replace('100%', '200%') }, base, 'Helmet', false);
      expect(edited.rawText).toBeUndefined();
      expect(edited.localStatsPrecomputed).toBe(false);
      expect(edited.armourStats).toEqual(base?.armour);
      expect(edited.implicits).toEqual(source.implicits);
      expect(edited.explicits).toEqual(['200% increased Energy Shield', '+50 to maximum Life']);
      expect(source).toEqual(original);
    });
  }

  it.each(['base', 'quality', 'implicit', 'explicit'] as const)('invalidates packed source headers after a real %s edit', change => {
    const source = item({ implicits: ['+10 to maximum Mana\n+3 to Strength'], explicits: ['100% increased Energy Shield\n+50 to maximum Life'],
      localStatsPrecomputed: true, armourStats: { energyShield: 777 }, rawText: 'Energy Shield: 777' });
    const draft = candidateDraft(source, 'draft');
    if (change === 'base') draft.baseName = 'Another Circlet';
    if (change === 'quality') draft.quality = 30;
    if (change === 'implicit') draft.implicits = draft.implicits.replace('+10', '+20');
    if (change === 'explicit') draft.explicits = draft.explicits.replace('100%', '200%');
    const edited = materializeCandidate(draft, { itemType: 'Helmet', armour: { energyShield: 90 } }, 'Helmet', false);
    expect(edited.localStatsPrecomputed).toBe(false);
    expect(edited.rawText).toBeUndefined();
    expect(edited.armourStats).toEqual({ energyShield: 90 });
    if (change !== 'implicit') expect(edited.implicits).toEqual(source.implicits);
    if (change !== 'explicit') expect(edited.explicits).toEqual(source.explicits);
  });

  it('retains authoritative clipboard properties until local edits, then recomputes from the current base', () => {
    const source = parseItemText('Rarity: Rare\nExample Crown\nHubris Circlet\n--------\nQuality: +20%\nEnergy Shield: 216\n--------\n100% increased Energy Shield', undefined, 'poe1')!;
    expect(source.localStatsPrecomputed).toBe(true);
    const draft = candidateDraft(source, 'draft');
    const base = { armour: { energyShield: 90 }, itemType: 'Helmet' };
    const unchanged = materializeCandidate(draft, base, 'Helmet', false);
    expect(unchanged.armourStats?.energyShield).toBe(216);
    expect(unchanged.rawText).toBe(source.rawText);
    expect(resolveItemEffectiveStats(unchanged, 'poe1').armourStats?.energyShield).toBe(216);
    const edited = materializeCandidate({ ...draft, explicits: '200% increased Energy Shield' }, base, 'Helmet', false);
    expect(edited.rawText).toBeUndefined();
    expect(edited.localStatsPrecomputed).toBe(false);
    expect(edited.armourStats?.energyShield).toBe(90);
    expect(resolveItemEffectiveStats(edited, 'poe1').armourStats?.energyShield).toBe(324);
  });

  it('preserves subsockets, catalyst, variants and CN names on an untouched draft, and invalidates base-specific metadata on a base edit', () => {
    const source = item({ nameZh: '示例', baseNameZh: '灵主之环', localStatsPrecomputed: true,
      armourStats: { energyShield: 300 }, sockets: 'S S', socketCount: 2, filledSocketCount: 1,
      runes: ['Iron Rune'], catalyst: 'Fertile', catalystQuality: 20, variant: 2, rawText: 'Energy Shield: 300' });
    const draft = candidateDraft(source, 'draft');
    const before = materializeCandidate(draft, undefined, 'Helmet', false);
    expect(before).toMatchObject({ runes: ['Iron Rune'], socketCount: 2, variant: 2, catalystQuality: 20, nameZh: '示例' });
    const after = materializeCandidate({ ...draft, baseName: 'Sorcerer Boots' }, { armour: { energyShield: 58 } }, 'Helmet', false);
    expect(after.armourStats).toEqual({ energyShield: 58 });
    for (const key of ['rawText', 'socketCount', 'runes', 'variant', 'catalyst', 'baseNameZh']) expect(after[key as keyof Item]).toBeUndefined();
    expect(candidateFitsSlot(after, { itemType: 'Boots' }, 'Helmet', 'poe1', false)).toBe(false);
    expect(source.armourStats?.energyShield).toBe(300);
  });

  it.each(['poe1', 'poe2'] as const)('uses actual weapon/offhand and jewel contracts in %s', game => {
    const bow = item({ baseName: 'Spine Bow', weaponStats: { physicalMin: 10, physicalMax: 20, attacksPerSecond: 1, critChance: 5, weaponType: 'Bow', twoHanded: true }, slotType: 'Weapon 1' });
    expect(candidateFitsSlot(bow, { weapon: bow.weaponStats, itemType: 'Bow' }, 'Weapon 1 Swap', game, false)).toBe(true);
    expect(candidateFitsSlot(bow, { weapon: bow.weaponStats, itemType: 'Bow' }, 'Weapon 2', game, false)).toBe(false);
    for (const type of ['Shield', 'Quiver', ...(game === 'poe2' ? ['Focus', 'Buckler'] : [])]) {
      const offhand = item({ baseName: `Example ${type}`, slotType: 'Weapon 2', armourStats: { energyShield: 20 } });
      expect(candidateFitsSlot(offhand, { itemType: type }, 'Weapon 2 Swap', game, false)).toBe(true);
      expect(candidateFitsSlot(offhand, { itemType: type }, 'Weapon 1', game, false)).toBe(false);
      expect(candidateFitsSlot(offhand, { armour: { energyShield: 20 } }, 'Weapon 2', game, false)).toBe(true);
      expect(candidateFitsSlot(offhand, { armour: { energyShield: 20 } }, 'Helmet', game, false)).toBe(false);
    }
    const jewel = item({ baseName: game === 'poe1' ? 'Timeless Jewel' : 'Time-Lost Sapphire', slotType: 'Any' });
    expect(candidateFitsSlot(jewel, undefined, 'Helmet', game, true)).toBe(true);
    expect(candidateFitsSlot(jewel, undefined, 'Helmet', game, false)).toBe(false);
    expect(candidateFitsSlot(bow, undefined, 'Weapon 1', game, true)).toBe(false);
    const ring = item({ baseName: 'Gold Ring', slotType: 'Ring 1' });
    expect(candidateFitsSlot(ring, undefined, 'Ring 2', game, false)).toBe(true);
    expect(candidateFitsSlot(ring, undefined, 'Belt', game, false)).toBe(false);
  });

  it('does not assign an arbitrary edited unknown base to the selected equipment slot', () => {
    const changed = materializeCandidate({ ...candidateDraft(item(), 'draft'), baseName: 'Unknown' }, undefined, 'Helmet', false);
    expect(candidateFitsSlot(changed, undefined, 'Helmet', 'poe1', false)).toBe(false);
  });

  it('retains the existing PoE 2 two-handed martial exception for offhand candidates', () => {
    const build = createEmptyBuild('poe2');
    const weapon = item({ baseName: 'Example Maul', slotType: 'Weapon 1', weaponStats: { physicalMin: 10, physicalMax: 20, attacksPerSecond: 1, critChance: 5, weaponType: 'Mace', twoHanded: true } });
    const base = { weapon: weapon.weaponStats, itemType: 'Two Hand Mace' };
    expect(candidateFitsSlot(weapon, base, 'Weapon 2', 'poe2', false, build)).toBe(false);
    build.items.permission = item({ id: 'permission', explicits: ['You can wield Two-Handed Axes, Maces and Swords in one hand'] });
    build.equipped.Helmet = 'permission';
    expect(candidateFitsSlot(weapon, base, 'Weapon 2', 'poe2', false, build)).toBe(true);
    expect(candidateFitsSlot({ ...weapon, weaponStats: { ...weapon.weaponStats!, weaponType: 'Bow' } }, { ...base, itemType: 'Bow' }, 'Weapon 2', 'poe2', false, build)).toBe(false);
  });

  it('captures an independent candidate without mutating the current build, including jewel sockets', () => {
    const build = createEmptyBuild('poe2');
    const jewel = item({ baseName: 'Sapphire', slotType: 'Any' });
    const next = buildWithCandidate(build, jewel, { slot: 'Weapon 1', jewelSocketNodeId: 2491 });
    expect(next.tree.socketedJewels?.[2491]).toBe(jewel.id);
    expect(build.tree.socketedJewels?.[2491]).toBeUndefined();
    next.items[jewel.id]!.explicits.push('+20 to Spirit');
    expect(jewel.explicits).toHaveLength(1);
  });
});

describe('comparison batch lifecycle', () => {
  it('captures both sides before awaiting, reports losses and rejects a cancelled completion', async () => {
    const build = createEmptyBuild('poe2');
    let complete!: (value: Record<string, ReturnType<typeof createEmptyCalcOutput>>) => void;
    vi.mocked(calculateBatchInWorker).mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const publish = vi.fn();
    const cancel = startCandidateComparison(build, item(), { slot: 'Helmet' }, 'zh-CN', publish);
    const requests = vi.mocked(calculateBatchInWorker).mock.calls.at(-1)![0];
    expect(requests.map(r => r.key)).toEqual(['baseline', 'candidate']);
    expect(requests[0]!.build.equipped.Helmet).toBeUndefined();
    expect(requests[1]!.build.equipped.Helmet).toBe('source');
    build.config.enemyLevel = 1;
    expect(requests[0]!.build.config.enemyLevel).not.toBe(1);
    const baseline = createEmptyCalcOutput(build), candidate = createEmptyCalcOutput(build);
    baseline.defence.mana = 500; baseline.defence.spirit = 100;
    candidate.defence.mana = 300; candidate.defence.spirit = 130;
    complete({ baseline, candidate });
    await vi.waitFor(() => expect(publish).toHaveBeenCalledWith(expect.objectContaining({ status: 'ready', delta: expect.objectContaining({ manaDelta: -200, spiritDelta: 30 }) })));
    cancel();
    vi.mocked(calculateBatchInWorker).mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const stale = vi.fn();
    startCandidateComparison(build, item(), { slot: 'Helmet' }, 'en', stale)();
    complete({ baseline, candidate });
    await Promise.resolve();
    expect(stale.mock.calls).toEqual([[{ status: 'pending' }]]);
  });

  it('keeps worker rejection and incomplete-result errors visible', async () => {
    for (const result of [() => Promise.reject(new Error('worker timeout')), () => Promise.resolve({})]) {
      vi.mocked(calculateBatchInWorker).mockImplementationOnce(result);
      const publish = vi.fn();
      startCandidateComparison(createEmptyBuild('poe1'), item(), { slot: 'Helmet' }, 'en', publish);
      await vi.waitFor(() => expect(publish).toHaveBeenLastCalledWith({ status: 'error', error: expect.stringMatching(/timeout|Incomplete/) }));
    }
  });

  it('fails closed when the supplied worker context guard rejects a paired result', async () => {
    const build = createEmptyBuild('poe1');
    const baseline = createEmptyCalcOutput(build), candidate = createEmptyCalcOutput(build);
    vi.mocked(calculateBatchInWorker).mockResolvedValueOnce({ baseline, candidate });
    const guard = vi.fn(() => 'Comparison context unavailable');
    const publish = vi.fn();
    startCandidateComparison(build, item(), { slot: 'Helmet' }, 'en', publish, guard);
    await vi.waitFor(() => expect(publish).toHaveBeenLastCalledWith({ status: 'error', error: 'Comparison context unavailable' }));
    expect(guard).toHaveBeenCalledWith(baseline, candidate);
    expect(publish.mock.calls.some(([state]) => state.status === 'ready')).toBe(false);
  });

  it('does not let an approving optional guard bypass the shared context policy', async () => {
    const build = createEmptyBuild('poe1');
    const baseline = createEmptyCalcOutput(build), candidate = createEmptyCalcOutput(build);
    delete candidate.context;
    vi.mocked(calculateBatchInWorker).mockResolvedValueOnce({ baseline, candidate });
    const guard = vi.fn(() => null), publish = vi.fn();
    startCandidateComparison(build, item(), { slot: 'Helmet' }, 'en', publish, guard);
    await vi.waitFor(() => expect(publish).toHaveBeenLastCalledWith({ status: 'error', error: expect.stringContaining('unverified') }));
    expect(guard).not.toHaveBeenCalled();
    expect(publish.mock.calls.some(([state]) => state.status === 'ready')).toBe(false);
  });
});
