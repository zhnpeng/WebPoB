import { getWeaponSetRomanLabel, getWeaponSetForSlot, isSlotActiveForWeaponSet } from '@webpob/core';
import type { Build, CalcOutput, GemDefinition, GemInstance, Locale, SkillGroup, SkillPartDefinition, SpiritReservationEntry, WeaponSetId } from '@webpob/core';
import { getGemsForGame } from '@webpob/data';
import { canSupportActiveSkill } from '@webpob/calc';
import { uiText } from '@webpob/i18n';

export function getDemandedSpirit(calc?: CalcOutput | null, spiritRows: readonly Pick<SpiritReservationEntry, 'reserved'>[] = []): number {
  const defence = calc?.defence;
  // PoB caps SpiritReserved at the pool size; negative free Spirit retains the unmet demand.
  return defence
    ? Math.max(defence.spiritReserved ?? 0, (defence.spirit ?? 0) - (defence.spiritUnreserved ?? 0))
    : spiritRows.reduce((sum, row) => sum + row.reserved, 0);
}

export interface SpiritSkillRow extends SpiritReservationEntry {
  instanceId: string;
  active: boolean;
  estimatedSpirit: number;
  supportSpirit: number;
  weaponSet: WeaponSetId;
  specialKey?: SpiritBuffKey;
  isSpiritSkill: boolean;
}

export function buildSpiritSkillRows(build: Build, calc?: CalcOutput | null): SpiritSkillRow[] {
  if (build.game !== 'poe2') return [];
  const definitions = getGemsForGame('poe2');
  const byId = new Map(definitions.map(def => [def.id, def]));
  const byAlias = new Map(definitions.flatMap(def => (def.altIds ?? []).map(id => [id.toLowerCase(), def] as const)));
  const definition = (gem: GemInstance) => byId.get(gem.gemId) ?? byAlias.get(gem.gemId.toLowerCase()) ?? definitions.find(def => def.name.en === gem.nameSpec);
  const entries = calc?.defence?.spiritReservations;
  return build.skills.flatMap(group => group.gems.flatMap(gem => {
    const def = definition(gem);
    if (def?.category === 'support') return [];
    const specialKey = (Object.keys(spiritSkills) as SpiritBuffKey[]).find(key => matchesSpiritSkill(gem, key));
    const exact = entries?.find(entry => entry.groupId === group.id && entry.gemId === gem.gemId && entry.instanceId === gem.instanceId)
      ?? entries?.find(entry => entry.groupId === group.id && entry.gemId === gem.gemId && entry.instanceId === undefined && group.gems.filter(other => other.gemId === gem.gemId).length === 1);
    const baseFlat = gem.spiritReservationOverride ?? def?.spiritReservation ?? 0;
    const types = [...(def?.tags ?? []), ...(def?.skillTypes ?? [])].join(' ').toLowerCase();
    const persistent = /persistent|herald|companion/.test(types);
    const itemGranted = gem.fromItem || gem.spiritReservationOverride === 0 || /^Item:/i.test(group.source ?? '');
    const supportSpirit = def ? group.gems.reduce((sum, support) => {
      const supportDef = definition(support);
      return support.enabled && supportDef?.category === 'support' && (supportDef.spiritReservation ?? 0) > 0 &&
        canSupportActiveSkill(supportDef, def, { activeIsFromItem: Boolean(gem.fromItem) })
        ? sum + supportDef.spiritReservation! : sum;
    }, 0) : 0;
    const spiritSkill = def?.category === 'active' && (baseFlat > 0 || persistent ||
      ((/aura/.test(types) || def.isAuraOrBuff) && itemGranted) || (supportSpirit > 0 && (def.isAuraOrBuff || /meta|minion|spectre/.test(types))));
    if (!specialKey && !spiritSkill && !exact) return [];
    const count = def?.minionBase ? Math.max(1, Math.floor(gem.count ?? 1)) : 1;
    const estimatedSpirit = Math.max(0, (baseFlat + supportSpirit) * count);
    const slotSet = getWeaponSetForSlot(group.slot);
    const activeInWeaponSet = isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game) &&
      (!group.weaponSets || group.weaponSets.includes(build.activeWeaponSet));
    const enabled = group.enabled && gem.enabled;
    const active = specialKey === 'fallingthunder' ? resolveEffectiveSkillPart(gem, group) === 2 : enabled &&
      (specialKey !== 'chargedstaff' || (build.config.usePowerCharges && build.config.powerCharges > 0)) &&
      (specialKey !== 'demonform' || build.config.rawInputs?.inDemonForm !== false);
    return [{ groupId: group.id, instanceId: gem.instanceId, gemId: gem.gemId,
      skillName: def?.name ?? exact?.skillName ?? { en: gem.nameSpec || gem.gemId, zh: gem.nameSpec || gem.gemId },
      enabled, active, baseFlat, count, supportSpirit, estimatedSpirit, specialKey, isSpiritSkill: Boolean(spiritSkill || exact),
      weaponSet: slotSet ?? group.weaponSets?.[0] ?? build.activeWeaponSet,
      activeInWeaponSet: exact?.activeInWeaponSet ?? activeInWeaponSet,
      inactiveReason: exact ? exact.inactiveReason : activeInWeaponSet ? undefined : 'inactive_weapon_set',
      reserved: enabled ? exact?.reserved ?? (activeInWeaponSet ? estimatedSpirit : 0) : 0,
      ...(exact ? { baseFlat: exact.baseFlat, basePercent: exact.basePercent, count: exact.count, freeCount: exact.freeCount } : {}),
    }];
  }));
}

export function spiritSkillStatus(row: SpiritSkillRow, locale: Locale): string {
  const spirit = uiText(locale, '精魂', 'Spirit', '精魂');
  if (row.inactiveReason === 'inactive_weapon_set') return `0 ${spirit} · ${uiText(locale, '武器组', 'Set', '武器組')} ${getWeaponSetRomanLabel(row.weaponSet)}`;
  if (row.inactiveReason === 'weapon_requirement') return `0 ${spirit} · ${uiText(locale, '武器不满足', 'Weapon Req', '武器不滿足')}`;
  if (!row.active) return uiText(locale, `未开启 (${row.estimatedSpirit} ${spirit})`, `Off (${row.estimatedSpirit} ${spirit})`, `未開啟 (${row.estimatedSpirit} ${spirit})`);
  return `${row.reserved} ${spirit}`;
}

export function applyGenericSpiritSkillToggle(build: Build, groupId: string, instanceId: string, enabled: boolean): Build {
  if (build.game !== 'poe2') return build;
  const gem = build.skills.find(group => group.id === groupId)?.gems.find(gem => gem.instanceId === instanceId);
  if (!gem) return build;
  const special = (Object.keys(spiritSkills) as SpiritBuffKey[]).find(key => matchesSpiritSkill(gem, key));
  if (special) return applySpiritBuffToggle(build, special, enabled);
  return { ...build, skills: build.skills.map(group => group.id !== groupId ? group : {
    ...group, enabled: enabled ? true : group.enabled,
    gems: group.gems.map(gem => gem.instanceId === instanceId ? { ...gem, enabled } : gem),
  }) };
}

export function resolveEffectiveSkillPart(gem: GemInstance, group?: SkillGroup): number {
  return gem.skillPart ?? gem.statSetIndex ?? group?.skillPart ?? group?.statSetIndex ?? 1;
}

export function showGemSkillPart(def: GemDefinition): boolean {
  return def.category === 'active' && (def.parts?.length ?? 0) > 1;
}

export function localizeSkillPartLabel(def: GemDefinition, part: SkillPartDefinition, locale: Locale): string {
  if (def.id === 'poe2_fallingthunder' || def.name.en === 'Falling Thunder') {
    if (part.index === 1) return uiText(locale, '近战敲击', 'Melee Slam', '近戰敲擊');
    if (part.index === 2) return uiText(locale, '闪电投射物 (吃暴击球)', 'Projectiles (Power Charges)', '閃電投射物 (吃暴擊球)');
  }
  const labels: Record<string, [string, string, string]> = {
    melee: ['近战', 'Melee', '近戰'], projectile: ['投射物', 'Projectile', '投射物'],
    projectiles: ['投射物', 'Projectiles', '投射物'], thrust: ['突刺', 'Thrust', '突刺'],
    serpent: ['灵蛇', 'Serpent', '靈蛇'], 'initial hit': ['初始击中', 'Initial Hit', '初始擊中'],
    aftershock: ['余震', 'Aftershock', '餘震'], explosion: ['爆炸', 'Explosion', '爆炸'],
    flask: ['药剂', 'Flask', '藥劑'], 'gas cloud': ['毒气云', 'Gas Cloud', '毒氣雲'],
    'acidic burst': ['酸性爆发', 'Acidic Burst', '酸性爆發'],
    beam: ['光束', 'Beam', '光束'], shockwave: ['冲击波', 'Shockwave', '衝擊波'],
    'first form': ['第一形态', 'First Form', '第一型態'], 'second form': ['第二形态', 'Second Form', '第二型態'],
    blood: ['血姿态', 'Blood', '血姿態'], 'blood stance': ['血姿态', 'Blood Stance', '血姿態'],
    sand: ['沙姿态', 'Sand', '沙姿態'], 'sand stance': ['沙姿态', 'Sand Stance', '沙姿態'],
    'single projectile': ['单支投射物', 'Single Projectile', '單支投射物'],
    'combined average projectiles': ['综合平均投射物', 'Combined Average Projectiles', '綜合平均投射物'],
    'all projectiles': ['全部投射物', 'All Projectiles', '全部投射物'],
    'secondary projectile': ['次级投射物', 'Secondary Projectile', '次級投射物'],
    'secondary projectiles': ['次级投射物', 'Secondary Projectiles', '次級投射物'],
  };
  const label = labels[part.name?.trim().toLowerCase()];
  return label ? uiText(locale, ...label) : part.name || `#${part.index}`;
}

const spiritSkills = {
  trinity: 'Trinity', elementalconflux: 'Elemental Conflux', fallingthunder: 'Falling Thunder',
  chargedstaff: 'Charged Staff', chargeregulation: 'Charge Regulation', winddancer: 'Wind Dancer',
  scavengedplating: 'Scavenged Plating', demonform: 'Demon Form',
} as const;
export type SpiritBuffKey = keyof typeof spiritSkills;
function matchesSpiritSkill(gem: GemInstance, key: SpiritBuffKey): boolean {
  return gem.gemId === `poe2_${key}` || gem.nameSpec === spiritSkills[key];
}

export function applyRawConfigInput(build: Build, key: string, value: boolean | number | string): Build {
  return { ...build, config: { ...build.config, rawInputs: { ...build.config.rawInputs, [key]: value } } };
}

function withPowerCharges(build: Build): Build {
  return { ...build, config: { ...build.config, usePowerCharges: true, powerCharges: Math.max(1, build.config.powerCharges || 3) } };
}

export function applyGemSkillPart(build: Build, groupId: string, instanceId: string, partIndex: number): Build {
  const normalized = Number.isFinite(partIndex) ? Math.max(1, Math.trunc(partIndex)) : 1;
  let charged = false;
  const skills = build.skills.map(group => group.id !== groupId || !group.gems.some(gem => gem.instanceId === instanceId) ? group : {
    ...group,
    ...(group.skillPart !== undefined ? { skillPart: normalized } : {}),
    ...(group.statSetIndex !== undefined ? { statSetIndex: normalized } : {}),
    gems: group.gems.map(gem => {
      if (gem.instanceId !== instanceId) return gem;
      charged = build.game === 'poe2' && matchesSpiritSkill(gem, 'fallingthunder') && normalized === 2;
      return { ...gem, skillPart: normalized, ...(build.game === 'poe2' ? { statSetIndex: normalized } : {}) };
    }),
  });
  const next = { ...build, skills };
  return charged && !build.config.usePowerCharges ? withPowerCharges(next) : next;
}

export function spiritAndChargeControls(build: Build) {
  const controls = (Object.keys(spiritSkills) as SpiritBuffKey[]).map(key => {
    const matches = build.skills.flatMap(group => group.gems.filter(gem => matchesSpiritSkill(gem, key)).map(gem => ({ group, gem })));
    const active = matches.some(({ group, gem }) => key === 'fallingthunder'
      ? resolveEffectiveSkillPart(gem, group) === 2
      : group.enabled && gem.enabled && (key !== 'chargedstaff' || (build.config.usePowerCharges && build.config.powerCharges > 0)) &&
        (key !== 'demonform' || build.config.rawInputs?.inDemonForm !== false));
    return { key, present: matches.length > 0, active };
  });
  return { visible: build.game === 'poe2' && controls.some(control => control.present), controls };
}

export function applySpiritBuffToggle(build: Build, key: SpiritBuffKey, enabled: boolean): Build {
  if (build.game !== 'poe2') return build;
  if (key === 'fallingthunder') return applyFallingThunderChargedToggle(build, enabled);
  let next: Build = { ...build, skills: build.skills.map(group => {
    if (!group.gems.some(gem => matchesSpiritSkill(gem, key))) return group;
    return { ...group, enabled: enabled ? true : group.enabled,
      gems: group.gems.map(gem => matchesSpiritSkill(gem, key) ? { ...gem, enabled } : gem) };
  }) };
  if (enabled && key === 'chargedstaff') next = withPowerCharges(next);
  const defaults = { trinity: ['configResonanceCount', 300], winddancer: ['windDancerStacks', 4],
    scavengedplating: ['scavengedPlatingStacks', 10] } as const;
  if (enabled && key in defaults) {
    const [input, value] = defaults[key as keyof typeof defaults];
    if (!(Number(next.config.rawInputs?.[input]) > 0)) next = applyRawConfigInput(next, input, value);
  }
  if (key === 'demonform') next = applyRawConfigInput(next, 'inDemonForm', enabled);
  return next;
}

export function applyFallingThunderChargedToggle(build: Build, charged: boolean): Build {
  if (build.game !== 'poe2') return build;
  let next = build;
  for (const group of build.skills) for (const gem of group.gems) {
    if (matchesSpiritSkill(gem, 'fallingthunder')) next = applyGemSkillPart(next, group.id, gem.instanceId, charged ? 2 : 1);
  }
  return charged ? withPowerCharges(next) : next;
}

export function getGemDefaultMaxStages(def: GemDefinition): number | undefined {
  for (const mod of def.compiledMods ?? []) {
    if (/^Multiplier:.*MaxStages$/i.test(mod.name) && typeof mod.value === 'number' && mod.value > 1) {
      return Math.round(mod.value);
    }
  }
  return undefined;
}

export function showGemStageCount(def: GemDefinition, gem: GemInstance, group?: SkillGroup): boolean {
  return def.category === 'active' && !def.isAuraOrBuff && (
    (gem.stageCount ?? 1) > 1 ||
    getGemDefaultMaxStages(def) !== undefined ||
    def.id === 'poe2_whirlingassault' ||
    def.id === 'poe2_flickerstrike' ||
    (def.altIds ?? []).some(id => /FlickerStrike/i.test(id)) ||
    ((def.id === 'poe2_fallingthunder' || def.name.en === 'Falling Thunder') && resolveEffectiveSkillPart(gem, group) === 2) ||
    (def.altIds ?? []).some(id => /WhirlingAssault/i.test(id)) ||
    // Legacy timing-based controls remain supported. additionalAttackTime only changes
    // base weapon timing; actual staged skills retain Channel/Stage metadata or explicit IDs.
    (def.compiledMods ?? []).some(mod => mod.name === 'TotalAttackTime' && Number(mod.value) > 0) ||
    (def.skillTypes ?? []).some(type => /Channel|Stage/i.test(type)) ||
    Boolean(
      def.skillTypes?.includes('CrossbowAmmoSkill') &&
      (def.additionalSkillTypeSets ?? []).some(set => set.skillTypes.some(type => /Channel|Stage/i.test(type))),
    ) ||
    /blade flurry|scourge arrow|incinerate|divine ire|flameblast|storm burst|winter orb|bv|blade vortex|reap|exsanguinate/i.test(def.name.en)
  );
}

export function martialArtistControls(build: Build) {
  const cfg = build.config;
  const gems = build.skills.filter(group => group.enabled).flatMap(group => group.gems.filter(gem => gem.enabled));
  const isMartialArtist = build.ascendancyId === 'Martial Artist';
  const mountainMod = /Allocates Way of the Mountain|分配\s*高山之道|配置\s*高山之道|100% Surpassing chance per enemy Power to gain Mountain's Teachings|获得一层山之教诲/i;
  const mountainReady = [build.tree.allocatedNodeIds, build.tree.weaponSet1NodeIds,
    build.tree.weaponSet2NodeIds, build.tree.weaponSet3NodeIds ?? []].some(nodes => nodes.includes(51546)) ||
    mountainMod.test(cfg.customMods) || Object.values(build.equipped).some(id => {
      const item = id ? build.items[id] : undefined;
      return item ? [...item.implicits, ...item.explicits].some(mod => mountainMod.test(mod)) : false;
    });
  const formReady = gems.some(gem => gem.gemId === 'poe2_hollowform' || gem.nameSpec === 'Hollow Form');
  const bellsReady = gems.some(gem => gem.gemId === 'poe2_hollowfocus' || gem.gemId === 'poe2_hollowresonance' ||
    gem.nameSpec === 'Hollow Focus' || gem.nameSpec === 'Hollow Resonance');
  return {
    visible: build.game === 'poe2' && (isMartialArtist || mountainReady || formReady || bellsReady),
    mountain: isMartialArtist || mountainReady,
    form: isMartialArtist || formReady,
    bells: isMartialArtist || bellsReady,
    mountainReady,
    formReady,
    bellsReady,
  };
}
