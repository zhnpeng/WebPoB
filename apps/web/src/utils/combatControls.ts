import type { Build, GemDefinition, GemInstance, Locale, SkillGroup, SkillPartDefinition } from '@webpob/core';
import { uiText } from '@webpob/i18n';

export function resolveEffectiveSkillPart(gem: GemInstance, group?: SkillGroup): number {
  return gem.skillPart ?? gem.statSetIndex ?? group?.skillPart ?? group?.statSetIndex ?? 1;
}

export function showGemSkillPart(def: GemDefinition): boolean {
  return def.category === 'active' && (def.parts?.length ?? 0) > 1;
}

export function localizeSkillPartLabel(def: GemDefinition, part: SkillPartDefinition, locale: Locale): string {
  if (def.id === 'poe2_fallingthunder' || def.name.en === 'Falling Thunder') {
    if (part.index === 1) return uiText(locale, '近战敲击 (Melee)', 'Melee Slam', '近戰敲擊 (Melee)');
    if (part.index === 2) return uiText(locale, '闪电投射物 (吃暴击球)', 'Projectiles (Power Charges)', '閃電投射物 (吃暴擊球)');
  }
  const labels: Record<string, [string, string, string]> = {
    melee: ['近战', 'Melee', '近戰'], projectile: ['投射物', 'Projectile', '投射物'],
    projectiles: ['投射物', 'Projectiles', '投射物'], thrust: ['突刺', 'Thrust', '突刺'],
    serpent: ['灵蛇', 'Serpent', '靈蛇'], 'initial hit': ['初始击中', 'Initial Hit', '初始擊中'],
    aftershock: ['余震', 'Aftershock', '餘震'], explosion: ['爆炸', 'Explosion', '爆炸'],
    beam: ['光束', 'Beam', '光束'], shockwave: ['冲击波', 'Shockwave', '衝擊波'],
    'first form': ['第一形态', 'First Form', '第一型態'], 'second form': ['第二形态', 'Second Form', '第二型態'],
    blood: ['血姿态', 'Blood', '血姿態'], 'blood stance': ['血姿态', 'Blood Stance', '血姿態'],
    sand: ['沙姿态', 'Sand', '沙姿態'], 'sand stance': ['沙姿态', 'Sand Stance', '沙姿態'],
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

export function showGemStageCount(def: GemDefinition, gem: GemInstance, group?: SkillGroup): boolean {
  return def.category === 'active' && !def.isAuraOrBuff && (
    (gem.stageCount ?? 1) > 1 ||
    def.id === 'poe2_whirlingassault' ||
    def.id === 'poe2_flickerstrike' ||
    (def.altIds ?? []).some(id => /FlickerStrike/i.test(id)) ||
    ((def.id === 'poe2_fallingthunder' || def.name.en === 'Falling Thunder') && resolveEffectiveSkillPart(gem, group) === 2) ||
    (def.altIds ?? []).some(id => /WhirlingAssault/i.test(id)) ||
    (def.compiledMods ?? []).some(mod => mod.name === 'TotalAttackTime' && Number(mod.value) > 0) ||
    (def.skillTypes ?? []).some(type => /Channel|Stage/i.test(type)) ||
    /blade flurry|scourge arrow|incinerate|divine ire|flameblast|storm burst|winter orb|bv|blade vortex|reap|exsanguinate/i.test(def.name.en)
  );
}

export function martialArtistControls(build: Build) {
  const cfg = build.config;
  const gems = build.skills.filter(group => group.enabled).flatMap(group => group.gems.filter(gem => gem.enabled));
  const isMartialArtist = build.ascendancyId === 'Martial Artist';
  const mountainMod = /Allocates Way of the Mountain|分配\s*高山之道|配置\s*高山之道|100% Surpassing chance per enemy Power to gain Mountain's Teachings|获得一层山之教诲/i;
  const mountainReady = [build.tree.allocatedNodeIds, build.tree.weaponSet1NodeIds,
    build.tree.weaponSet2NodeIds].some(nodes => nodes.includes(51546)) ||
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
