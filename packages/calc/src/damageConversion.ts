import { DAMAGE_TYPES, type DamageType, type GameId } from '@webpob/core';

export const DMG_BIT: Readonly<Record<DamageType, number>> = {
  Physical: 1, Lightning: 2, Cold: 4, Fire: 8, Chaos: 16,
};
export const ELE_MASK = DMG_BIT.Lightning | DMG_BIT.Cold | DMG_BIT.Fire;
export type DamagePackets = Record<DamageType, Map<number, [number, number]>>;
export type DamageAmounts = Readonly<Record<DamageType, number>>;
export type DamageStatSum = (names: string | string[]) => number;
export interface DamageConversionInput {
  game: GameId;
  baseMin: DamageAmounts;
  baseMax: DamageAmounts;
  /** Already evaluated against the active skill's flags and conditions. */
  sum: DamageStatSum;
  damageGainIsOnlyCold?: boolean;
  physMode?: string;
  /** Legacy call-site metadata; non-chaos gains apply to all skills. */
  castOnCrit?: boolean;
}

export function createDamagePackets(): DamagePackets {
  return { Physical: new Map(), Lightning: new Map(), Cold: new Map(), Fire: new Map(), Chaos: new Map() };
}
export function addDamagePacket(packets: DamagePackets, type: DamageType, mask: number, min: number, max: number): void {
  if (min <= 0 && max <= 0) return;
  const prev = packets[type].get(mask);
  if (prev) { prev[0] += min; prev[1] += max; }
  else packets[type].set(mask, [min, max]);
}
const elemental = (type: DamageType) => type === 'Lightning' || type === 'Cold' || type === 'Fire';
type ConversionRow = Record<DamageType, number> & { mult: number };
export type ConversionMatrix = Record<DamageType, ConversionRow>;
const emptyRow = (): ConversionRow => ({ Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0, mult: 1 });

/** PoB 2: skill conversion followed by one simultaneous global pass, then whole-percent rounding. */
export function buildPoe2ConversionMatrix(sum: DamageStatSum): ConversionMatrix {
  const stage = (from: DamageType, skill: boolean): ConversionRow => {
    const row = emptyRow();
    let total = 0;
    for (const to of DAMAGE_TYPES) {
      if (from === to) continue;
      const names = skill ? [`SkillDamageConvertTo${to}`, `Skill${from}DamageConvertTo${to}`]
        : [`DamageConvertTo${to}`, `${from}DamageConvertTo${to}`,
          ...(elemental(from) ? [`ElementalDamageConvertTo${to}`] : []),
          ...(from !== 'Chaos' ? [`NonChaosDamageConvertTo${to}`] : [])];
      row[to] = Math.max(0, sum(names));
      total += row[to];
    }
    const scale = total > 100 ? 1 / total : 1 / 100;
    for (const to of DAMAGE_TYPES) row[to] *= scale;
    row.mult = 1 - Math.min(total / 100, 1);
    return row;
  };
  const global = Object.fromEntries(DAMAGE_TYPES.map(from => [from, stage(from, false)])) as ConversionMatrix;
  return Object.fromEntries(DAMAGE_TYPES.map(from => {
    const skill = stage(from, true);
    const result = emptyRow();
    // Compose algebraically, independent of iteration order. In particular, overlapping
    // destinations accumulate instead of PoB 2's pairs(tempConversions) overwrite.
    // Read only the skill stage. Newly global-converted damage is never fed back.
    for (const intermediate of DAMAGE_TYPES) {
      const amount = skill[intermediate] + (intermediate === from ? skill.mult : 0);
      result[intermediate] += amount * global[intermediate].mult;
      for (const to of DAMAGE_TYPES) result[to] += amount * global[intermediate][to];
    }
    // The source remainder is represented by mult, not a conversion destination.
    const sourceRemainder = skill.mult * global[from].mult;
    result[from] -= sourceRemainder;
    let total = 0;
    for (const to of DAMAGE_TYPES) {
      const percent = Math.floor(result[to] * 100 + 0.5);
      result[to] = percent / 100;
      total += percent;
    }
    result.mult = 1 - Math.min(total / 100, 1);
    return [from, result];
  })) as ConversionMatrix;
}

function poe2Conversion(input: DamageConversionInput, packets: DamagePackets, gains: DamagePackets): void {
  const { sum } = input;
  const matrix = buildPoe2ConversionMatrix(sum);
  for (const from of DAMAGE_TYPES) {
    for (const to of DAMAGE_TYPES) {
      const fraction = matrix[from][to] + (to === from ? matrix[from].mult : 0);
      addDamagePacket(packets, to, DMG_BIT[to], input.baseMin[from] * fraction, input.baseMax[from] * fraction);
    }
  }
  // PoB 2 calcGainedDamage reads only converted base damage, never other gains.
  for (const from of DAMAGE_TYPES) {
    for (const to of DAMAGE_TYPES) {
      const globalNames = [`DamageAs${to}`, `DamageGainAs${to}`, `${from}DamageAs${to}`, `${from}DamageGainAs${to}`,
        ...(elemental(from) ? [`ElementalDamageAs${to}`, `ElementalDamageGainAs${to}`] : []),
        ...(from !== 'Chaos' ? [`NonChaosDamageAs${to}`, `NonChaosDamageGainAs${to}`] : [])];
      const skillNames = [`SkillDamageGainAs${to}`, `Skill${from}DamageGainAs${to}`,
        ...(elemental(from) ? [`SkillElementalDamageGainAs${to}`] : []),
        ...(from !== 'Chaos' ? [`SkillNonChaosDamageGainAs${to}`] : [])];
      const random = elemental(to) ? Math.max(0, sum(['DamageGainAsRandom', 'DamageGainAsRandomElement', 'SkillDamageGainAsRandomElement'])) / 3 : 0;
      const fraction = (Math.max(0, sum(globalNames)) + Math.max(0, sum(skillNames)) + random) / 100;
      const target = input.damageGainIsOnlyCold ? 'Cold' : to;
      for (const [min, max] of packets[from].values()) addDamagePacket(gains, target, DMG_BIT[target], min * fraction, max * fraction);
    }
  }
}

/** Pure kernel: fresh packets, no mutation of bases or modifier databases.
 * Gains remain separate in PoE 2 so downstream Archmage additions share the same base snapshot.
 */
export function convertDamage(input: DamageConversionInput): { packets: DamagePackets; poe2GainPackets: DamagePackets } {
  const packets = createDamagePackets(), poe2GainPackets = createDamagePackets();
  if (input.game === 'poe2') poe2Conversion(input, packets, poe2GainPackets);
  else poe1Conversion(input, packets);
  return { packets, poe2GainPackets };
}

function poe1Conversion(input: DamageConversionInput, packets: DamagePackets): void {
  const { sum } = input;
  const add = (to: DamageType, mask: number, min: number, max: number) => addDamagePacket(packets, to, mask, min, max);
  for (const type of DAMAGE_TYPES) add(type, DMG_BIT[type], input.baseMin[type], input.baseMax[type]);
  for (let index = 0; index < DAMAGE_TYPES.length - 1; index++) {
    const from = DAMAGE_TYPES[index]!;
    const targets = DAMAGE_TYPES.slice(index + 1);
    const skill = targets.map(to => Math.max(0, sum(`Skill${from}DamageConvertTo${to}`)));
    const skillTotal = skill.reduce((a, b) => a + b, 0);
    const remaining = Math.max(0, 100 - Math.min(100, skillTotal));
    const mode = input.physMode?.toUpperCase() ?? 'AVERAGE';
    const random = from === 'Physical' ? sum('PhysicalDamageConvertToRandom') : 0;
    const split = (to: DamageType) => !elemental(to) ? 0 :
      mode === 'AVERAGE' ? random / 3 : mode === to.toUpperCase() ? random : 0;
    const global = targets.map(to => Math.max(0, split(to) + sum([`${from}DamageConvertTo${to}`,
      ...(elemental(from) ? [`ElementalDamageConvertTo${to}`] : []),
      ...(from !== 'Chaos' ? [`NonChaosDamageConvertTo${to}`] : [])])));
    const globalTotal = global.reduce((a, b) => a + b, 0);
    const conversions = targets.map((_, i) => Math.floor(skill[i]! * (skillTotal > 100 ? 100 / skillTotal : 1)
      + global[i]! * (globalTotal > remaining ? remaining / globalTotal : 1) + 0.5));
    const conversionTotal = conversions.reduce((a, b) => a + b, 0);
    const gains = targets.map(to => Math.max(0, sum([`${from}DamageGainAs${to}`, `Skill${from}DamageGainAs${to}`,
      ...(elemental(from) ? [`ElementalDamageGainAs${to}`] : []),
      ...(from !== 'Chaos' ? [`NonChaosDamageGainAs${to}`] : [])])));
    const gainTotal = gains.reduce((a, b) => a + b, 0);
    const entries = [...packets[from].entries()];
    packets[from].clear();
    for (const [mask, [min, max]] of entries) {
      const remainder = Math.max(0, 1 - Math.min(1, conversionTotal / 100));
      add(from, mask, min * remainder, max * remainder);
      targets.forEach((to, i) => {
        const conversion = conversions[i]! / 100;
        const gain = (input.damageGainIsOnlyCold ? to === 'Cold' ? gainTotal : 0 : gains[i]!) / 100;
        add(to, mask | DMG_BIT[to], min * (conversion + gain), max * (conversion + gain));
      });
    }
  }
  // Forward elemental gains already participated in the directional chain. Support
  // backwards elemental gains from one frozen snapshot; never feed a gain into itself.
  const elementalSnapshot = createDamagePackets();
  for (const type of DAMAGE_TYPES) for (const [mask, [min, max]] of packets[type]) {
    addDamagePacket(elementalSnapshot, type, mask, min, max);
  }
  for (const to of ['Cold', 'Lightning'] as const) {
    const fraction = sum(`ElementalDamageGainAs${to}`) / 100;
    if (fraction <= 0) continue;
    const target = input.damageGainIsOnlyCold ? 'Cold' : to;
    for (const from of DAMAGE_TYPES.filter(type => elemental(type) && DAMAGE_TYPES.indexOf(type) > DAMAGE_TYPES.indexOf(to))) {
      for (const [mask, range] of elementalSnapshot[from]) add(target, mask | DMG_BIT[target], range[0]! * fraction, range[1]! * fraction);
    }
  }
  const random = sum(['DamageGainAsRandom', 'DamageGainAsRandomElement', 'SkillDamageGainAsRandomElement']) / 3;
  const gains = DAMAGE_TYPES.map(to => sum([`DamageGainAs${to}`, `SkillDamageGainAs${to}`]) + (elemental(to) ? random : 0));
  const totalGain = gains.reduce((a, b) => a + b, 0);
  if (totalGain <= 0) return;
  let min = 0, max = 0;
  for (const from of DAMAGE_TYPES) for (const range of packets[from].values()) { min += range[0]; max += range[1]; }
  DAMAGE_TYPES.forEach((to, index) => {
    const fraction = (input.damageGainIsOnlyCold ? to === 'Cold' ? totalGain : 0 : gains[index]!) / 100;
    if (fraction > 0) add(to, DMG_BIT[to], min * fraction, max * fraction);
  });
}
