import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import {
  getGemById,
  getGemsForGame,
  hydrateCompactTree,
  registerGemsData,
  registerLocaleOverlay,
  registerTreeData,
  setLatestTreeVersion,
  setRegisteredGems,
  type CompactGemsPayload,
  type CompactTreePayload,
  type LocaleOverlayPack,
} from '@webpob/data';
import { parseMaxrollPoe2Planner, type MaxrollPoe2Profile } from './maxrollPlannerImporter.js';
import { importBuildFromPoe2BuildPlanner } from './poe2BuildPlanner.js';

function readData<T>(file: string): T {
  return JSON.parse(readFileSync(new URL(`../../../../apps/web/public/data/${file}`, import.meta.url), 'utf8')) as T;
}

let gemIcons: Record<string, string>;
beforeAll(() => {
  registerTreeData(hydrateCompactTree(readData<CompactTreePayload>('poe2-tree-1_0.json')));
  setLatestTreeVersion('poe2', '1_0');
  registerLocaleOverlay('poe2', 'zh-TW', readData<LocaleOverlayPack>('poe2-i18n-zh-TW.json'));
  registerGemsData('poe2', readData<CompactGemsPayload>('poe2-gems.json'));
  gemIcons = readData<{ icons: Record<string, string> }>('gem-icons/poe2.json').icons;
});

const gemPath = (id: string) => `Metadata/Items/Gems/${id}`;
const impalingBladePath = gemPath('SkillGemTriggeredImpalingBladeOnStun');
const evisceratePath = gemPath('SkillGemEviscerate');
const sandblastPath = gemPath('SkillGemSandblast');
const slicingWindsPath = gemPath('SkillGemSlicingWinds');
const heftPath = 'Metadata/Items/Gem/SupportGemHeft';

const triggeredSkills = [
  [impalingBladePath, 'poe2_triggeredimpalingbladeonstun'],
  [gemPath('SkillGemTriggeredBloodNovaFromLifeFlask'), 'poe2_triggeredbloodnovafromlifeflask'],
  [gemPath('SkillGemTriggeredToxicPustuleOnPoison'), 'poe2_triggeredtoxicpustuleonpoison'],
  [gemPath('SkillGemTriggeredFleshChunksOnKill'), 'poe2_triggeredfleshchunksonkill'],
  [gemPath('SkillGemTriggeredMoonbeamFromPowerCharge'), 'poe2_triggeredmoonbeamfrompowercharge'],
  [gemPath('SkillGemTriggeredBuriedBladeFromFrenzyCharge'), 'poe2_triggeredburiedbladefromfrenzycharge'],
  [gemPath('SkillGemTriggeredSkitteringStoneOnSlam'), 'poe2_triggeredskitteringstoneonslam'],
  ['Metadata/Items/Gem/SkillGemLightlessStalker', 'poe2_lightlessstalker'],
  [gemPath('SkillGemTriggeredCraterFromEnduranceCharge'), 'TriggeredCraterFromEnduranceChargePlayer'],
  [gemPath('SkillGemTriggeredBoneShrapnelOnPin'), 'TriggeredBoneShrapnelOnPinPlayer'],
  [gemPath('SkillGemTriggeredAcceleratedGrowthOnDrench'), 'TriggeredAcceleratedGrowthOnDrenchPlayer'],
  [gemPath('SkillGemTriggeredElementalDischargeOnConsumeIgnite'), 'TriggeredElementalDischargeOnConsumeIgnitePlayer'],
  [gemPath('SkillGemTriggeredIceFragmentsOnHit'), 'TriggeredIceFragmentsOnHitPlayer'],
] as const;

type SkillGroups = NonNullable<NonNullable<MaxrollPoe2Profile['skills']>['steps']>[number]['skills'];
type PlannerNames = { plannerName?: string; profileName?: string; stepName?: string };

function parseSkills(skills: SkillGroups, { plannerName, profileName, stepName }: PlannerNames = {}) {
  return parseMaxrollPoe2Planner({
    name: plannerName,
    data: { profiles: [{
      name: profileName, class: 'StrDexFour', ascendancy: 'Duelist2', skills: { steps: [{ name: stepName, skills }] },
    }] },
  });
}

const impalingBladeGroup = { gems: [
  { id: impalingBladePath, level: 17 },
  { id: heftPath, level: 1 },
  { id: gemPath('SupportGemHeavySwing'), level: 20 },
  { id: gemPath('SupportGemMagnifiedEffectTwo'), level: 20 },
  { id: gemPath('SupportGemBrutalityTwo'), level: 20 },
] };
const sixLinkGroups = [sandblastPath, slicingWindsPath, evisceratePath].map(id => ({ gems: [
  { id, level: 20 }, ...impalingBladeGroup.gems.slice(1), { id: gemPath('SupportGemArcaneTempo'), level: 1 },
] }));

it('imports the five-link Impaling Blade from e8bz1g07 variant 16 as a secondary skill', () => {
  const build = parseSkills([...sixLinkGroups, impalingBladeGroup], { plannerName: 'cArn Master at Arms Eviscerate' });

  expect(build.skills.map(group => [group.label, group.gems.length])).toEqual([
    ['Sandblast', 6], ['Slicing Winds', 6], ['Eviscerate', 6], ['Impaling Blade', 5],
  ]);
  const [, , eviscerate, impalingBlade] = build.skills;
  expect(eviscerate?.gems[0]?.gemId).toBe('poe2_eviscerate');
  expect(impalingBlade).toMatchObject({
    label: 'Impaling Blade',
    gems: [
      { gemId: 'poe2_triggeredimpalingbladeonstun', level: 17 },
      { gemId: 'poe2_heftsupport', level: 1 },
      { gemId: 'poe2_meleephysicaldamagesupport', level: 20 },
      { gemId: 'poe2_magnifiedareasupporttwo', level: 20 },
      { gemId: 'poe2_brutalitysupporttwo', level: 20 },
    ],
  });
  expect(build.mainSkillGroupId).toBe(eviscerate!.id);
  expect(getGemById('poe2', impalingBlade!.gems[0]!.gemId)?.name).toEqual({
    en: 'Impaling Blade', zh: '穿刺之刃', zhTw: '穿刺利刃',
  });
  expect(gemIcons.poe2_triggeredimpalingbladeonstun).toMatch(/^\/data\/gem-icons\/art\//);
});

it.each([
  [{ plannerName: 'Master at Arms (EVISCERATE)' }, 'Eviscerate'],
  [{ plannerName: 'Master at Arms EviscerateX' }, 'Sandblast'],
  [{ plannerName: 'Master at Arms', profileName: '（凌迟之风{16}）' }, 'Slicing Winds'],
  [{ plannerName: 'Master at Arms', profileName: '（風切居合）' }, 'Slicing Winds'],
  [{ plannerName: 'Master at Arms', profileName: '剔骨' }, 'Eviscerate'],
  [{ plannerName: 'Master at Arms', profileName: '终局双持剔骨BD' }, 'Eviscerate'],
  [{ plannerName: 'Master at Arms', profileName: 'Endgame', stepName: 'Eviscerate' }, 'Eviscerate'],
  [{ plannerName: 'Master at Arms', profileName: 'Endgame', stepName: '終局剔骨{6}' }, 'Eviscerate'],
  [{ plannerName: 'Master at Arms Sandblast', profileName: 'Eviscerate' }, 'Eviscerate'],
  [{ plannerName: 'Master at Arms Eviscerate', profileName: 'Sandblast', stepName: 'Slicing Winds' }, 'Slicing Winds'],
] as const)('selects the main skill using the planner, profile, and skill step titles (%j)', (names, mainSkill) => {
  const build = parseSkills(sixLinkGroups, names);
  expect(build.skills.find(group => group.id === build.mainSkillGroupId)?.label).toBe(mainSkill);
});

it('prefers the longer localized skill name inside step or profile titles even when planner names the shorter prefix skill', () => {
  const volcanoSixLinks = [gemPath('SkillGemVolcano'), gemPath('SkillGemVolcanicFissure')].map(id => ({
    gems: [{ id, level: 20 }, ...impalingBladeGroup.gems.slice(1), { id: gemPath('SupportGemArcaneTempo'), level: 1 }],
  }));
  for (const names of [
    { profileName: '终局火山裂缝' },
    { plannerName: 'Volcano', profileName: '终局火山裂缝' },
    { plannerName: 'Volcano', profileName: 'Endgame', stepName: '终局火山裂缝' },
    { plannerName: '火山', profileName: 'Volcano', stepName: '终局火山裂缝' },
  ]) {
    const build = parseSkills(volcanoSixLinks, names);
    expect(build.skills.find(group => group.id === build.mainSkillGroupId)?.label).toBe('Volcanic Fissure');
  }
});

it('prioritizes a damage skill over a linked item trigger named in the skill step title', () => {
  const build = parseSkills([impalingBladeGroup, { gems: [{ id: evisceratePath }] }], { stepName: 'Impaling Blade' });
  expect(build.mainSkillGroupId).toBe(build.skills[1]?.id);
});

it.each(triggeredSkills)('imports %s from Maxroll with localized names and artwork', (metadataId, gemId) => {
  const { skills } = parseSkills([{ gems: [{ id: metadataId }] }]);
  expect(skills).toMatchObject([{ gems: [{ gemId }] }]);

  const def = getGemById('poe2', skills[0]!.gems[0]!.gemId);
  expect(def?.category).toBe('active');
  expect(skills[0]!.label).toBe(def?.name.en);
  expect(def?.name.en).toMatch(/\S/);
  expect(def?.name.zh).toMatch(/\p{Script=Han}/u);
  expect(def?.name.zhTw).toMatch(/\p{Script=Han}/u);
  for (const name of [def?.name.en, def?.name.zh, def?.name.zhTw]) {
    expect(name).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
  }
  expect(gemIcons[gemId]).toMatch(/^\/data\/gem-icons\/art\//);
});

it('uses the first active gem as the label when a support comes first', () => {
  const build = parseSkills([{ name: '', gems: [{ id: heftPath }, { id: evisceratePath }, { id: 'Arcane Tempo I' }] }]);
  expect(build.skills).toMatchObject([{
    label: 'Eviscerate',
    gems: [{ gemId: 'poe2_heftsupport' }, { gemId: 'poe2_eviscerate' }, { gemId: 'poe2_rapidcastingsupport' }],
  }]);
});

it('resolves a shared metadata tail to the public gem and the hidden full path to its active skill', () => {
  const catalog = getGemsForGame('poe2');
  const sharedTail = 'SkillGemTriggeredIceFragmentsOnHit';
  setRegisteredGems('poe2', catalog.map(gem => gem.id === 'poe2_icefragments'
    ? { ...gem, altIds: [...(gem.altIds ?? []), sharedTail] }
    : gem));
  try {
    const build = parseSkills([{ gems: [{ id: sharedTail }] }, { gems: [{ id: gemPath(sharedTail) }] }]);
    expect(build.skills.map(group => group.gems[0]?.gemId)).toEqual(['poe2_icefragments', 'TriggeredIceFragmentsOnHitPlayer']);
  } finally {
    setRegisteredGems('poe2', catalog);
  }
});

it('resolves all thirteen metadata paths in a .build import', () => {
  const { build, diagnostics } = importBuildFromPoe2BuildPlanner(JSON.stringify({
    name: 'Item-triggered skills',
    ascendancy: 'Duelist2',
    skills: triggeredSkills.map(([metadataId]) => metadataId),
  }));

  expect(diagnostics.skippedGems).toEqual([]);
  expect(build.skills.map(group => group.gems[0]?.gemId)).toEqual(triggeredSkills.map(([, gemId]) => gemId));
});
