import { KeywordFlag, ModFlag, type GemDefinition, type SkillGroup } from '@webpob/core';
import type { ModDB } from '../modDb.js';
import { activationKey, type Action, type Edge } from '../triggerActivation.js';

export interface AttackSource {
  action: Action;
  group: SkillGroup;
  def: GemDefinition;
}

export function linkAttackClock(group: SkillGroup, action: Action, def: GemDefinition,
  db: ModDB, supports: Set<string>, attacks: AttackSource[], wandEquipped: boolean,
  edges: Edge[], evaluate: (group: SkillGroup, key: string) => void) {
  if (supports.has('cast when stunned')) return;
  const coc = db.flag('CastOnCrit');
  const awakened = supports.has('awakened cast while channelling');
  if (!coc && (awakened || supports.has('cast while channelling'))) {
    const interval = db.sum('BASE', 'CwcTriggerInterval') || (awakened ? 0.30 : 0.32);
    action.cadence = { kind: 'trigger', clock: 'cwc', triggerHz: 1 / interval };
    return;
  }
  const ss = group.gems.find(g => g.enabled && ['poe1_spellslinger', 'poe1_supportspellslinger'].includes(g.gemId));
  if (!coc && !ss) return;
  action.linked = true;
  action.cadence = { kind: 'trigger', clock: coc ? 'coc' : 'spellslinger', triggerHz: 0 };
  if (!coc && !wandEquipped) action.reason ??= 'weapon_requirement';
  const flags = def.modFlags | ModFlag.Spell | ModFlag.Cast | ModFlag.Hit;
  const keywords = def.keywordFlags | KeywordFlag.Spell | KeywordFlag.Hit;
  const recovery = db.calcStat('CooldownRecovery', flags, keywords);
  const innate = !coc && ss && !recovery.sources.some(s => /spellslinger/i.test(s.source))
    ? Math.max(0, (ss.level - 1) * 2) : 0;
  const attackSync = { cooldown: coc ? 0.15 : 0.6,
    recovery: Math.max(0, db.sum('INC', 'CooldownRecovery', flags, keywords) + innate),
    bots: db.flag('HaveTriggerBots') };
  for (const source of attacks) {
    if (coc !== (source.group.id === group.id) || source.action.instance === action.instance) continue;
    if (!coc && (source.def.skillTypes?.some(t => ['Movement', 'Travel', 'Melee', 'Bow'].includes(t)) ||
        (source.def.weaponRequirements && !source.def.weaponRequirements.includes('Wand')))) continue;
    const from = activationKey(source.action);
    const accepted = !action.reason && !source.action.reason && source.action.executor === 'player';
    edges.push({ from, to: activationKey(action), kind: 'triggers', accepted,
      event: coc ? 'crits' : 'uses', attackSync,
      reason: accepted ? undefined : action.reason ?? source.action.reason ?? 'invalid_payload' });
    if (accepted) evaluate(source.group, from);
    // Cast on Critical Strike uses the first linked attack in socket order.
    if (coc) break;
  }
}
