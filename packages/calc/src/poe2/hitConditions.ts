import { ModFlag } from '@webpob/core';
import type { ModDB } from '../modDb.js';

const conditions = {
  'abyssal wasting': 'AbyssalWasting',
  blind: 'Blinded', blinded: 'Blinded',
  hinder: 'Hindered', hindered: 'Hindered',
  debilitate: 'Debilitated', debilitated: 'Debilitated',
} as const;

export function poe2HitCondition(text: string): string | undefined {
  const key = text.toLowerCase();
  return Object.hasOwn(conditions, key) ? conditions[key as keyof typeof conditions] : undefined;
}

/** Only write to this skill's actor buses. A non-hitting part may share its parent build. */
export function applyPoe2HitConditions(player: ModDB, enemy: ModDB, flags: number, keywords: number) {
  function flag(db: ModDB, name: string, source: string) {
    db.setCondition(name, true);
    for (const stat of [name, `Condition:${name}`]) {
      db.addMod({ name: stat, type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source });
    }
  }
  function inflict(name: string, source: string) {
    flag(enemy, name, source);
    // Enemy modifiers retain Enemy-prefixed condition tags after actor routing.
    enemy.setCondition(`Enemy${name}`, true);
    flag(player, `Enemy${name}`, source);
  }
  const onHit = (name: string) => player.flag(`${name}OnHit`, flags | ModFlag.Hit, keywords);
  const wasting = onHit('AbyssalWasting');
  if (wasting) {
    inflict('AbyssalWasting', 'Abyssal Wasting');
    flag(enemy, 'AbyssalWasted', 'Abyssal Wasting');
    if (player.flag('AbyssalWastingPreventsCrits')) flag(enemy, 'NeverCrit', 'Abyssal Wasting');
    if (player.flag('AbyssalWastingPreventsEleAilments')) {
      player.addMod({ name: 'AvoidElementalAilments', type: 'BASE', value: 100, flags: 0,
        keywordFlags: 0, source: 'Abyssal Wasting' });
    }
  }
  for (const condition of ['Blinded', 'Hindered', 'Debilitated']) {
    if (wasting && enemy.flag(condition, flags, keywords)) inflict(condition, 'Abyssal Wasting');
    else if (onHit(condition)) inflict(condition, `${condition} on Hit`);
  }
}
