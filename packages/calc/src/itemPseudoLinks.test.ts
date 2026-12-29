import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild, getGemById } from '@webpob/data';
import { calculateBuild } from './engine.js';
import { selectBestSupportChoices } from './itemPseudoLinks.js';
import { registerOracleData } from './oracleTestFixtures.js';

beforeAll(registerOracleData);

describe('PoE 2 active skill support selection', () => {
  it.each([
    [19, 'poe2_uhtredexodussupport', 'poe2_uhtredomensupport'],
    [22, 'poe2_uhtredomensupport', 'poe2_uhtredexodussupport'],
  ] as const)('resolves Fireball at level %i with %s followed by %s', (level, first, second) => {
    const build = createEmptyBuild('poe2');
    build.level = 90;
    build.skills = [{
      id: 'main', label: 'Fireball', enabled: true,
      gems: ['poe2_fireball', first, second].map((gemId, index) => ({
        gemId, instanceId: `gem-${index}`, level: index === 0 ? 19 : 1, quality: 0, enabled: true,
      })),
    }];
    build.mainSkillGroupId = 'main';

    expect(calculateBuild(build).offence).toMatchObject({
      mainSkillName: { en: 'Fireball' }, mainSkillBaseLevel: 19, mainSkillLevel: level,
    });
  });

  it.each([
    [3, 0, true],
    [2, 20, true],
    [2, 10, false],
    [1, 23, false],
  ])('compares effective level %i and quality %i for a later copy of the same support', (level, quality, wins) => {
    const def = getGemById('poe2', 'poe2_uhtredexodussupport')!;
    const first = { def, lower: "uhtred's exodus", effSupLevel: 2, effSupQuality: 10 };
    const second = { ...first, effSupLevel: level, effSupQuality: quality };
    expect(selectBestSupportChoices([first, second])[0]).toBe(wins ? second : first);
  });
});
