import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import { buildToPobXml, encodeBuildToPobCode, importBuildFromCode, xmlToBuild } from '@webpob/codec';
import { locales, localizedCases, pasteBuild, registerLocalizedItems } from '../../../packages/calc/src/localizedOracleFixtures.js';
import { registerOracleData } from '../../../packages/calc/src/oracleTestFixtures.js';
import { runChunk, upstreamPaths } from './matrixScan.js';

beforeAll(registerOracleData);
beforeAll(registerLocalizedItems);

const effects: Record<string, string> = {
  poe1_loc_weapon_trigger_rotation_swap: 'Spark',
  poe1_loc_spider_squire_set: 'RaiseSpiders',
  poe1_loc_spider_squire_set_fangSwap: 'RaiseSpiders',
  poe1_loc_dominus_cluster_vivinsect: 'Arc',
  poe2_loc_tecrod_tribute_augments: 'BoneCagePlayer',
  poe2_loc_rolling_slam_multihit: 'RollingSlamPlayer',
};
const supports = ['SupportGreaterMultistrike', 'SupportMinionDamage', 'SupportPredator',
  'SupportWitheringTouch', 'SupportUnboundAilments', 'SupportDamageOnFullLife'];

for (const game of ['poe1', 'poe2'] as const) {
  const upstream = upstreamPaths(game);
  it.skipIf(process.env.WEBPOB_LIVE_LUAJIT !== '1' || !existsSync(upstream.cwd))(game + ' replays XML and compressed loadouts with the same desktop action', async () => {
    const entries = localizedCases.filter(c => c.game === game &&
      (effects[c.id] || (effects[c.sample.caseId] && effects[c.sample.caseId] !== 'RaiseSpiders')));
    expect(entries).toHaveLength(game === 'poe1' ? 8 : 16);
    const files = entries.flatMap(entry => {
      const source = xmlToBuild(entry.xml);
      const builds = [source, ...locales.map(locale => pasteBuild(entry, locale))];
      return [source, ...builds.map(build => importBuildFromCode(encodeBuildToPobCode(build)).build)]
        .map((build, index) => ({ id: entry.id + '-' + index, xml: buildToPobXml(build), entry }));
    });
    const dir = await mkdtemp(path.join(tmpdir(), 'webpob-replay-'));
    try {
      const records = await runChunk(upstream, files, dir);
      expect(records).toHaveLength(files.length);
      for (const [index, row] of records.entries()) {
        const { id, entry } = files[index]!;
        const { expected, swap, statSet } = entry.step;
        const skillId = effects[entry.id] ?? effects[entry.sample.caseId];
        const spider = skillId === 'RaiseSpiders';
        expect(row, id).toMatchObject({ id, ok: true, skillId, minion: spider, weaponSet: swap ? 2 : 1 });
        expect(row.supports, id).toEqual(spider && !swap ? supports : []);
        if (spider) expect(row.action, id).toBe('SummonedSpiderViperStrike');
        if (statSet) expect(row, id).toMatchObject({ statSet, showAverage: true });
        for (const field of ['TotalDPS', 'CombinedDPS', 'FullDPS', 'TotalPoisonDPS', 'SkillTriggerRate',
          'AverageDamage', 'IgniteDPS', 'Life', 'Mana', 'LifeCost', 'ManaCost', 'LifeRegen', 'FireResist',
          'ChaosResist', 'EnergyShield', 'Spirit', 'SpiritReserved', 'SpiritUnreserved', 'BlockChance'] as const) {
          const value = expected[field];
          if (value === undefined) continue;
          // The batch API omits absent damage components, as in run_oracle.lua.
          const actual = row[field] ?? 0;
          expect(actual, id + ' ' + field).toBe(value);
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 90_000);
}
