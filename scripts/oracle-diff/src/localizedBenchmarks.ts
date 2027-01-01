import type { OracleBenchmarkCase } from './benchmarks.js';
import { localizedCases } from '../../../packages/calc/src/localizedOracleFixtures.js';

// Upstream does not carry Parry across weapon sets. The post-swap XML applies both effects
// from SkillStatMap.lua. In a storm, the English reference uses the supported nearby-enemy
// resistance line since the upstream parser ignores the conditional ring text.
export const LOCALIZED_ORACLE_BENCHMARKS: OracleBenchmarkCase[] = localizedCases.map(
  ({ id, xml, game, sample }) => ({
    id, xml, game,
    title: sample.title + (id === sample.caseId ? '' : ' ' + id.slice(sample.caseId.length + 1)),
  }),
);

// Each group adds mandatory measurements to the shared localized contract.
export function endgameMetrics(caseId: string): string[] {
  const spirit = ['Spirit', 'SpiritReserved', 'SpiritUnreserved'];
  const elemental = ['FireResist', 'ColdResist', 'LightningResist'];
  switch (caseId) {
    case 'poe1_loc_dominus_cluster_vivinsect': return [...elemental, 'ChaosResist'];
    case 'poe2_loc_tecrod_tribute_augments': return [...spirit, ...elemental, 'BlockChance'];
    case 'poe2_loc_rolling_slam_multihit': return [...spirit, 'FireResist', 'IgniteDPS'];
    default: return [];
  }
}
