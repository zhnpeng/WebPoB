import { describe, expect, it } from 'vitest';
import {
  classifyPoe2GemClasses,
  extractSkillIconsFromLua,
  hasAffirmativeTalismanRequirement,
} from './enrichGemArchetypes.js';

describe('enrichGemArchetypes upstream extraction & classification guards', () => {
  it('scopes SkillIcons extraction to each skills[...] block so iconless entries never steal the next skill icon', () => {
    const sampleLua = [
      'skills["IconlessFirstSkillPlayer"] = {',
      '\tname = "Iconless First",',
      '\tcastTime = 1.0,',
      '\tlevels = {',
      '\t\t[1] = { levelRequirement = 0 },',
      '\t},',
      '}',
      'skills["DemonFormPlayer"] = {',
      '\tname = "Demon Form",',
      '\ticon = "Art/2DArt/SkillIcons/WitchDemonForm.dds",',
      '\tlevels = {',
      '\t\t[1] = { levelRequirement = 0 },',
      '\t},',
      '}',
      'skills["EmptyIconPlayer"] = {',
      '\tname = "Empty Icon",',
      '\ticon = "",',
      '}',
      'skills["UnboundAvatarPlayer"] = {',
      '\tname = "Unbound Avatar",',
      '\ticon = "Art/2DArt/SkillIcons/MonkInvokerUnboundAvatar.dds",',
      '}',
    ].join('\n');

    const icons = extractSkillIconsFromLua(sampleLua);
    expect(icons.get('IconlessFirstSkillPlayer')).toBeUndefined();
    expect(icons.get('EmptyIconPlayer')).toBeUndefined();
    expect(icons.get('DemonFormPlayer')).toBe('WitchDemonForm.dds');
    expect(icons.get('UnboundAvatarPlayer')).toBe('MonkInvokerUnboundAvatar.dds');
  });

  it('matches affirmative Talisman weapon requirements while rejecting negated non-Talisman requirements', () => {
    expect(hasAffirmativeTalismanRequirement('Talisman')).toBe(true);
    expect(hasAffirmativeTalismanRequirement('Spear, Talisman')).toBe(true);
    expect(hasAffirmativeTalismanRequirement('Any non-Talisman Martial Weapon')).toBe(false);
    expect(hasAffirmativeTalismanRequirement('Any non-Talisman Melee Martial Weapon')).toBe(false);
  });

  it('keeps Tier-0 unattributed white weapon procs unclassified unless explicitly identified by class icon', () => {
    expect(
      classifyPoe2GemClasses({
        game: 'poe2',
        en: 'Crushing Fear',
        cat: 'active',
        color: 'white',
        tags: ['attack', 'melee'],
        wreq: 'Quarterstaff',
      }),
    ).toEqual([]);
    expect(
      classifyPoe2GemClasses({
        game: 'poe2',
        en: 'Hollow Resonance',
        cat: 'active',
        color: 'white',
        tags: ['attack'],
        wreq: 'Any non-Talisman Melee Martial Weapon',
      }),
    ).toEqual([]);
    expect(
      classifyPoe2GemClasses({
        game: 'poe2',
        en: 'Unbound Avatar',
        cat: 'active',
        color: 'white',
        tags: ['buff'],
        iconFile: 'MonkInvokerUnboundAvatar.dds',
      }),
    ).toEqual(['Monk']);
  });
});
