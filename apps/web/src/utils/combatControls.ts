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
  const gems = build.skills.flatMap(group => group.gems);
  const isMartialArtist = build.ascendancyId === 'Martial Artist';
  const hasWayOfTheMountain = [build.tree.allocatedNodeIds, build.tree.weaponSet1NodeIds,
    build.tree.weaponSet2NodeIds].some(nodes => nodes.includes(51546)) || Boolean(cfg.haveMountainsTeachings);
  const hasHollowForm = gems.some(gem => gem.gemId === 'poe2_hollowform' || gem.nameSpec === 'Hollow Form') ||
    Boolean(cfg.hollowFormChannelDps);
  const hasHollowBells = gems.some(gem => gem.gemId === 'poe2_hollowfocus' || gem.gemId === 'poe2_hollowresonance') ||
    Boolean(cfg.hollowBellsTriggerDps);
  return {
    visible: build.game === 'poe2' && (isMartialArtist || hasWayOfTheMountain || hasHollowForm || hasHollowBells),
    mountain: isMartialArtist || hasWayOfTheMountain,
    form: isMartialArtist || hasHollowForm,
    bells: isMartialArtist || hasHollowBells,
  };
}
