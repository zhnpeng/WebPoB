import type { Build, GemDefinition, GemInstance } from '@webpob/core';

export function showGemStageCount(def: GemDefinition, gem: GemInstance): boolean {
  return def.category === 'active' && !def.isAuraOrBuff && (
    (gem.stageCount ?? 1) > 1 ||
    def.id === 'poe2_whirlingassault' ||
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
