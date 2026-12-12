/** Compatibility exports for Tattoo/Runegraft and PoE 2 rune domains. */
export { evaluateTattoosAndRunegrafts } from './poe1/tattooAndRunegraftRuntime.js';
export type {
  TattooTribeCounts,
  TattooAndRunegraftResult,
  EvaluateTattoosAndRunegraftsOptions,
} from './poe1/tattooAndRunegraftRuntime.js';
export {
  POE2_RUNE_CATALOG,
  hasBakedRuneImplicits,
  extractRawRuneNames,
  classifyPoe2RuneSlotCategory,
  resolvePoe2ItemLocalRuneLines,
  evaluatePoe2UnbakedSocketedRunes,
} from './poe2/poe2RuneRuntime.js';
export type {
  Poe2RuneSlotCategory,
  Poe2RuneEntry,
  Poe2RuneDef,
  Poe2RunesLookup,
  Poe2UnbakedRuneItemDetail,
  Poe2UnbakedRunesResult,
  EvaluatePoe2UnbakedRunesOptions,
} from './poe2/poe2RuneRuntime.js';
