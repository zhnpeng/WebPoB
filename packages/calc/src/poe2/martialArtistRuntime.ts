import { ModFlag, type Build, type GemDefinition } from '@webpob/core';
import type { ModDB } from '../modDb.js';

export function martialArtistOption(build: Build, key: 'haveMountainsTeachings' | 'hollowFormChannelDps' | 'hollowBellsTriggerDps'): boolean {
  return build.game === 'poe2' && Boolean(build.config[key] || build.config.rawInputs?.[key]);
}

export function isMartialArtistSkill(def: GemDefinition | undefined, id: string, alias: string): boolean {
  return Boolean(def && (def.id === id || def.id === alias || def.altIds?.includes(alias)));
}

/** Stack count controls consumption, never the strength of this binary buff. */
export function applyMountainsTeachings(build: Build, db: ModDB): void {
  if (!martialArtistOption(build, 'haveMountainsTeachings') || !db.flag('HasWayOfTheMountain')) return;
  db.addMod({ name: 'StunThreshold', type: 'MORE', value: 50, flags: 0, keywordFlags: 0, source: 'Way of the Mountain' });
  db.addMod({ name: 'MountainsTeachingsSmallHitDR', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Way of the Mountain' });
}

export interface HollowBellInput {
  hitRate: number;
  critRate: number;
  focusCritRate: number;
}

export function hollowFocusTriggerRate(level: number, cdrInc: number, hitRate: number): number {
  const spawnMs = Math.max(1600, 3000 - (level - 1) * 50);
  const spawnRate = Math.max(0.1, 1 + cdrInc / 100) / (spawnMs / 1000);
  return hitRate > 0 ? Math.min(hitRate, spawnRate) : spawnRate;
}

export function hollowResonanceTriggerRate(cdrInc: number, critRate: number): number {
  const cap = Math.max(0.1, 1 + cdrInc / 100) / 0.5;
  return critRate > 0 ? Math.min(cap, critRate) : cap;
}
