import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { calculateBuild } from '../../../packages/calc/src/engine.js';
import { describe, expect, it } from 'vitest';
import { buildToPobXml, encodeBuildToPobCode, importBuildFromCode, xmlToBuild } from '../../../packages/codec/src/index.js';
import { planProbes, readUpstreamCatalog, runChunk, upstreamPaths, baselineProbe, buildProbeXml, classify, compareBaseline, evaluate, parseOptions, selectWeapon, uniqueText, validateCarrier, type Effect, type MatrixReport } from './matrixScan.js';

const sword = { name: 'Gladius', type: 'One Handed Sword', oneHand: true, damage: 80, level: 60 };
const axe = { name: 'Tomahawk', type: 'One Handed Axe', oneHand: true, damage: 79, level: 60 };
const bow = { name: 'Thicket Bow', type: 'Bow', oneHand: false, damage: 80, level: 60 };
const shield = { name: 'Colossal Tower Shield', type: 'Shield', oneHand: false, damage: 0, level: 60 };
const wand = { name: 'Prophecy Wand', type: 'Wand', oneHand: true, damage: 100, level: 68 };
const weapons = [sword, axe, bow, shield, wand];
const effect: Effect = {
  skillId: 'Fireball', name: 'Fireball', support: false, weaponTypes: [],
  gemId: 'Metadata/Items/Gems/SkillGemFireball', variantId: 'Fireball', level: 20,
};

describe('matrix weapon selection', () => {
  it('prefers a wand for spells and honors upstream weapon restrictions for attacks', () => {
    expect(selectWeapon(effect, ['spell', 'projectile'], weapons)).toEqual({ main: wand });
    expect(selectWeapon({ ...effect, weaponTypes: ['Bow'] }, ['attack'], weapons)).toEqual({ main: bow });
    expect(selectWeapon({ ...effect, weaponTypes: ['Crossbow'] }, ['attack'], weapons)).toBeUndefined();
  });

  it('supports shields, bare hands, and two distinct compatible weapons', () => {
    expect(selectWeapon({ ...effect, weaponTypes: ['None'], shield: true }, ['attack'], weapons)).toEqual({ off: shield });
    expect(selectWeapon({ ...effect, unarmed: true }, ['attack'], weapons)).toEqual({});
    expect(selectWeapon({ ...effect, shield: true }, ['attack'], weapons)).toEqual({ main: sword, off: shield });
    expect(selectWeapon({
      ...effect, dualWield: true, differentWeapons: true, weaponTypes: [axe.type, sword.type, bow.type],
    }, ['attack'], weapons)).toEqual({ main: sword, off: axe });
  });

  it('intersects the support and active skill weapon restrictions', () => {
    const attack = { ...effect, weaponTypes: [axe.type, sword.type] };
    const support = { ...effect, support: true, weaponTypes: [axe.type] };
    expect(selectWeapon(attack, ['attack'], weapons, support)).toEqual({ main: axe });
    expect(selectWeapon({ ...attack, weaponTypes: [sword.type] }, ['attack'], weapons, support)).toBeUndefined();
  });

  it('selects the required PoE 2 offhand alongside a one-handed weapon', () => {
    const buckler = { ...shield, name: 'Edged Buckler', type: 'Buckler' };
    const targe = { ...shield, name: 'Emblazoned Targe', type: 'Targe' };
    const focus = { ...shield, name: 'Arrayed Focus', type: 'Focus' };
    const bases = [...weapons, targe, buckler, focus];
    expect(selectWeapon({ ...effect, weaponTypes: ['Buckler'], shield: true }, ['attack'], bases))
      .toEqual({ main: sword, off: buckler });
    expect(selectWeapon({ ...effect, weaponTypes: ['Targe'], shield: true }, ['attack'], bases))
      .toEqual({ main: sword, off: targe });
    expect(selectWeapon({ ...effect, weaponTypes: ['Focus'] }, ['spell'], bases))
      .toEqual({ main: wand, off: focus });
    expect(selectWeapon({ ...effect, weaponTypes: ['Targe', 'One Hand Sword'] }, ['attack'], bases))
      .toEqual({ main: sword, off: targe });
  });
});

describe('matrix XML', () => {
  it('keeps the correct roots, version, exact gem variant and equipment', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const skill = { ...effect, skillId: game === 'poe2' ? 'FireballPlayer' : 'Fireball' };
      const xml = buildProbeXml(game, [{ gems: [{ effect: skill, name: 'Fireball' }] }], { main: wand });
      const decoded = xmlToBuild(xml);
      expect(decoded.game).toBe(game);
      expect(decoded.level).toBe(90);
      expect(decoded.skills[0]?.gems[0]?.level).toBe(20);
      expect(xml).toContain(`skillId="${skill.skillId}"`);
      expect(xml).toContain('variantId="Fireball"');
      expect(xml).toContain(`treeVersion="${game === 'poe2' ? '1_0' : '3_30'}"`);
      if (game === 'poe2') expect(xml).toContain('nodes="54447,9654,14354,17386,34570,46213,48343,49123,49308,55625"');
      expect(xml).toContain(wand.name);
    }
  });

  it('escapes XML and keeps typed configuration, gear and group selection', () => {
    const xml = buildProbeXml('poe1', [
      { gems: [{ effect, name: 'Example "A" & <B>' }] },
      { gems: [{ effect, name: 'Fireball' }], active: 2, includeInFullDPS: true },
    ], {}, {
      mainGroup: 2,
      config: { example: true, count: 3, customMods: 'A & B\nC' },
      items: [{ slot: 'Ring 1', text: 'Rarity: RARE\nA & B\nCoral Ring' }],
    });
    expect(xml).toContain('nameSpec="Example &quot;A&quot; &amp; &lt;B&gt;"');
    expect(xml).toContain('name="example" boolean="true"');
    expect(xml).toContain('name="count" number="3"');
    expect(xml).toContain('name="customMods" string="A &amp; B\nC"');
    expect(xml).toContain('Rarity: RARE\nA &amp; B\nCoral Ring');
    expect(xml).toContain('mainSocketGroup="2"');
    expect(xml).toContain('mainActiveSkillCalcs="2"');
    expect(xml).toContain('includeInFullDPS="true"');
  });

  it('uses one equipped item per slot when a unique replaces a probe default', () => {
    const xml = buildProbeXml('poe1', [{ gems: [{ effect, name: 'Fireball' }] }], { main: wand }, {
      items: [{ slot: 'Amulet', text: 'Rarity: UNIQUE\nAstramentis\nOnyx Amulet\nImplicits: 0' }],
    });
    const build = xmlToBuild(xml);
    expect(xml.match(/<Slot name="Amulet"/g)).toHaveLength(1);
    expect(Object.values(build.items).map(item => item.name)).toEqual([wand.name, 'Astramentis']);
  });
});

describe('matrix classification', () => {
  it('honors absolute tolerances and uses a distinct label for 2–5 percent DPS drift', () => {
    expect(classify({ Speed: 1, TotalDPS: 100 }, { Speed: 1.02, TotalDPS: 102 }, ['Speed', 'TotalDPS']).status).toBe('PASS');
    expect(classify({ Speed: 0.1, TotalDPS: 1 }, { Speed: 0.11, TotalDPS: 1.5 }, ['Speed', 'TotalDPS']).status).toBe('PASS');
    expect(classify({ TotalDPS: 100 }, { TotalDPS: 104 }, ['TotalDPS']).status).toBe('MINOR_GAP');
    expect(classify({ TotalDPS: 100 }, { TotalDPS: 106 }, ['TotalDPS']).status).toBe('DPS_GAP');
  });

  it('flags positive/zero regardless of tolerance and preserves the other gap families', () => {
    const result = classify(
      { Speed: 1, TotalDPS: 0, CritChance: 5, ManaCost: 20, Spirit: 50 },
      { Speed: 1.05, TotalDPS: 0.1, CritChance: 6, ManaCost: 22, Spirit: 50 },
      ['Speed', 'TotalDPS', 'CritChance', 'ManaCost', 'Spirit', 'Life'],
    );
    expect(result.status).toBe('ZERO_VS_NONZERO');
    expect(result.gaps).toEqual(['SPEED_GAP', 'ZERO_VS_NONZERO', 'DPS_GAP', 'CRIT_HIT_GAP', 'COST_RESOURCE_GAP']);
    expect(result.differences.find(diff => diff.metric === 'TotalDPS')?.relative).toBeNull();
    expect(result.differences.some(diff => diff.metric === 'Life')).toBe(false);
  });

  it('compares support ratios and falls back to direct comparison for a zero baseline', () => {
    const result = classify({ TotalDPS: 150, IgniteDPS: 50 }, { TotalDPS: 300, IgniteDPS: 0 }, ['TotalDPS', 'IgniteDPS'],
      { oracle: { TotalDPS: 100, IgniteDPS: 0 }, web: { TotalDPS: 200, IgniteDPS: 0 } });
    expect(result.differences).toMatchObject([
      { oracle: 1.5, web: 1.5, comparison: 'support-factor', gap: null },
      { oracle: 50, web: 0, comparison: 'direct', gap: 'ZERO_VS_NONZERO' },
    ]);
  });

  it('rejects empty shared metric comparisons instead of reporting PASS', () => {
    const result = classify({}, { Speed: 1 }, ['Speed', 'TotalDPS']);
    expect(result.differences).toHaveLength(0);
    expect(result.status).toBe('ERROR');
    expect(result.reason).toMatch(/No shared metrics/i);
  });

  it('rejects NaN and Infinity metric values as ERROR instead of PASS', () => {
    const nanRes = classify({ TotalDPS: 100 }, { TotalDPS: Number.NaN }, ['TotalDPS']);
    expect(nanRes.status).toBe('ERROR');
    expect(nanRes.reason).toMatch(/Non-finite metric value/i);

    const infRes = classify({ TotalDPS: 100 }, { TotalDPS: Number.POSITIVE_INFINITY }, ['TotalDPS']);
    expect(infRes.status).toBe('ERROR');
    expect(infRes.reason).toMatch(/Non-finite metric value/i);

    const nanBase = classify({ TotalDPS: 150 }, { TotalDPS: 150 }, ['TotalDPS'], {
      oracle: { TotalDPS: 100 },
      web: { TotalDPS: Number.NaN },
    });
    expect(nanBase.status).toBe('ERROR');
    expect(nanBase.reason).toMatch(/Non-finite baseline metric value/i);
  });

  it('stores public Lua failure categories without the diagnostic text', () => {
    const probe = { id: 'probe', game: 'poe1', mode: 'skills', name: 'Sample', pattern: 'Spell', xml: '<Build/>' } as const;
    const record = { id: probe.id, ok: false, error: 'Data/Skills/act_str.lua:4694: missing parentSkill' };
    const result = evaluate(probe, new Map([[probe.id, record]]));
    expect(result.reason).toBe('LUA_PARENT_SKILL');
    expect(baselineProbe(result).reasonCode).toBe('LUA_PARENT_SKILL');
    expect(JSON.stringify(result)).not.toContain('act_str.lua');
  });

  it('rejects a matching support on the wrong observer carrier', () => {
    const probe = { id: 'probe', game: 'poe1', mode: 'supports', name: 'Blessing', pattern: 'Aura',
      xml: '<Build/>', carrierIds: ['Anger'], supportIds: ['SupportDivineBlessing'] } as const;
    const record = { id: probe.id, ok: true, supports: ['SupportDivineBlessing'],
      links: [{ skill: 'Wrath', support: 'SupportDivineBlessing' }] };
    expect(evaluate({ ...probe, carrierIds: [...probe.carrierIds], supportIds: [...probe.supportIds] },
      new Map([[probe.id, record]])).reason).toMatch(/did not apply/);
  });

  it('rejects mismatched WebPoB baseline skill before reporting support ratios', () => {
    const baseXml = buildProbeXml('poe1', [{ gems: [{ effect, name: 'Fireball' }] }], { main: wand });
    const supXml = buildProbeXml('poe1', [{ gems: [{ effect, name: 'Fireball' }] }], { main: wand });
    const records = new Map([
      ['sup-probe', { id: 'sup-probe', ok: true, skillId: 'Fireball', TotalDPS: 150, CombinedDPS: 150, Speed: 1.5 }],
      ['base-probe', { id: 'base-probe', ok: true, skillId: 'Fireball', TotalDPS: 100, CombinedDPS: 100, Speed: 1.5 }],
    ]);
    const res = evaluate({
      id: 'sup-probe',
      game: 'poe1',
      mode: 'supports',
      name: 'Fireball + Support',
      pattern: 'Supports',
      xml: supXml,
      expectedWebSkill: 'Default Attack',
      baseline: { id: 'base-probe', xml: baseXml },
    }, records);
    // Probe checks supported skill first; when supported matches expectedWebSkill but baseline selects a different skill,
    // evaluate must return ERROR rather than dividing unrelated skills.
    expect(res.status).toBe('ERROR');
    const badBaseXml = buildProbeXml('poe1', [{ gems: [] }], { main: wand });
    const resBadBase = evaluate({
      id: 'sup-probe',
      game: 'poe1',
      mode: 'supports',
      name: 'Fireball + Support',
      pattern: 'Supports',
      xml: supXml,
      expectedWebSkill: 'Fireball',
      baseline: { id: 'base-probe', xml: badBaseXml },
    }, records);
    expect(resBadBase.status).toBe('ERROR');
    expect(resBadBase.reason).toMatch(/WebPoB baseline selected/i);
  });
});

describe('matrix CLI', () => {
  it('accepts pnpm argument forwarding and rejects malformed flags', () => {
    expect(parseOptions(['--', '--game', 'poe2', '--mode', 'supports', '--limit', '2', '--concurrency', '1']))
      .toEqual({ game: 'poe2', mode: 'supports', limit: 2, concurrency: 1 });
    expect(parseOptions(['--allow-revision-drift', '--game', 'poe1', '--baseline', 'pinned.json']))
      .toMatchObject({ allowRevisionDrift: true, game: 'poe1', baseline: 'pinned.json' });
    expect(() => parseOptions(['--limit', '0'])).toThrow('positive integer');
    expect(() => parseOptions(['--out', '--game'])).toThrow('requires a path');
    expect(() => parseOptions(['--typo'])).toThrow('Unknown option');
    expect(parseOptions(['--mode', 'uniques', '--filter', '^Astramentis$']))
      .toMatchObject({ mode: 'uniques', filter: '^Astramentis$' });
    expect(() => parseOptions(['--filter', '--game'])).toThrow('requires a substring or regex');
    expect(() => parseOptions(['--filter', '/[/'])).toThrow('Invalid --filter regular expression');
    expect(() => parseOptions(['--baseline', 'baseline.json', '--filter', 'Astramentis']))
      .toThrow('Baseline runs require complete cohorts');
  });
});


describe('matrix baseline ratchet', () => {
  const probe = { id: 'probe', game: 'poe1', mode: 'skills', name: 'Fireball', pattern: 'Skills' } as const;
  const score = (dps: number, speed = 1) => baselineProbe({
    ...probe,
    ...classify({ TotalDPS: 100, Speed: 1 }, { TotalDPS: dps, Speed: speed }, ['TotalDPS', 'Speed']),
  });

  const report = (probes: MatrixReport['probes']): MatrixReport => ({
    version: 2, treeVersions: { poe1: '3_30', poe2: '1_0' }, capabilities: [], revisions: { poe1: 'abc' }, probes,
  });

  it('accepts the pinned result, lower errors, and fixed gaps', () => {
    const before = score(115);
    expect(compareBaseline(report([before]), report([before]))).toEqual([]);
    expect(compareBaseline(report([score(108)]), report([before]))).toEqual([]);
    expect(compareBaseline(report([score(100)]), report([before]))).toEqual([]);
  });

  it('rejects relative worsening, absolute worsening, and new gaps', () => {
    expect(compareBaseline(report([score(115.25)]), report([score(115)]))).toContain('probe TotalDPS: deviation increased');
    expect(compareBaseline(report([score(175.6)]), report([score(175)]))).toEqual([
      'probe: maxRelErrPct widened from 75 to 75.6', 'probe TotalDPS: deviation increased',
    ]);
    expect(compareBaseline(report([score(115, 1.05)]), report([score(115)]))).toEqual(['probe Speed: new SPEED_GAP']);
    expect(compareBaseline(report([score(115)]), report([]))).toEqual(['probe: new GAP']);
  });

  it('rejects new skips, errors and missing probes', () => {
    const before = score(100);
    const skip = baselineProbe({ ...probe, status: 'ORACLE_SKIPPED' });
    const error = baselineProbe({ ...probe, status: 'ERROR' });
    expect(compareBaseline(report([skip]), report([before]))).toEqual(['probe: new SKIP']);
    expect(compareBaseline(report([error]), report([skip]))).toEqual(['probe: new ERROR']);
    expect(compareBaseline(report([]), report([before]))).toEqual(['probe: baseline probe disappeared']);
    expect(compareBaseline(report([before]), report([skip]))).toEqual([]);
  });

  it('rejects non-finite metric values in baseline comparisons', () => {
    const before = score(100);
    const corruptedNext = {
      ...before,
      metrics: {
        ...before.metrics,
        TotalDPS: { absolute: Number.NaN, relative: Number.NaN, gap: null, comparison: 'direct' as const },
      },
    };
    expect(compareBaseline(report([corruptedNext]), report([before]))).toEqual(['probe TotalDPS: non-finite metric value']);

    const corruptedExtra = {
      ...before,
      metrics: {
        ...before.metrics,
        CritChance: { absolute: Number.POSITIVE_INFINITY, relative: null, gap: null, comparison: 'direct' as const },
      },
    };
    expect(compareBaseline(report([corruptedExtra]), report([before]))).toEqual(['probe CritChance: non-finite metric value']);
  });
});

it.each([
  ['skill-poe1_bloodshrineuniquetriggeredexplodingtoad', '<Skill><Gem nameSpec="Explosive Toad" level="20"/></Skill>'],
  ['support-poe1-catalog-poe1_supportbrandsupport', '<Skill><Gem nameSpec="Fireball"/><Gem skillId="SupportBrandSupport"/></Skill>'],
  ['support-poe1-catalog-poe1_supporttriggerbowskillonbowattack', '<Skill slot="Body Armour"><Gem nameSpec="Lightning Arrow"/></Skill>'],
  ['unique-poe2-From%20Nothing-Diamond', '<Item>Rarity: UNIQUE\nFrom Nothing\nDiamond\nImplicits: 0</Item>'],
])('rejects the unbound carrier for %s before launching Lua', (id, xml) => {
  expect(() => validateCarrier(id, xml)).toThrow('Malformed probe');
});

it('uses the original PoB1 jewel radii and canonical staff spelling only in carrier text', () => {
  const text = (en: string, b = 'Crimson Jewel') => uniqueText('poe1', {
    en, b, s: b.endsWith('Jewel') ? 'Jewel' : 'Weapon 1', i: [], e: [],
  });
  expect(text('Brute Force Solution')).toContain('Radius: Large\nImplicits:');
  expect(text('Weight of the Empire')).toContain('Radius: Medium\nImplicits:');
  expect(text('Unnatural Instinct')).toContain('Radius: Small\nImplicits:');
  expect(text('Other Jewel')).not.toContain('Radius:');
  expect(text('Duskdawn', 'Maelström Staff')).toContain('\nMaelstrom Staff\n');
});

const impacts = {
  BitterDeadPlayer: 297.546667,
  ElementalSunderingPlayer: 474.411,
  FrostflameNovaPlayer: 81.2,
  RollingSlamPlayer: 59.43631,
  VolatileDeadPlayer: 16.384375,
  FungalTerrainPlayer: 91.882681,
  SandblastPlayer: 28,
};
const impactFilter = '^skill-poe2_(' + Object.keys(impacts).map(id => id.replace(/Player$/, '')).join('|') + ')$';
const poe2 = upstreamPaths('poe2');

it('plans all seven damage phases even without the desktop cache', () => {
  const effects = Object.keys(impacts).map(skillId => ({
    skillId, support: false, name: skillId.replace(/Player$/, '').replace(/([a-z])([A-Z])/g, '$1 $2'),
    weaponTypes: skillId === 'ElementalSunderingPlayer' ? ['Spear']
      : skillId === 'SandblastPlayer' ? ['One Hand Sword', 'Two Hand Sword']
      : skillId === 'RollingSlamPlayer' ? ['One Hand Mace', 'Two Hand Mace'] : [],
  }));
  const weapons = [
    { damage: 260, level: 61, name: 'Giant Maul', oneHand: false, type: 'Two Hand Mace' },
    { damage: 88, level: 61, name: 'Gothic Sword', oneHand: true, type: 'One Hand Sword' },
    { damage: 109, level: 61, name: 'Helix Spear', oneHand: true, type: 'Spear' },
  ];
  const probes = planProbes('poe2', { effects, weapons }, ['skills'], { filter: impactFilter });
  expect(probes).toHaveLength(7);
  for (const probe of probes) {
    const id = probe.expectedSkills![0] as keyof typeof impacts;
    expect(probe.xml).toContain(`<StatSetIndex grantedEffect="${id}" index="2"/>`);
    const build = xmlToBuild(probe.xml!);
    expect(calculateBuild(build).offence.hitDps, id).toBeCloseTo(impacts[id], 2);
    build.skills[0]!.gems[0]!.statSetIndex = 1;
    expect(calculateBuild(build).offence.hitDps, id).toBe(0);
  }
});

it.skipIf(process.env.WEBPOB_LIVE_LUAJIT !== '1' || !existsSync(poe2.cwd))('distinguishes seven zero windups from PASS impacts on desktop and Web', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'webpob-impacts-'));
  try {
    const catalog = await readUpstreamCatalog(poe2, dir);
    const probes = planProbes('poe2', catalog, ['skills'], { filter: impactFilter });
    expect(probes.map(p => p.expectedSkills![0]).sort()).toEqual(Object.keys(impacts).sort());
    const files = probes.flatMap(({ id, xml }) => {
      const windup = xml!.replace('index="2"', 'index="1"');
      const build = xmlToBuild(xml!);
      const saved = importBuildFromCode(encodeBuildToPobCode(build)).build;
      expect(saved.skills[0]!.gems[0]!.statSetIndex).toBe(2);
      expect(calculateBuild(xmlToBuild(windup)).offence.hitDps, id).toBe(0);
      return [{ id, xml: xml! }, { id: id + '-windup', xml: windup },
        { id: id + '-share', xml: buildToPobXml(saved) }];
    });
    const records = new Map((await runChunk(poe2, files, dir)).map(row => [row.id, row]));
    for (const probe of probes) {
      const skillId = probe.expectedSkills![0] as keyof typeof impacts;
      expect(records.get(probe.id + '-windup')).toMatchObject({ ok: true, skillId, statSet: 1, TotalDPS: 0 });
      for (const id of [probe.id, probe.id + '-share']) {
        const row = records.get(id)!;
        expect(row, id).toMatchObject({ ok: true, skillId, statSet: 2, minion: false });
        expect(row.TotalDPS, id).toBeCloseTo(impacts[skillId], 6);
        const xml = files.find(file => file.id === id)!.xml;
        expect(evaluate({ ...probe, id, xml }, records), id).toMatchObject({
          status: 'PASS', web: { TotalDPS: Number(impacts[skillId].toFixed(2)) },
        });
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
