/** Compatibility exports for the decomposed runtime domains. */
export {
  CLUSTER_NODE_SIGNAL_BIT,
  POE1_EXPANSION_SOCKETS,
  POE1_CLUSTER_NOTABLE_SORT_ORDER,
  decodeClusterNodeId,
  encodeClusterNodeId,
  scaleClusterGrantLine,
  getClusterTemplateLayout,
  isClusterJewelItem,
  createTreeClusterNotableLookup,
  evaluateAllocatedClusterJewels,
  buildClusterSubgraphAdjacency,
} from './poe1/clusterJewelGraph.js';
export type {
  ClusterJewelSize,
  ClusterJewelSizeIndex,
  DecodedClusterNodeId,
  ExpansionSocketInfo,
  ClusterTemplateLayout,
  SocketedClusterJewel,
  ClusterNotableLookupFn,
  EvaluatedClusterJewelEntry,
  ClusterJewelEvaluationResult,
} from './poe1/clusterJewelGraph.js';
export { applyPoolZeroingAndKeystoneRules } from './reservationAndPoolKeystones.js';
export type {
  PoolZeroingAndKeystoneContext,
  PoolZeroingAndKeystoneResult,
} from './reservationAndPoolKeystones.js';
export {
  WATCHERS_EYE_AURAS,
  parseWatchersEyeCondition,
  parseWatchersEyeEffectLine,
} from './auraAndBuffRuntime.js';
export type {
  AuraReservationEntry,
  EvaluatedAuraEntry,
  WatchersEyeEvaluatedLine,
  AuraAndWatchersEyeContext,
  AuraAndWatchersEyeResult,
} from './auraAndBuffRuntime.js';
export { evaluateAurasAndWatchersEye } from './reservationRuntime.js';
