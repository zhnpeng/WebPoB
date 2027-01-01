import { isOffHandWeaponSlot, isWeaponSlot, getBaseWeaponSlotName } from '@webpob/core';
import type { Build, EquipmentSlotId, Item } from '@webpob/core';
import { getBaseItemStats, getUniquesForGame, instantiateUniqueItem, type CompactUniqueEntry } from '@webpob/data';
import { AdvisorResultCache, calculateBuild, canWieldTwoHandedMartialInOneHand, canWieldWeaponInOneHand } from './engine.js';

export interface RankedUniqueUpgrade {
  unique: CompactUniqueEntry;
  item: Item;
  dpsDelta: number;
  dpsDeltaPct: number;
  ehpDelta: number;
  ehpDeltaPct: number;
  lifeDelta: number;
  esDelta: number;
}

function slotMatchesUnique(
  slot: EquipmentSlotId,
  unique: CompactUniqueEntry,
  build: Build,
  canWield2HIn1H: boolean,
): boolean {
  const uniqueSlot = unique.s;
  if (slot === uniqueSlot) return true;
  if (slot.startsWith("Prospero's Coin ") && uniqueSlot === "Prospero's Coin 1") return true;
  if ((slot === 'Ring 1' || slot === 'Ring 2' || slot === 'Ring 3') && uniqueSlot === 'Ring 1') return true;
  if (slot.startsWith('Flask ') && uniqueSlot === 'Flask 1') return true;
  if (slot.startsWith('Charm ') && uniqueSlot === 'Charm 1') return true;
  if (isWeaponSlot(slot) && getBaseWeaponSlotName(slot) === uniqueSlot) return true;
  if (isOffHandWeaponSlot(slot) && uniqueSlot === 'Weapon 1') {
    const base = getBaseItemStats(unique.b, 0, build.game);
    if (build.game === 'poe2' && (base?.itemType === 'Sceptre' || /\bsceptre\b/i.test(unique.b))) return true;
    return canWieldWeaponInOneHand(base?.weapon, canWield2HIn1H);
  }
  return false;
}

interface UniqueCandidate {
  unique: CompactUniqueEntry;
  name: string;
  template?: Omit<Item, 'id'>;
}

const uniqueRankings = new AdvisorResultCache<RankedUniqueUpgrade>();
const catalogIndexes = new WeakMap<CompactUniqueEntry[], Map<Build['game'], {
  generation: object;
  families: Map<string, UniqueCandidate[]>;
}>>();

function slotFamily(slot: string): string {
  if (isWeaponSlot(slot)) return getBaseWeaponSlotName(slot);
  return slot.replace(/^(Ring|Flask|Charm|Prospero's Coin) \d+$/, '$1');
}

function candidatesForSlot(build: Build, slot: EquipmentSlotId, generation: object): UniqueCandidate[] {
  const catalog = getUniquesForGame(build.game);
  let games = catalogIndexes.get(catalog);
  if (!games) catalogIndexes.set(catalog, games = new Map());
  let index = games.get(build.game);
  if (!index || index.generation !== generation) {
    const families = new Map<string, UniqueCandidate[]>();
    const add = (family: string, candidate: UniqueCandidate) => {
      let list = families.get(family);
      if (!list) families.set(family, list = []);
      list.push(candidate);
    };
    for (const unique of catalog) {
      const candidate = { unique, name: unique.en.toLowerCase() };
      add(slotFamily(unique.s), candidate);
      // Interleave potential off-hands in catalog order. Eligibility depends on the build.
      if (unique.s === 'Weapon 1') add('Weapon 2', candidate);
    }
    index = { generation, families };
    games.set(build.game, index);
  }
  const family = index.families.get(slotFamily(slot));
  if (!family) return [];
  const currentId = build.equipped[slot];
  const currentName = currentId ? build.items[currentId]?.name.toLowerCase() : '';
  const wield = isOffHandWeaponSlot(slot) && canWieldTwoHandedMartialInOneHand(build);
  const seen = new Set<string>();
  return family.filter(({ unique, name }) => {
    if (name === currentName || seen.has(name) || !slotMatchesUnique(slot, unique, build, wield)) return false;
    seen.add(name);
    return true;
  });
}

/**
 * Ranks compatible official Unique items for a given equipment slot by live simulated
 * Total DPS (or EHP) upgrade delta, inspired by desktop PoB's Unique Upgrade Advisor.
 */
export function rankUniqueUpgradesForSlot(
  build: Build,
  slot: EquipmentSlotId,
  sortBy: 'dps' | 'ehp' = 'dps',
  limit = 8,
): RankedUniqueUpgrade[] {
  return uniqueRankings.rank(build, { slot, sortBy }, limit, generation => {
    const candidates = candidatesForSlot(build, slot, generation);
    return candidates.length ? evaluateUniques(build, slot, sortBy, candidates) : [];
  });
}

function evaluateUniques(
  build: Build,
  slot: EquipmentSlotId,
  sortBy: 'dps' | 'ehp',
  candidates: UniqueCandidate[],
): RankedUniqueUpgrade[] {
  const baseline = calculateBuild(build);
  const baseDps = baseline.offence.fullDps ?? baseline.offence.totalDps;
  const baseEhp = Math.max(1, baseline.defence.effectiveHitPool);
  const results: RankedUniqueUpgrade[] = [];

  for (const candidate of candidates) {
    const u = candidate.unique;
    if (!candidate.template) {
      const { id: _id, ...template } = instantiateUniqueItem(build.game, u);
      candidate.template = template;
    }
    const resultId = `__sim_uniq_${results.length}`;
    // A user item may already own this ID. Keep its grants and slot references
    // intact during evaluation while preserving the public sequential result ID.
    let simId = resultId;
    while (Object.hasOwn(build.items, simId)) simId += '_';
    const item = { id: simId, ...candidate.template };
    const simBuild: Build = {
      ...build,
      items: { ...build.items, [simId]: item },
      equipped: { ...build.equipped, [slot]: simId },
      ...(slot.startsWith('Flask ')
        ? { activeFlaskSlots: { ...(build.activeFlaskSlots ?? {}), [slot]: true } }
        : {}),
    };
    const next = calculateBuild(simBuild);
    const nextDps = next.offence.fullDps ?? next.offence.totalDps;
    const dpsDelta = Math.round((nextDps - baseDps) * 100) / 100;
    const ehpDelta = Math.round((next.defence.effectiveHitPool - baseline.defence.effectiveHitPool) * 100) / 100;

    if (sortBy === 'dps' ? dpsDelta <= 0.5 : ehpDelta <= 5) continue;

    const dpsDeltaPct = baseDps > 0 ? Math.round((dpsDelta / baseDps) * 1000) / 10 : 100;
    const ehpDeltaPct = Math.round((ehpDelta / baseEhp) * 1000) / 10;

    results.push({
      unique: u,
      item: { ...item, id: resultId },
      dpsDelta,
      dpsDeltaPct,
      ehpDelta,
      ehpDeltaPct,
      lifeDelta: next.defence.life - baseline.defence.life,
      esDelta: next.defence.energyShield - baseline.defence.energyShield,
    });
  }

  results.sort((a, b) =>
    sortBy === 'dps'
      ? b.dpsDelta - a.dpsDelta || b.ehpDelta - a.ehpDelta
      : b.ehpDelta - a.ehpDelta || b.dpsDelta - a.dpsDelta,
  );
  return results;
}
