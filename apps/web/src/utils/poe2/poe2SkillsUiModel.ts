import type { Build, GemDefinition, GemInstance, Locale, SkillGroup } from '@webpob/core';
import { getPoe2ItemTriggeredSkillById } from '@webpob/data';
import { uiText } from '@webpob/i18n';

export type Poe2SkillsViewMode = 'game' | 'classic';
export const POE2_SKILLS_VIEW_STORAGE_KEY = 'webpob_poe2_skills_view_v1';

export function readPoe2SkillsViewMode(): Poe2SkillsViewMode {
  if (typeof window === 'undefined') return 'game';
  try {
    return window.localStorage.getItem(POE2_SKILLS_VIEW_STORAGE_KEY) === 'classic' ? 'classic' : 'game';
  } catch {
    return 'game';
  }
}

export function writePoe2SkillsViewMode(mode: Poe2SkillsViewMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(POE2_SKILLS_VIEW_STORAGE_KEY, mode);
  } catch {
    // The current selection still works when browser storage is unavailable.
  }
}

// All group rows and the capacity bar share the same versioned catalog.
const indexes = new WeakMap<readonly GemDefinition[], ReadonlyMap<string, GemDefinition>>();

function gemIndex(catalog: readonly GemDefinition[]): ReadonlyMap<string, GemDefinition> {
  const cached = indexes.get(catalog);
  if (cached) return cached;
  const index = new Map(catalog.map(def => [def.id, def]));
  for (const def of catalog) {
    for (const alias of def.altIds ?? []) {
      if (!index.has(alias)) index.set(alias, def);
    }
  }
  // Some imported groups use the renamed support's slug.
  const heavySwing = index.get('poe2_meleephysicaldamagesupport');
  if (heavySwing && !index.has('poe2_heavyswingsupport')) index.set('poe2_heavyswingsupport', heavySwing);
  indexes.set(catalog, index);
  return index;
}

export interface Poe2SupportAttrSlot {
  used: number;
  cap: number;
  exceeded: boolean;
}

export interface Poe2SupportGemCapacity {
  str: Poe2SupportAttrSlot;
  dex: Poe2SupportAttrSlot;
  int: Poe2SupportAttrSlot;
  totalUsed: number;
}

function supportSlot(attribute: number, used: number): Poe2SupportAttrSlot {
  const cap = Math.floor(Math.max(0, Number.isFinite(attribute) ? attribute : 0) / 5);
  return { used, cap, exceeded: used > cap };
}

export function computePoe2SupportGemCapacity(
  build: Build,
  gemsCatalog: readonly GemDefinition[],
  attributes: { str: number; dex: number; int: number },
): Poe2SupportGemCapacity {
  const byId = gemIndex(gemsCatalog);
  let str = 0, dex = 0, int = 0, totalUsed = 0;
  for (const group of build.skills) {
    if (!group.enabled) continue;
    for (const instance of group.gems) {
      if (!instance.enabled) continue;
      const def = byId.get(instance.gemId);
      if (def?.category !== 'support') continue;
      totalUsed++;
      const weights = def.attrWeights;
      if (weights?.some(weight => weight > 0)) {
        if (weights[0] > 0) str++;
        if (weights[1] > 0) dex++;
        if (weights[2] > 0) int++;
      } else if (def.color === 'red') str++;
      else if (def.color === 'green') dex++;
      else if (def.color === 'blue') int++;
    }
  }
  return {
    str: supportSlot(attributes.str, str),
    dex: supportSlot(attributes.dex, dex),
    int: supportSlot(attributes.int, int),
    totalUsed,
  };
}

export function formatPoe2SupportCapacityLabels(locale: Locale): { title: string; str: string; dex: string; int: string } {
  return {
    title: uiText(locale, '辅助宝石上限', 'Support Gem Capacity', '輔助寶石上限'),
    str: uiText(locale, '力量', 'Strength', '力量'),
    dex: uiText(locale, '敏捷', 'Dexterity', '敏捷'),
    int: uiText(locale, '智慧', 'Intelligence', '智慧'),
  };
}

export interface PartitionedPoe2SkillGem {
  instance: GemInstance;
  def: GemDefinition;
  index: number;
}

export interface PartitionedPoe2SkillGroup {
  primary: PartitionedPoe2SkillGem | null;
  extraActives: PartitionedPoe2SkillGem[];
  supports: PartitionedPoe2SkillGem[];
  emptySupportSlots: number;
}

export function resolvePoe2CatalogGem(
  gemsCatalog: readonly GemDefinition[], gemId: string,
): GemDefinition | undefined {
  return gemIndex(gemsCatalog).get(gemId) ?? getPoe2ItemTriggeredSkillById(gemId);
}

export function partitionPoe2SkillGroupGems(
  group: SkillGroup, gemsCatalog: readonly GemDefinition[], selectedPrimaryInstanceId?: string,
): PartitionedPoe2SkillGroup {
  const byId = gemIndex(gemsCatalog);
  const actives: PartitionedPoe2SkillGem[] = [];
  const supports: PartitionedPoe2SkillGem[] = [];
  group.gems.forEach((instance, index) => {
    const def = byId.get(instance.gemId) ?? getPoe2ItemTriggeredSkillById(instance.gemId);
    if (def?.category === 'active') actives.push({ instance, def, index });
    if (def?.category === 'support') supports.push({ instance, def, index });
  });
  let selected = selectedPrimaryInstanceId
    ? actives.findIndex(entry => entry.instance.instanceId === selectedPrimaryInstanceId)
    : -1;
  if (selected < 0) {
    selected = Math.max(0, Math.min(actives.length - 1, (group.mainActiveSkillIndex ?? 1) - 1));
  }
  return {
    primary: actives[selected] ?? null,
    extraActives: actives.filter((_, index) => index !== selected),
    supports,
    emptySupportSlots: Math.max(0, 5 - supports.length),
  };
}

export type Poe2SkillSourceKind = 'gem' | 'weapon' | 'ascendancy' | 'item';

export function resolvePoe2SkillSourceKind(group: SkillGroup, primaryDef?: GemDefinition): Poe2SkillSourceKind {
  if (group.source?.startsWith('Tree:') || group.source?.startsWith('Ascendancy:')) return 'ascendancy';
  if (group.source?.startsWith('Item:') || (group.slot && primaryDef?.color === 'white' && primaryDef.uncutTier == null)) {
    return /^Weapon\s+[12](?:\s+(?:Swap|Set\s+3))?$/.test(group.slot ?? '') ? 'weapon' : 'item';
  }
  return 'gem';
}

export function formatPoe2SkillDamageReadout(
  dps: number | undefined, showAverage: boolean | undefined, locale: Locale,
): { label: string; value: string; hasValue: boolean } {
  if (dps === undefined || !Number.isFinite(dps) || dps <= 0) {
    return { label: '', value: '—', hasValue: false };
  }
  const label = showAverage
    ? uiText(locale, '伤害', 'Damage', '傷害')
    : uiText(locale, '每秒伤害', 'DPS', '每秒傷害');
  return { label, value: Math.round(dps).toLocaleString('en-US'), hasValue: true };
}
