import { lightningStormCaster } from './poe2/activationPoe2.js';
import type { GemDefinition, GemInstance, GrantV1, Mod } from '@webpob/core';

export function grantEnabled(inst: GemInstance, grant: GrantV1): boolean {
  if (!inst.enabled) return false;
  if (!grant.global) return true;
  const legacy = grant.slot === 1 ? inst.enableGlobal1 : grant.slot === 2 ? inst.enableGlobal2 : undefined;
  // XML defaults have already been applied by the codec. An editor-created
  // gem without switches enables its first effect, never implicit slots 3+.
  return inst.enableGlobalSlots?.[grant.slot] ?? legacy ?? (grant.slot === 1);
}

export function grantsForInstance(def: GemDefinition, inst?: GemInstance): GrantV1[] {
  const variants = def.grantVariants;
  const variant = inst && variants && (
    (inst.variantId && variants.find(v => v.variantId === inst.variantId)) ||
    variants.find(v => v.gemKey === inst.gemId) ||
    variants.find(v => v.grants.some(g => g.effectId === inst.skillIdAttr))
  );
  return variant?.grants ?? def.grants ?? [];
}

export function hasEnabledEffect(def: GemDefinition, inst: GemInstance): boolean {
  if (!def.grants?.length) return inst.enabled && inst.enableGlobal1 !== false;
  return def.category === 'support' ? inst.enabled : activeGrants(def, inst).length > 0;
}

export function activeGrants(def: GemDefinition, inst?: GemInstance): GrantV1[] {
  return grantsForInstance(def, inst).filter(g => !g.support &&
    (def.game === 'poe1' ? !g.unsupported : !g.hidden && g.hasStatSet !== false) &&
    (!inst || grantEnabled(inst, g)));
}

export function grantSourceId(inst: GemInstance, slot = 1): string {
  return JSON.stringify(['gem', inst.instanceId, slot, inst.skillPart ?? 1, inst.statSetIndex ?? 1]);
}

export function grantDefinition(parent: GemDefinition, grant: GrantV1,
  lookup: (id: string) => GemDefinition | undefined): GemDefinition | undefined {
  if (grant.effectId === 'ByrnabasTornadoLightningPlayer' && !grant.effect) return lightningStormCaster(parent);
  if (grant.origin === 'primary') return parent;
  const exact = lookup(parent.game + '_' + grant.effectId.toLowerCase());
  if (exact && exact.id !== parent.id && exact.game === parent.game) return exact;
  if (grant.effect) return grant.effect;
  const alias = lookup(grant.effectId);
  return alias?.game === parent.game && alias.id !== parent.id ? alias : undefined;
}

export function orderedActiveEffects(parent: GemDefinition, inst: GemInstance,
  lookup: (id: string) => GemDefinition | undefined, specialized?: GemDefinition) {
  return activeGrants(parent, inst).flatMap(grant => {
    const id = parent.game + '_' + grant.effectId.toLowerCase();
    // Ammo gems store the firing snapshot on the parent and the loader
    // as a separate non-damaging effect.
    const firing = specialized?.hit === false && grant.origin !== 'primary' &&
      parent.grants?.some(g => g.origin === 'primary' && specialized.altIds?.includes(g.effectId));
    // Trap tables store the triggered stat sets and throw cooldown/storedUses on the compact parent.
    const trap = parent.skillTypes?.includes('ThrowsTrap') && grant.effect?.skillTypes?.includes('TriggeredByTrap');
    const rawDef = firing || trap ? parent : specialized && (specialized.id === id || specialized.altIds?.includes(grant.effectId))
      ? specialized : grantDefinition(parent, grant, lookup);
    const inheritTrapThrow = Boolean(rawDef && rawDef !== parent && parent.skillTypes?.includes('ThrowsTrap') &&
      rawDef.skillTypes?.includes('Triggered'));
    const inheritedTrapTypes = inheritTrapThrow
      ? ['TriggeredByTrap', ...((parent.skillTypes ?? []).includes('Cooldown') ? ['Cooldown'] : [])]
          .filter(t => !rawDef!.skillTypes?.includes(t))
      : [];
    const def = inheritTrapThrow && rawDef
      ? {
          ...rawDef,
          ...(inheritedTrapTypes.length ? { skillTypes: [...(rawDef.skillTypes ?? []), ...inheritedTrapTypes] } : {}),
          ...(rawDef.weaponRequirements === undefined && parent.weaponRequirements !== undefined
            ? { weaponRequirements: parent.weaponRequirements } : {}),
          skillData: {
            ...(parent.skillData?.cooldown !== undefined ? { cooldown: parent.skillData.cooldown } : {}),
            ...(parent.skillData?.storedUses !== undefined ? { storedUses: parent.skillData.storedUses } : {}),
            ...rawDef.skillData,
          },
        }
      : rawDef;
    return def ? [{ def, grant, inst }] : [];
  });
}

/** A reservation belongs to the charging effect, independently of the buff slot. */
export function reservationEnabled(def: GemDefinition, inst: GemInstance): boolean {
  const owners = grantsForInstance(def, inst).filter(g => g.reservationRef === g.effectId);
  return owners?.length ? owners.some(g => grantEnabled(inst, g)) : inst.enabled;
}

type GrantLine = Pick<Mod, 'name' | 'type' | 'value' | 'tags' | 'condition'> & Partial<Pick<Mod, 'flags' | 'keywordFlags'>> & { target?: string };
/** Annotate before filtering by recipient or applying stack and aura multipliers.
 * sourceId already carries the instance and slot. Keep the raw fingerprint for
 * older callers which inject unindexed lines. */
export function identifyGrantLine<T extends GrantLine>(line: T, index: number) {
  return line.target === 'enemy'
    ? { ...line, grantLineKey: JSON.stringify([line.target, index, grantLineKey(line)]) }
    : line;
}

export function grantLineKey(mod: GrantLine): string {
  return JSON.stringify([mod.name, mod.type, mod.value, mod.flags ?? 0, mod.keywordFlags ?? 0, mod.condition, mod.tags ?? []]);
}

/** Subtract only the copies actually present on this bus, including scaled
 * aura lines. Never mutate a shared/cloned DB or suppress a sibling grant. */
export function subtractInjectedEnemyMods<T extends GrantLine>(lines: readonly T[], sourceId: string,
  existing: readonly Mod[]): T[] {
  const remaining = new Map<string, number>();
  for (const mod of existing) {
    if (mod.sourceId !== sourceId) continue;
    const key = mod.grantLineKey ?? grantLineKey(mod);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  return lines.filter(line => {
    if (line.target !== 'enemy') return true;
    const indexed = (line as T & { grantLineKey?: string }).grantLineKey;
    const key = indexed && remaining.has(indexed) ? indexed : grantLineKey(line);
    const count = remaining.get(key) ?? 0;
    if (!count) return true;
    remaining.set(key, count - 1);
    return false;
  });
}
