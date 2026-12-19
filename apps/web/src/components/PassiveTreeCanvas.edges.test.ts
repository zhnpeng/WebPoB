import { describe, expect, it } from 'vitest';
import { isPassiveTreeEdgeAnchor } from './PassiveTreeCanvas';

describe('isPassiveTreeEdgeAnchor (ascendancy & class hub connectors)', () => {
  it('treats the active ascendancy start hub as an edge anchor even when omitted from allocatedNodeIds', () => {
    // Reproduces Thorns Ritualist (#36365 Ritualist start omitted from imported XML nodes)
    const ritualistStart = 36365;
    const allocatedFirstRing = 58574; // Reduced Mana (adjacent to 36365)
    const unallocatedFirstRing = 22661; // Movement Speed (adjacent to 36365, not allocated)
    const sharedSet = new Set([50459, allocatedFirstRing, 34785]);
    const altStarts = new Set<number>();

    const hubAnchored = isPassiveTreeEdgeAnchor(ritualistStart, sharedSet, altStarts, ritualistStart, undefined, 50459);
    const allocatedAnchored = isPassiveTreeEdgeAnchor(allocatedFirstRing, sharedSet, altStarts, ritualistStart, undefined, 50459);
    const unallocatedAnchored = isPassiveTreeEdgeAnchor(unallocatedFirstRing, sharedSet, altStarts, ritualistStart, undefined, 50459);

    // Hub -> allocated first-ring ascendancy node MUST highlight
    expect(hubAnchored && allocatedAnchored).toBe(true);
    // Hub -> unallocated first-ring ascendancy node MUST stay dim
    expect(hubAnchored && unallocatedAnchored).toBe(false);
  });

  it('also anchors PoE 1 secondary Bloodline ascendancy start hubs and alternate class starts', () => {
    const sharedSet = new Set([1001]);
    const altStarts = new Set([2000]);

    expect(isPassiveTreeEdgeAnchor(9001, sharedSet, altStarts, 8001, 9001, 100)).toBe(true);
    expect(isPassiveTreeEdgeAnchor(2000, sharedSet, altStarts, 8001, 9001, 100)).toBe(true);
    expect(isPassiveTreeEdgeAnchor(9999, sharedSet, altStarts, 8001, 9001, 100)).toBe(false);
  });
});
