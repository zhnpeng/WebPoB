import { beforeAll, expect, it } from 'vitest';
import { getGemById } from '@webpob/data';
import { registerOracleData } from './oracleTestFixtures.js';
import { resolveOffencePresentation } from './offencePresentation.js';

beforeAll(registerOracleData);

it.each([
  ['poe2_stormcaster', false, false, true, 0, 5, false],
  ['poe2_triggeredtoxicpustuleonpoison', true, true, false, 0, 0, true],
  ['poe2_triggeredtoxicpustuleonpoison', true, false, false, 2, 5, false],
  ['poe2_triggeredmoonbeamfrompowercharge', false, true, false, 0, 0.5, false],
  ['poe2_darttraps', true, false, false, 2, 5, false],
  ['poe2_gasarrow', true, false, false, 2, 5, false],
  ['poe1_coldsnap', false, false, false, 2, 5, false],
] as const)('decouples %s use, hit and ailment rates (attack=%s, preview=%s)',
  (id, isAttack, externalPreview, showAverage, displaySpeed, ailmentRate, ailmentSinglePreview) => {
    const game = id.startsWith('poe1') ? 'poe1' : 'poe2';
    const activeDef = getGemById(game, id)!;
    const result = resolveOffencePresentation({
      game, activeDef, isAttack, externalPreview, effCooldown: 2,
      effectiveSkillTypeSet: new Set(activeDef.skillTypes), hitRateForDps: externalPreview ? 0 : 5,
      defaultDisplaySpeed: externalPreview ? 0 : 2, defaultShowAverage: false,
    });
    expect(result).toEqual({ showAverage, displaySpeed, ailmentRate, ailmentSinglePreview });
  });
