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
