import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildProbeXml, compareBaseline, compareShardAgainstBaseline, evaluate, runMatrix, upstreamPaths, type MatrixReport,
} from './matrixScan.js';

const raw = readFileSync(new URL('../../../fixtures/oracle/matrix-baseline.json', import.meta.url), 'utf8');
const baseline: MatrixReport = JSON.parse(raw);
const games = ['poe1', 'poe2'] as const;
const modes = ['skills', 'supports', 'uniques', 'mechanics'] as const;
const statuses = ['PASS', 'GAP', 'MINOR_GAP', 'ZERO_MISMATCH', 'SKIP', 'ERROR'] as const;
const gaps = new Set([null, 'MINOR_GAP', 'ZERO_VS_NONZERO', 'SPEED_GAP', 'DPS_GAP',
  'CRIT_HIT_GAP', 'COST_RESOURCE_GAP', 'DEFENCE_GAP']);
type Probe = MatrixReport['probes'][number];

const skillAndCarrierFixes = [
  'unique-poe1-The%20Light%20of%20Meaning-Prismatic%20Jewel',
  'unique-poe1-Might%20of%20the%20Meek-Crimson%20Jewel',
  'unique-poe1-The%20Perandus%20Pact-Prismatic%20Jewel',
  'unique-poe1-Tempered%20Flesh-Crimson%20Jewel',
  'unique-poe1-Transcendent%20Flesh-Crimson%20Jewel',
  'unique-poe1-Tempered%20Mind-Cobalt%20Jewel',
  'unique-poe1-Transcendent%20Mind-Cobalt%20Jewel',
  'unique-poe1-Unnatural%20Instinct-Viridian%20Jewel',
  'unique-poe1-Brute%20Force%20Solution-Cobalt%20Jewel',
  'unique-poe1-Careful%20Planning-Viridian%20Jewel',
  'unique-poe1-Efficient%20Training-Crimson%20Jewel',
  'unique-poe1-Fluid%20Motion-Viridian%20Jewel',
  'unique-poe1-Brutal%20Restraint-Timeless%20Jewel',
  'unique-poe1-Elegant%20Hubris-Timeless%20Jewel',
  'unique-poe1-Lethal%20Pride-Timeless%20Jewel',
  'unique-poe1-Duskdawn-Maelstr%C3%B6m%20Staff',
  'unique-poe1-Replica%20Duskdawn-Maelstr%C3%B6m%20Staff',
  'skill-poe1_banealtx', 'skill-poe1_frostbombalty', 'skill-poe1_wintertidebrand', 'skill-poe1_icetrap',
  'skill-poe1_summoncarriongolem', 'skill-poe1_triggersummonedancestorahuana', 'skill-poe1_frozensweep', 'support-poe1-catalog-poe1_generalscrysupport',
  'skill-poe2_blackpowderblitzreservation', 'skill-poe2_summonspectre',
];

describe('versioned Oracle matrix', () => {
  it('keeps the full catalog and the corrected skill and parent probes passing', () => {
    expect(baseline.probes).toHaveLength(4347);
    const digest = (rows: Probe[]) => createHash('sha256').update(rows.map(r => r.id).sort().join('\n')).digest('hex');
    expect(digest(baseline.probes)).toBe('2981537e2b15390034f8c71f7ec6de39e4d258c8f005ae8642610956b4818843');
    expect(baseline.probes.filter(r => r.status === 'ERROR')).toEqual([]);
    const skipped = baseline.probes.filter(r => r.status === 'SKIP');
    expect(skipped.length).toBeLessThanOrEqual(427);
    expect(digest(skipped)).toBe('f31e773c1524c2d3f756a5bc64af0f98ca3f222b58cf7f79dd183e8c945300ca');
    for (const id of skillAndCarrierFixes) {
      expect(baseline.probes.find(p => p.id === id)?.status, id).toBe('PASS');
    }
  });

  it('pins both checkouts, trees and worker data without private paths, tokens or diagnostics', () => {
    expect(Object.keys(baseline).sort()).toEqual(['capabilities', 'probes', 'revisions', 'treeVersions', 'version']);
    expect(baseline.version).toBe(2);
    expect(baseline.treeVersions).toEqual({ poe1: '3_30', poe2: '1_0' });
    expect(Object.keys(baseline.revisions).sort()).toEqual(games);
    for (const game of games) expect(baseline.revisions[game]).toMatch(/^[a-f0-9]{40}$/);
    const files = games.flatMap(game => ['bases', 'classes', 'gems', 'passive-mods', 'stat-matcher',
      `tree-${baseline.treeVersions[game]}`, 'uniques'].map(name => `${game}-${name}.json`));
    files.push('poe1-clusters.json', 'poe2-runes.json', 'poe2-spectres.json', 'poe2-passive-mods-1_0.json');
    for (const file of ['i18n-item-templates.json', 'poe2-constants.json', 'poe1-constants.json']) {
      if (existsSync(new URL(`../../../apps/web/public/data/${file}`, import.meta.url))) files.push(file);
    }
    expect(baseline.capabilities).toEqual(files.sort());
    // The compact schema permits no paths, URLs, email addresses or free-form error messages.
    const privateData = /[/\\@]|[.]local\b|\b[a-f\d]{32}\b|gh[pousr]_|github_pat_|AKIA[A-Z0-9]{16}|BEGIN\s+[^\n]*PRIVATE\s+KEY/i;
    expect(privateData.test(raw)).toBe(false);
  });

  it('checks every probe, including status consistency and per-metric error magnitudes', () => {
    const ids = new Set<string>();
    for (const probe of baseline.probes) {
      const { id, game, mode, status, metrics, maxRelErrPct } = probe;
      const keys = 'game,id,maxRelErrPct,metrics,mode,' + (status === 'ERROR' ? 'reasonCode,' : '') + 'status';
      if (status === 'ERROR' && !/^LUA_(TRIGGER_CHANCE|PARENT_SKILL|MAIN_SKILL|MIRAGE_SOURCE|TRIGGER_SOURCE|ABYSS_HEADER|PASSIVE_SPEC)$/.test(probe.reasonCode ?? '')) {
        throw new Error(`Unexpected failure reason on ${id}`);
      }
      if (Object.keys(probe).sort().join() !== keys ||
          !games.includes(game) || !modes.includes(mode) || !statuses.includes(status) ||
          !id.startsWith(`${mode.slice(0, -1)}-${game}`) || ids.has(id) || !/^[\w%'.!~()*-]+$/.test(id)) {
        throw new Error(`Invalid or duplicate matrix probe ${id}`);
      }
      ids.add(id);
      const values = Object.values(metrics);
      const unavailable = status === 'SKIP' || status === 'ERROR';
      if (Array.isArray(metrics) || unavailable !== (values.length === 0) ||
          maxRelErrPct !== 100 * Math.max(0, ...values.map(metric => metric.relative ?? 0))) {
        throw new Error(`Invalid metric coverage or maxRelErrPct for ${id}`);
      }
      for (const [name, metric] of Object.entries(metrics)) {
        const { gap, relative, absolute, comparison } = metric;
        if (Object.keys(metric).sort().join() !== 'absolute,comparison,gap,relative' ||
            !/^[A-Za-z]+$/.test(name) || !gaps.has(gap) || !['direct', 'support-factor'].includes(comparison) ||
            !Number.isFinite(absolute) || absolute < 0 || (relative !== null && (!Number.isFinite(relative) || relative < 0))) {
          throw new Error(`Invalid ${name} in ${id}`);
        }
      }
      if (unavailable) continue;
      const expected = values.some(m => m.gap === 'ZERO_VS_NONZERO') ? 'ZERO_MISMATCH' :
        values.some(m => m.gap && m.gap !== 'MINOR_GAP') ? 'GAP' : values.some(m => m.gap) ? 'MINOR_GAP' : 'PASS';
      if (status !== expected) throw new Error(`${id}: expected ${expected}, got ${status}`);
    }
  });

  it('accounts for every status in each complete game cohort', () => {
    const counts = games.flatMap(game => modes.map(mode => {
      const rows = baseline.probes.filter(p => p.game === game && p.mode === mode);
      return [game, mode, ...statuses.map(status => rows.filter(p => p.status === status).length)];
    }));
    // PASS, GAP, MINOR_GAP, ZERO_MISMATCH, SKIP, ERROR
    expect(counts).toEqual([
      ['poe1', 'skills', 582, 54, 1, 11, 178, 0],
      ['poe1', 'supports', 289, 14, 0, 2, 1, 0],
      ['poe1', 'uniques', 1246, 46, 0, 12, 0, 0],
      ['poe1', 'mechanics', 14, 0, 0, 0, 0, 0],
      ['poe2', 'skills', 412, 7, 0, 2, 197, 0],
      ['poe2', 'supports', 703, 4, 1, 0, 51, 0],
      ['poe2', 'uniques', 507, 2, 0, 0, 0, 0],
      ['poe2', 'mechanics', 11, 0, 0, 0, 0, 0],
    ]);
  });
});

describe('shard regression gate', () => {
  const pass = baseline.probes.find(p => p.game === 'poe1' && p.status === 'PASS')!;
  const shard = (...probes: Probe[]) => ({ ...baseline, probes });
  const check = (...probes: Probe[]) => compareShardAgainstBaseline(shard(...probes), baseline);

  it('requires unique, nonempty, known IDs while allowing a strict subset', () => {
    expect(check(pass)).toEqual([]);
    expect(check()).not.toEqual([]);
    expect(check(pass, pass).join()).toMatch(/duplicate/);
    expect(check({ ...pass, game: 'poe2' }).join()).toMatch(/game or mode changed/);
    expect(check({ ...pass, id: 'unknown' }).join()).toMatch(/missing from full baseline/);
    expect(compareBaseline(shard(pass), baseline).join()).toMatch(/disappeared/);
  });

  it.each(statuses.slice(1))('rejects PASS becoming %s even with unchanged metrics', status => {
    expect(check({ ...pass, status }).join()).toContain(status);
  });

  it.each(['GAP', 'MINOR_GAP'] as const)('limits %s widening to 0.25 percentage points', status => {
    const gap = baseline.probes.find(p => p.status === status)!;
    expect(check({ ...gap, maxRelErrPct: gap.maxRelErrPct + 0.25 })).toEqual([]);
    expect(check({ ...gap, maxRelErrPct: gap.maxRelErrPct + 0.251 }).join()).toContain('maxRelErrPct');
    expect(check({ ...gap, status: 'ZERO_MISMATCH' }).join()).toContain('ZERO_MISMATCH');
    expect(check({ ...gap, status: 'ERROR' }).join()).toContain('ERROR');
  });

  it('requires the current version-specific passive table even during upstream revision drift', () => {
    const current = shard(baseline.probes.find(p => p.game === 'poe2' && p.status === 'PASS')!);
    current.capabilities = current.capabilities.filter(file => file !== 'poe2-passive-mods-1_0.json');
    expect(compareShardAgainstBaseline(current, baseline, { allowRevisionDrift: true })).toEqual([
      'poe2: missing data capability poe2-passive-mods-1_0.json',
    ]);
  });

  it('keeps tree versions locked when upstream revision drift is allowed', () => {
    const changed = { ...shard(pass), treeVersions: { ...baseline.treeVersions } };
    Object.assign(changed.treeVersions, { poe1: '3_29' });
    expect(compareShardAgainstBaseline(changed, baseline, { allowRevisionDrift: true }).join()).toMatch(/tree version/);
  });

  it('locks only evaluated revisions and keeps the ratchet enabled during explicit drift', () => {
    const current = { ...shard(pass), revisions: { ...baseline.revisions, poe2: 'different' } };
    expect(compareShardAgainstBaseline(current, baseline)).toEqual([]);
    current.revisions.poe1 = 'different';
    expect(compareBaseline(current, shard(pass)).join()).toContain('poe1: revision mismatch');
    expect(compareShardAgainstBaseline(current, baseline).join()).toContain('poe1: revision mismatch');
    expect(compareShardAgainstBaseline(current, baseline, { allowRevisionDrift: true })).toEqual([]);
    current.probes = [{ ...pass, status: 'GAP' }];
    expect(compareShardAgainstBaseline(current, baseline, { allowRevisionDrift: true }).join()).toContain('GAP');
  });
});

const hasOracle = process.env.WEBPOB_LIVE_LUAJIT === '1' && games.every(game => {
  const { cwd, executable } = upstreamPaths(game);
  return existsSync(cwd) && spawnSync(executable, ['-v']).status === 0;
});

it.runIf(hasOracle)('ratchets both live LuaJIT catalogs against the pinned baseline', async () => {
  const ids = [
    'unique-poe2-Stone%20of%20Lazhwar-Lapis%20Amulet',
    'skill-poe1_bloodshrineuniquetriggeredexplodingtoad', 'unique-poe2-From%20Nothing-Diamond',
    'skill-poe1_raisespectre', 'skill-poe1_summonreaper', 'support-poe2-catalog-poe2_commandmentsupport',
    'support-poe2-catalog-poe2_brutusbrainsupport', 'unique-poe1-Festering%20Vengeance-Murderous%20Eye%20Jewel',
    ...skillAndCarrierFixes, 'skill-poe2_blinkreservation',
    'support-poe1-catalog-poe1_supportbrandsupport', 'support-poe1-catalog-poe1_supporttriggerbowskillonbowattack',
    'skill-poe1_fireball', 'support-poe1-fasterattacks', 'unique-poe1-Astramentis-Onyx%20Amulet',
    'skill-poe2_fireball', 'support-poe2-rapidcastingi', 'unique-poe2-Goldrim-Felt%20Cap',
    'skill-poe1_animateweaponaltx', 'skill-poe1_manifestdancingdervishes', 'skill-poe1_vaalflickerstrike',
    'unique-poe1-Wings%20of%20Entropy-Ezomyte%20Axe', 'skill-poe2_chargedstaff', 'skill-poe2_galvanicfield',
    'skill-poe1_absolution', 'skill-poe2_bonestorm',
    'mechanic-poe1-cyclone', 'mechanic-poe2_weapon_set2_passives_swap',
    'skill-poe2_arcticarmour', 'skill-poe2_apocalypsecoldplayer', 'support-poe2-catalog-poe2_claritysupport',
    'support-poe1-catalog-poe1_supportdivineblessing', 'support-poe2-catalog-poe2_hardytotemssupport',
    'mechanic-poe2_keystone_giants_blood_2h_shield', 'mechanic-poe2-cast-on-crit-spirit',
    'support-poe2-catalog-poe2_curseeffectsupport', 'support-poe1-catalog-poe1_supportbloodsoakedbanner',
    'support-poe2-catalog-poe2_flukesupport', 'support-poe2-catalog-poe2_decayinghexsupport',
  ];
  const { baseline: shard, report } = await runMatrix({
    game: 'both', mode: 'all', concurrency: 2, filter: `/^(?:${ids.join('|')})$/`,
  });
  expect(shard.probes.map(p => p.id).sort()).toEqual(ids.sort());
  expect(shard.capabilities).toEqual(baseline.capabilities);
  const lookup = (id: string) => report.results.find(row => row.id === id)!;
  for (const id of skillAndCarrierFixes) expect(lookup(id).status, id).toBe('PASS');
  expect(lookup('skill-poe1_banealtx').web?.CombinedDPS).toBeCloseTo(1179.71);
  expect(lookup('skill-poe1_frostbombalty').web?.AverageDamage).toBeCloseTo(4021.35);
  expect(lookup('skill-poe1_frozensweep').oracle?.skillId).toBe('FrozenSweep');
  expect(lookup('skill-poe2_summonspectre').web?.SpiritReserved).toBe(50);
  expect(lookup('skill-poe2_blackpowderblitzreservation').web?.IgniteDPS).toBeCloseTo(56.6, 0);
  expect(lookup('skill-poe2_blinkreservation').activation?.differences).toContainEqual(
    expect.objectContaining({ metric: 'Speed' }));
  expect(lookup('skill-poe1_bloodshrineuniquetriggeredexplodingtoad').oracle).toMatchObject({
    triggerChance: 25, SkillTriggerRate: expect.closeTo(4 / 3, 6), TotalDPS: 0,
  });
  const stone = lookup('unique-poe2-Stone%20of%20Lazhwar-Lapis%20Amulet');
  expect(stone.oracle).toMatchObject({ Armour: 145, BlockChance: 26 });
  expect(stone.web?.Armour).toBe(145);
  expect(stone.carrier?.status).toBe('PASS');
  const remote = lookup('unique-poe2-From%20Nothing-Diamond');
  expect(remote.oracle?.remote).toBe(2);
  expect(remote.carrier?.oracle?.remote).toBe(0);
  for (const suffix of ['commandmentsupport', 'brutusbrainsupport']) {
    const row = lookup('support-poe2-catalog-poe2_' + suffix);
    expect(row.oracle).toMatchObject({ minion: true, TotalDPS: 0 });
    expect(row.baseline?.oracle.TotalDPS).toBeGreaterThan(0);
    expect(row.baseline?.web.TotalDPS).toBeGreaterThan(0);
  }
  for (const suffix of ['supportbrandsupport', 'supporttriggerbowskillonbowattack']) {
    const parent = lookup('support-poe1-catalog-poe1_' + suffix);
    expect(parent.oracle?.SkillTriggerRate).toBeGreaterThan(0);
    expect(parent.oracle?.supports?.map(id => id.toLowerCase())).toContain(suffix);
    expect(parent.oracle?.ok, parent.reason).toBe(true);
    expect(parent.webSkill).toBeTruthy();
  }
  for (const id of ['skill-poe1_animateweaponaltx', 'skill-poe1_manifestdancingdervishes', 'skill-poe1_vaalflickerstrike']) {
    const row = lookup(id);
    expect(row.oracle?.TotalDPS).toBeGreaterThan(0);
    expect(row.web?.TotalDPS).toBeGreaterThan(0);
    expect(row.status).toBe('PASS');
  }
  expect(lookup('unique-poe1-Wings%20of%20Entropy-Ezomyte%20Axe').web?.BlockChance).toBe(30);
  for (const id of ['skill-poe2_chargedstaff', 'skill-poe2_galvanicfield']) {
    const row = lookup(id);
    expect(row.status).toBe('PASS');
    expect(row.oracle?.Speed).toBeGreaterThan(0);
    expect(row.web?.Speed).toBeCloseTo(row.oracle!.Speed!, 2);
    expect(row.web?.AverageHit).toBe(0);
    expect(row.differences).toContainEqual(expect.objectContaining({ metric: 'AverageHit', oracle: 0, web: 0 }));
  }
  // Matching idle zeros are insufficient evidence of a successful cast.
  const buff = lookup('skill-poe2_galvanicfield');
  const effect = { name: buff.webSkill!, skillId: buff.oracle!.skillId!, support: false, level: 20,
    gemId: 'Metadata/Items/Gems/SkillGemGalvanicField', variantId: 'GalvanicField', weaponTypes: [] };
  const xml = buildProbeXml('poe2', [{ gems: [{ effect, name: effect.name }] }], {});
  const probe = { id: buff.id, game: buff.game, mode: buff.mode, pattern: buff.pattern, name: buff.name,
    buffCast: true, expectedWebSkill: effect.name, xml };
  const idle = evaluate(probe, new Map([[buff.id, { ...buff.oracle!, Speed: 0 }]]));
  expect(idle.status).toBe('ORACLE_SKIPPED');
  const wrong = evaluate({ ...probe, expectedWebSkill: 'Spark' }, new Map([[buff.id, buff.oracle!]]));
  expect(wrong.status).toBe('ORACLE_SKIPPED');
  const armour = lookup('skill-poe2_arcticarmour');
  expect(armour.oracle?.AverageHit).toBeGreaterThan(0);
  expect(armour.web).toMatchObject({ Spirit: 350, SpiritReserved: 30, SpiritUnreserved: 320 });
  const clarity = lookup('support-poe2-catalog-poe2_claritysupport');
  expect(clarity.baseline?.web.SpiritReserved).toBe(30);
  expect(clarity.differences).toContainEqual(expect.objectContaining({
    metric: 'SpiritReserved', comparison: 'support-factor', oracle: 4 / 3, web: 4 / 3,
  }));
  const heightened = lookup('support-poe2-catalog-poe2_curseeffectsupport');
  expect(heightened.baseline?.web.SpiritReserved).toBe(60);
  expect(heightened.web?.SpiritReserved).toBe(84);
  expect(heightened.differences).toContainEqual(expect.objectContaining({
    metric: 'SpiritReserved', comparison: 'support-factor', oracle: 1.4, web: 1.4,
  }));
  const hailstorm = lookup('skill-poe2_apocalypsecoldplayer');
  expect(hailstorm.oracle?.skillId).toBe('ApocalypseColdPlayer');
  expect(hailstorm.webSkill).toBe('Apocalypse');
  expect(hailstorm.web?.AverageHit).toBeCloseTo(89.6);
  const hex = lookup('support-poe2-catalog-poe2_decayinghexsupport');
  expect(hex.baseline?.web.FullDPS).toBeGreaterThan(0);
  expect(hex.web!.ManaCost).toBeGreaterThan(hex.baseline!.web.ManaCost!);
  const cry = lookup('support-poe2-catalog-poe2_flukesupport');
  expect(cry.oracle?.skillId).toBe('EarthquakePlayer');
  expect(cry.oracle?.links).toContainEqual({ skill: 'AncestralCryPlayer', support: 'SupportFlukePlayer' });
  expect(cry.baseline?.web.TotalDPS).toBeGreaterThan(0);
  const banner = lookup('support-poe1-catalog-poe1_supportbloodsoakedbanner');
  expect(banner.oracle?.links).toContainEqual({ skill: 'DefianceBanner', support: 'SupportBloodsoakedBanner' });
  expect(banner.differences).toContainEqual(expect.objectContaining({
    metric: 'ManaUnreserved', comparison: 'support-factor', oracle: 1, web: 1,
  }));
  const blessing = lookup('support-poe1-catalog-poe1_supportdivineblessing');
  expect(blessing.oracle?.links).toContainEqual({ skill: 'Anger', support: 'SupportDivineBlessing' });
  expect(blessing.web!.ManaUnreserved).toBe(2 * blessing.baseline!.web.ManaUnreserved!);
  expect(blessing.web!.AverageHit).toBeGreaterThan(blessing.baseline!.web.AverageHit!);
  const bolt = lookup('support-poe2-catalog-poe2_hardytotemssupport');
  expect(bolt.oracle?.skillId).toBe('ArtilleryBallistaProjectilePlayer');
  expect(bolt.baseline?.web.TotalDPS).toBeGreaterThan(0);
  expect(lookup('mechanic-poe2_keystone_giants_blood_2h_shield').web).toMatchObject({ Armour: 192, BlockChance: 26 });
  const coc = lookup('mechanic-poe2-cast-on-crit-spirit');
  expect(coc.web?.Speed).toBeCloseTo(coc.oracle!.Speed!, 12);
  expect(coc.web?.IgniteDPS).toBeCloseTo(coc.oracle!.IgniteDPS!, 12);
  expect(compareShardAgainstBaseline(shard, baseline)).toEqual([]);
}, 120_000);
