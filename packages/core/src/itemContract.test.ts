import { describe, expect, it } from 'vitest';
import {
  CLUSTER_NODE_SIGNAL_BIT,
  POE1_EXPANSION_SOCKETS,
  POE1_NESTED_EXPANSION_SOCKET_IDS,
  decodeClusterNodeId,
  encodeClusterNodeId,
  getCleanItemModLines,
  getDisplayItemModEntries,
  isBloodforgedModLine,
  isCraftedModLine,
  isEnchantModLine,
  isFracturedModLine,
  isMutatedModLine,
  isVeiledModLine,
  stripItemModTags,
} from './itemContract.js';

describe('itemContract shared metadata & cluster socket invariants', () => {
  it('strips compound PoB metadata tags while preserving isCrafted and isFractured flags', () => {
    const compoundCrafted = '{tags:life}{crafted}{range:0.5}+55 to maximum Life';
    const compoundFractured = '{fractured}{tags:elemental,fire,cold}+16% to Fire and Cold Resistances';

    expect(stripItemModTags(compoundCrafted)).toBe('+55 to maximum Life');
    expect(isCraftedModLine(compoundCrafted)).toBe(true);
    expect(isFracturedModLine(compoundCrafted)).toBe(false);

    expect(stripItemModTags(compoundFractured)).toBe('+16% to Fire and Cold Resistances');
    expect(isFracturedModLine(compoundFractured)).toBe(true);
    expect(isCraftedModLine(compoundFractured)).toBe(false);

    const entries = getDisplayItemModEntries(
      [
        compoundCrafted,
        compoundFractured,
        '{variant:1}+20% to Chaos Resistance',
        '{variant:2}+40% to Chaos Resistance',
      ],
      2,
    );
    expect(entries).toEqual([
      { text: '+55 to maximum Life', isCrafted: true, isFractured: false },
      { text: '+16% to Fire and Cold Resistances', isCrafted: false, isFractured: true },
      { text: '+40% to Chaos Resistance', isCrafted: false, isFractured: false },
    ]);

    const corruptedEntries = getDisplayItemModEntries([
      '{enchant}{tags:gem}+1 to Level of all Skill Gems',
      '{mutated}{corruptedRange:1.18}24% increased Cast Speed',
      '{bloodforged}+15 to Spirit',
      '{veiled}+25% to Fire and Chaos Resistances',
    ]);
    expect(isEnchantModLine('{enchant}+1 to Level of all Skill Gems')).toBe(true);
    expect(isMutatedModLine('{mutated}24% increased Cast Speed')).toBe(true);
    expect(isBloodforgedModLine('{bloodforged}+15 to Spirit')).toBe(true);
    expect(isVeiledModLine('{veiled}+25% to Fire and Chaos Resistances')).toBe(true);
    expect(corruptedEntries).toEqual([
      { text: '+1 to Level of all Skill Gems', isCrafted: false, isFractured: false, isEnchant: true },
      { text: '24% increased Cast Speed', isCrafted: false, isFractured: false, isMutated: true },
      { text: '+15 to Spirit', isCrafted: false, isFractured: false, isBloodforged: true },
      { text: '+25% to Fire and Chaos Resistances', isCrafted: false, isFractured: false, isVeiled: true },
    ]);
  });

  it('extracts clean active lines across implicits and explicits', () => {
    const clean = getCleanItemModLines({
      implicits: ['{crafted}Adds 4 Passive Skills\n{crafted}1 Added Passive Skill is a Jewel Socket'],
      explicits: [
        '{variant:1}10% increased Cold Damage',
        '{variant:2}{tags:cold}12% increased Cold Damage',
      ],
      variant: 2,
    });
    expect(clean).toEqual([
      'Adds 4 Passive Skills',
      '1 Added Passive Skill is a Jewel Socket',
      '12% increased Cold Damage',
    ]);
  });

  it('locks the 42-socket PoE 1 expansion hierarchy (6 Large + 18 Medium + 18 Small) and bitfield codec', () => {
    const allIds = Object.keys(POE1_EXPANSION_SOCKETS).map(Number);
    expect(allIds).toHaveLength(42);
    expect(POE1_NESTED_EXPANSION_SOCKET_IDS.size).toBe(36);
    expect(POE1_NESTED_EXPANSION_SOCKET_IDS.has(6910)).toBe(true);
    expect(POE1_NESTED_EXPANSION_SOCKET_IDS.has(18436)).toBe(true);
    expect(POE1_NESTED_EXPANSION_SOCKET_IDS.has(32763)).toBe(false);

    const encoded = encodeClusterNodeId({
      nodeIndex: 4,
      sizeIndex: 0,
      largeSocketIndex: 4,
      mediumSocketIndex: 2,
    });
    expect(encoded).toBeGreaterThanOrEqual(CLUSTER_NODE_SIGNAL_BIT);
    const decoded = decodeClusterNodeId(encoded);
    expect(decoded).toMatchObject({
      nodeIndex: 4,
      sizeIndex: 0,
      size: 'Small',
      largeSocketIndex: 4,
      mediumSocketIndex: 2,
    });
  });
});
