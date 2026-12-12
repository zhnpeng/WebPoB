import { ModFlag, type GemDefinition } from '@webpob/core';

/** Resolves every secondary effect granted by a PoE2 support gem. */
export function resolvePoe2SupportGrantedEffects(
  support: GemDefinition,
  lookup: (id: string) => GemDefinition | undefined,
): GemDefinition[] {
  if (support.game !== 'poe2' || !support.additionalGrantedEffectIds?.length) return [];
  return support.additionalGrantedEffectIds
    .map(id => lookup(id) ?? lookupByAlt(id, lookup) ?? syntheticGrantedEffect(support, id))
    .filter((x): x is GemDefinition => Boolean(x));
}

function syntheticGrantedEffect(parent: GemDefinition, id: string): GemDefinition {
  const attack = /attack/i.test(id) && !/spell/i.test(id);
  const spell = /spell|player$/i.test(id) && !attack;
  const context = attack ? 'attack' : 'spell';
  const tags = [...parent.tags.filter(t => !/^support$/i.test(t)), ...(attack ? ['Attack'] : ['Spell'])];
  return {
    ...parent,
    id: `poe2_${id.toLowerCase()}`,
    altIds: [id],
    name: {
      ...parent.name,
      en: `${parent.name.en} (${attack ? 'Attack' : 'Spell'})`,
      zh: `${parent.name.zh}（${attack ? '攻击' : '法术'}）`,
      ...(parent.name.zhTw ? { zhTw: `${parent.name.zhTw}（${attack ? '攻擊' : '法術'}）` } : {}),
    },
    category: 'active',
    supportContext: context,
    tags,
    skillTypes: [...(parent.skillTypes ?? []), attack ? 'Attack' : 'Spell', 'Hit', 'Triggered', 'SkillGrantedBySupport'],
    modFlags: attack ? ModFlag.Attack | ModFlag.Hit : ModFlag.Spell | ModFlag.Hit,
    keywordFlags: parent.keywordFlags,
    castTime: 0,
    manaCost: 0,
    skillData: { ...(parent.skillData ?? {}), fromSupport: 1, triggered: 1 },
  };
}

function lookupByAlt(id: string, lookup: (id: string) => GemDefinition | undefined): GemDefinition | undefined {
  // The compact data loader indexes alternate IDs, so this fallback is for synthetic tests.
  return lookup(id.replace(/^Triggered/, 'poe2_triggered').toLowerCase());
}

/** Context-aware pruning shared by calc and UI callers. */
export function prunePoe2SupportContexts<T extends { def: GemDefinition }>(
  entries: readonly T[],
  supported: { attack: boolean; spell: boolean },
): T[] {
  const seen = new Set<string>();
  return entries.filter(entry => {
    const context = entry.def.supportContext;
    if (!context) return true;
    const key = entry.def.id;
    if (seen.has(key)) return false;
    seen.add(key);
    if (supported.attack || supported.spell) return supported[context];
    return seen.size === 1;
  });
}
