import { createHash } from 'node:crypto';
import type { Build, CalcOutput } from '@webpob/core';
import { getMainSkillMinionBreakdownMeta } from '../calcOffence.js';

interface Selection {
  skill: string;
  statSet: number;
  actor: 'player' | 'minion';
}

interface LegacySource {
  id: string;
  treeVersion: '0_5';
  pobCommit: string;
  xmlSha256: string;
}

export interface Promotion extends LegacySource, Selection {
  effect: string;
  reconnect?: { pathTo: number[]; removeNode?: number; remote?: number[]; metric: string; rationale?: string };
  archive: { title: string; xml: string; generatedAt?: string; oracle: Record<string, number> };
}

export interface Contract extends LegacySource, Selection {
  disposition: 'historical_0_5_topology' | 'tree_edge_review' | 'tracked_1_0_diff';
  reason: string;
  counterparts?: string[];
  oracleSha256: string;
  metrics: Record<string, number>;
  current?: { xml: string; metrics: Record<string, number> };
}

export interface Ledger {
  promotions: Promotion[];
  contracts: Contract[];
}

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

export function selection(build: Build, out: CalcOutput): Selection {
  const o = out.offence;
  const group = build.skills.find(g => g.gems.some(i => i.instanceId === o.mainSkillGemInstanceId));
  const gem = group?.gems.find(i => i.instanceId === o.mainSkillGemInstanceId);
  return {
    skill: o.mainSkillName.en,
    statSet: gem?.statSetIndex ?? gem?.skillPart ?? group?.skillPart ?? 1,
    actor: getMainSkillMinionBreakdownMeta(o) ? 'minion' : 'player',
  };
}

// Keep these fields independent of the JSON keys. Deleting a bound must fail
// just like a change to the calculation, including any change from zero.
export function lockedMetrics({ defence: d, offence: o }: CalcOutput): Record<string, number> {
  return {
    str: d.str, dex: d.dex, int: d.int,
    life: d.life, lifeUnreserved: d.lifeUnreserved, lifeRegen: d.lifeRegen,
    netLifeRegen: d.netLifeRegen ?? d.lifeRegen, lifeRecharge: d.lifeRecharge ?? 0,
    energyShield: d.energyShield, esRegen: d.esRegen, esRecharge: d.esRecharge ?? 0,
    esRechargeDelay: d.esRechargeDelay ?? 0,
    mana: d.mana, manaUnreserved: d.manaUnreserved, manaRegen: d.manaRegen,
    netManaRegen: d.netManaRegen ?? d.manaRegen,
    spirit: d.spirit, spiritReserved: d.spiritReserved, spiritUnreserved: d.spiritUnreserved,
    armour: d.armour, evasion: d.evasion, evadeChance: d.evadeChance,
    deflectionRating: d.deflectionRating ?? 0, deflectChance: d.deflectChance ?? 0,
    fireResist: d.fireResist, coldResist: d.coldResist, lightningResist: d.lightningResist,
    chaosResist: d.chaosResist, blockChance: d.blockChance, spellBlockChance: d.spellBlockChance,
    blockEffectPct: d.blockEffectPct ?? 0, spellSuppressionChance: d.spellSuppressionChance,
    effectiveHitPool: d.effectiveHitPool, maxPhysHitTaken: d.maxPhysHitTaken, maxEleHitTaken: d.maxEleHitTaken,
    movementSpeedPct: d.movementSpeedPct, averageHit: o.averageHit, speed: o.speed,
    critChance: o.critChance, critMultiplier: o.critMultiplier, hitChance: o.hitChance,
    accuracyRating: o.accuracyRating ?? 0, hitDps: o.hitDps, totalDps: o.totalDps,
    igniteDps: o.igniteDps, bleedDps: o.bleedDps, poisonDps: o.poisonDps,
    impaleDps: o.impaleDps ?? 0, fullDps: o.fullDps ?? 0,
    manaCost: o.manaCost, manaPerSecond: o.manaPerSecond, lifeCost: o.lifeCost ?? 0,
  };
}

export function verifyLockedMetrics(id: string, expected: Record<string, number>, actual: Record<string, number>) {
  for (const key of new Set([...Object.keys(actual), ...Object.keys(expected)])) {
    if (!Number.isFinite(actual[key]) || actual[key] !== expected[key]) {
      throw new Error(`${id}.${key}: expected ${expected[key]}, received ${actual[key]}. Review and retire resolved debt.`);
    }
  }
}

// Hash the archived values themselves, independent of indentation and key order.
export function canonicalDigest(value: unknown) {
  return sha256(JSON.stringify(value, (_, entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]])) : entry));
}

export function verifyUseRate(actual: number, lua: number, displayed: number) {
  if (![actual, lua, displayed].every(Number.isFinite) || Math.abs(actual - lua) > Math.abs(lua) * 0.005 ||
      Math.round(actual * 100) / 100 !== displayed) {
    throw new Error(`Use rate ${actual} (displayed ${displayed}) differs from Lua ${lua}`);
  }
}

export function withoutTarget(xml: string, recipe: Pick<NonNullable<Promotion['reconnect']>, 'removeNode'>) {
  if (recipe.removeNode) return xml.replace(/ nodes="([^"]+)"/, (_, list: string) =>
    ` nodes="${list.split(',').filter(n => Number(n) !== recipe.removeNode)}"`);
  if (xml.includes('variantId="SkeletalWarrior"')) return xml.replace('Minions have 50% of Physical Damage Converted to Lightning Damage', '');
  if (xml.includes('variantId="DemonForm"')) return xml.replace('level="20"', 'level="1"');
  return xml.replace(/<Sockets>[\s\S]*?<\/Sockets>/, '');
}

// Keep Demon Form as the primary cast in its own snapshot. A separate Spark
// selection observes the offensive effect of entering and leaving the form.
export function demonFormSpell(xml: string, enabled: boolean) {
  return xml.replace('mainSocketGroup="1"', 'mainSocketGroup="2"')
    .replace('</SkillSet>', '<Skill enabled="true" mainActiveSkill="1" set1="true" set2="true">' +
      '<Gem nameSpec="Spark" skillId="SparkPlayer" gemId="Metadata/Items/Gems/SkillGemSpark" level="20" quality="0" enabled="true"/></Skill></SkillSet>')
    .replace('</ConfigSet>', `<Input name="inDemonForm" boolean="${enabled}"/></ConfigSet>`);
}
