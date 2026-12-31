/** PoE 1 Tattoo and Runegraft passive overrides and tribe scaling. */
import { ModFlag, type Build, type Item, type Mod, type PassiveTreeData } from '@webpob/core';
import { getJewelRadiusPx, resolveActiveSocketedJewels } from '../jewelAndTreeSetup.js';
import type { ModDB } from '../modDb.js';
import { scaleParsedMods } from '../equipmentAndFlasks.js';
import { parseModLines } from '../modParser.js';
import {
  getAllocatedNodesInRadius,
  mkMod,
  resolveRadiusLabelFromItem,
  stripPobTags,
} from '../timelessRuntimeHelpers.js';
import { canonicalCapitalize } from '../timelessTreeRuntime.js';
import { hydratePoe1NodeOverrides } from './tattooPassivesData.js';
const TRIBE_MULTIPLIERS = {
  Arohongui: 'ArohonguiTattoo', Hinekora: 'HinekoraTattoo', Kitava: 'KitavaTattoo',
  Ngamahu: 'NgamahuTattoo', Ramako: 'RamakoTattoo', Rongokurai: 'RongokuraiTattoo',
  Tasalio: 'TasalioTattoo', Tawhoa: 'TawhoaTattoo', Tukohama: 'TukohamaTattoo', Valako: 'ValakoTattoo',
} as const;

export function applyPoe1TribeTattooMultipliers(
  db: ModDB, byTribe: Readonly<Record<string, number>> | undefined,
): void {
  for (const [tribe, multiplier] of Object.entries(TRIBE_MULTIPLIERS)) {
    db.setMultiplier(multiplier, byTribe?.[tribe] ?? 0);
  }
}

const KNOWN_KARUI_TRIBES: readonly string[] = [
  ...Object.keys(TRIBE_MULTIPLIERS),
  'Makanui',
  'Maata',
  'Tuahu',
];

export interface TattooTribeCounts {
  totalTattoos: number;
  byTribe: Record<string, number>;
  runegraftCount: number;
}

export interface TattooAndRunegraftResult {
  /** Retained for callers sharing the Timeless result shape. Tattoo effects live in addedMods. */
  addedStatLines: Array<{ source: string; lines: string[] }>;
  /** Direct Mod objects for translated Runegraft / Tattoo modifiers. */
  addedMods: Mod[];
  /** Total `+N to Level of all non-Exceptional Support Gems` from Runegraft of Gemcraft. */
  nonExceptionalSupportLevelBonus: number;
  /** Allocated Tattoo counts (total and by tribe) + Runegraft count. */
  counts: TattooTribeCounts;
  /** Allocated Tattoo node IDs boosted by Warrior's Tale. */
  warriorsTaleAffectedNodeIds: Set<number>;
}

export interface EvaluateTattoosAndRunegraftsOptions {
  /** Pre-resolved active socketed jewels (if omitted, resolves from `build.tree.socketedJewels`). */
  socketedJewels?: ReadonlyArray<{ nodeId: number; jewel: Item }>;
  /**
   * When true, skips emitting Runegraft `addedMods` for lines that `parseModLines`
   * already covers natively (e.g. `40% increased Global Defences`, `15% increased Mana Reservation Efficiency`),
   * preventing double-counting if the caller already ran `parseModLines` on `nodeOverrides`.
   * Defaults to `false`.
   */
  skipNativelyParsedRunegraftStats?: boolean;
  /** Nodes whose original overrides are suppressed by Timeless conquest. */
  suppressedNodeIds?: ReadonlySet<number>;
}

function isRunegraftOverride(override: { name?: string; stats: string[] }): boolean {
  return /\brunegraft\b/i.test(override.name ?? '');
}

function isTattooOverride(override: { name?: string; stats: string[] }): boolean {
  if (isRunegraftOverride(override)) return false;
  return /\btattoo\b/i.test(override.name ?? '');
}

function extractTattooTribe(name?: string): string | null {
  if (!name) return null;
  const lower = name.toLowerCase();
  for (const tribe of KNOWN_KARUI_TRIBES) {
    if (new RegExp(`\\b${tribe.toLowerCase()}\\b`).test(lower)) {
      return tribe;
    }
  }
  return null;
}

function isPerAllocatedTattooLine(line: string): boolean {
  return /\bper\s+Allocated\s+(?:(?:[A-Za-z]+\s+)?Tattoo|Journey\s+Tattoo\s+of\s+.+)$/i.test(line);
}

/**
 * Evaluates PoE 1 Tattoos (`Warrior's Tale` radius doubling, tribe counts & Journey Tattoos)
 * and Runegrafts (`Runegraft of the Fortress`, `Runegraft of Treachery`, `Runegraft of Gemcraft`,
 * plus any Global Defences / Reservation Efficiency lines inside `nodeOverrides`).
 */
export function evaluateTattoosAndRunegrafts(
  build: Build,
  tree: PassiveTreeData,
  activeTreeNodes: Set<number>,
  options?: EvaluateTattoosAndRunegraftsOptions,
): TattooAndRunegraftResult {
  const addedStatLines: Array<{ source: string; lines: string[] }> = [];
  const addedMods: Mod[] = [];
  const warriorsTaleAffectedNodeIds = new Set<number>();
  const byTribe: Record<string, number> = {};
  let totalTattoos = 0;
  let runegraftCount = 0;
  let nonExceptionalSupportLevelBonus = 0;

  const nodeOverrides = hydratePoe1NodeOverrides(build.tree.nodeOverrides);
  const skipNative = Boolean(options?.skipNativelyParsedRunegraftStats);

  // 1. Count all allocated Tattoos by Karui tribe and Runegrafts
  for (const nodeId of activeTreeNodes) {
    if (options?.suppressedNodeIds?.has(nodeId)) continue;
    const override = nodeOverrides[nodeId];
    if (!override) continue;
    if (isRunegraftOverride(override)) {
      runegraftCount++;
      continue;
    }
    if (isTattooOverride(override)) {
      totalTattoos++;
      const tribe = extractTattooTribe(override.name);
      if (tribe) {
        byTribe[tribe] = (byTribe[tribe] ?? 0) + 1;
      }
    }
  }

  // 2. Detect Warrior's Tale Crimson Jewel(s) & compute per-node Tattoo effect boost %
  const socketedJewels =
    options?.socketedJewels ?? resolveActiveSocketedJewels(build, tree, activeTreeNodes);

  const warriorsTaleBoostPctByNode = new Map<number, { pct: number; jewelNodeId: number }>();

  for (const { nodeId: jewelNodeId, jewel } of socketedJewels) {
    const socketNode = tree.nodes[jewelNodeId];
    if (!socketNode) continue;

    const cleanLines = [...jewel.implicits, ...jewel.explicits].map(stripPobTags);
    let tattooEffectPct = 0;
    for (const line of cleanLines) {
      const m = line.match(
        /^(\d+)% increased effect of Tattoo(?: Passive Skill)?s in Radius$/i,
      );
      if (m) {
        tattooEffectPct += Number(m[1]);
      }
    }
    if (tattooEffectPct === 0 && jewel.name.trim().toLowerCase() === "warrior's tale") {
      tattooEffectPct = 100;
    }
    if (tattooEffectPct <= 0) continue;

    const radiusLabel = resolveRadiusLabelFromItem(jewel, 'Medium');
    const radiusPx = getJewelRadiusPx(radiusLabel, tree.game, tree.version);
    const inRadius = getAllocatedNodesInRadius(
      socketNode,
      tree,
      activeTreeNodes,
      radiusPx,
      true,
    );

    for (const node of inRadius) {
      if (options?.suppressedNodeIds?.has(node.id)) continue;
      const override = nodeOverrides[node.id];
      if (!override || !isTattooOverride(override)) continue;
      const prev = warriorsTaleBoostPctByNode.get(node.id);
      warriorsTaleBoostPctByNode.set(node.id, {
        pct: (prev?.pct ?? 0) + tattooEffectPct,
        jewelNodeId,
      });
      warriorsTaleAffectedNodeIds.add(node.id);
    }
  }

  // Emit 1x (or N%) delta copies for Warrior's Tale affected Tattoo nodes
  for (const [nodeId, { pct, jewelNodeId }] of warriorsTaleBoostPctByNode.entries()) {
    const override = nodeOverrides[nodeId];
    if (!override) continue;
    const mult = 1 + pct / 100;
    const source = `Warrior's Tale (${jewelNodeId}): ${override.name ?? `Tattoo ${nodeId}`}`;
    const lines = override.stats.map(stripPobTags).filter(line => line && !isPerAllocatedTattooLine(line));
    const unit = parseModLines(lines, source, { game: 'poe1' });
    addedMods.push(...scaleParsedMods(unit, mult, 'delta').map(mod => ({ ...mod, sourceNodeId: nodeId })));
  }

  // 3. Journey Tattoos (`per Allocated Journey Tattoo of <Name>` / `per Allocated <Tribe> Tattoo` / `per Allocated Tattoo`)
  //    & Runegrafts (`Runegraft of the Fortress`, `Treachery`, `Gemcraft`, etc.)
  const byJourneyName: Record<string, number> = {};
  for (const nodeId of activeTreeNodes) {
    if (options?.suppressedNodeIds?.has(nodeId)) continue;
    const ov = nodeOverrides[nodeId];
    if (!ov?.name) continue;
    const normName = ov.name.trim().toLowerCase();
    if (normName.startsWith('journey tattoo of ')) {
      byJourneyName[normName] = (byJourneyName[normName] ?? 0) + 1;
    }
  }

  for (const nodeId of activeTreeNodes) {
    if (options?.suppressedNodeIds?.has(nodeId)) continue;
    const override = nodeOverrides[nodeId];
    if (!override) continue;
    const src = `Override (${nodeId}): ${override.name ?? `Node ${nodeId}`}`;
    const isRunegraft = isRunegraftOverride(override);

    for (const rawLine of override.stats) {
      const line = stripPobTags(rawLine);
      if (!line) continue;

      // 3a. Journey Tattoo `per Allocated Journey Tattoo of <X>` and `per Allocated (<Tribe> )?Tattoo` lines
      const mNamedJourney = line.match(
        /^(.+?)\s+per\s+Allocated\s+(Journey\s+Tattoo\s+of\s+.+)$/i,
      );
      if (mNamedJourney) {
        const baseClause = mNamedJourney[1]!.trim();
        const targetName = mNamedJourney[2]!.trim();
        const count = byJourneyName[targetName.toLowerCase()] ?? 0;
        if (count > 0) {
          const wtBoostPct = warriorsTaleBoostPctByNode.get(nodeId)?.pct ?? 0;
          const totalScale = count * (1 + wtBoostPct / 100);
          const unit = parseModLines([baseClause], `${src} (${count} ${targetName})`, { game: 'poe1' });
          addedMods.push(...scaleParsedMods(unit, totalScale).map(mod => ({ ...mod, sourceNodeId: nodeId })));
        }
        continue;
      }

      const mJourney = line.match(
        /^(.+?)\s+per\s+Allocated\s+(?:([A-Za-z]+)\s+)?Tattoo$/i,
      );
      if (mJourney) {
        const baseClause = mJourney[1]!.trim();
        const rawTribe = mJourney[2]?.trim();
        const canonicalTribe = rawTribe ? canonicalCapitalize(rawTribe) : null;
        const count = canonicalTribe
          ? (byTribe[canonicalTribe] ?? 0)
          : totalTattoos;
        if (count > 0) {
          const wtBoostPct = warriorsTaleBoostPctByNode.get(nodeId)?.pct ?? 0;
          const totalScale = count * (1 + wtBoostPct / 100);
          const unit = parseModLines([baseClause], `${src} (${count} ${canonicalTribe ?? 'Total'} Tattoos)`, { game: 'poe1' });
          addedMods.push(...scaleParsedMods(unit, totalScale).map(mod => ({ ...mod, sourceNodeId: nodeId })));
        }
        continue;
      }

      // 3b. Runegraft of Gemcraft: `+N to Level of all non-Exceptional Support Gems`
      const mGemcraft = line.match(
        /^\+(\d+) to Level of all non-Exceptional Support Gems?$/i,
      );
      if (mGemcraft) {
        const bonus = Number(mGemcraft[1]);
        nonExceptionalSupportLevelBonus += bonus;
        addedMods.push(mkMod('GemLevelSup:non-exceptional', 'BASE', bonus, src));
        continue;
      }

      // 3c. Runegraft of the Fortress downside / attribute scaling: `10% reduced Attributes` / `X% increased Attributes`
      const mAttrPct = line.match(
        /^(\d+)% (increased|reduced) (?:all )?Attributes$/i,
      );
      if (mAttrPct) {
        const val =
          mAttrPct[2]!.toLowerCase() === 'reduced'
            ? -Number(mAttrPct[1])
            : Number(mAttrPct[1]);
        const alreadyNative = skipNative && parseModLines([line], src, { game: 'poe1' }).length > 0;
        if (!alreadyNative) {
          addedMods.push(
            { ...mkMod('Str', 'INC', val, src), omniDiv: 3 },
            { ...mkMod('Dex', 'INC', val, src), omniDiv: 3 },
            { ...mkMod('Int', 'INC', val, src), omniDiv: 3 },
          );
        }
        continue;
      }

      // 3d. Global Defences inside Runegraft / nodeOverrides
      //     (e.g. Runegraft of the Fortress `40% increased Global Defences` or `40% increased Defences`)
      const mGlobalDef = line.match(
        /^(\d+)% (increased|reduced) (?:Global )?Defences$/i,
      );
      if (mGlobalDef) {
        const alreadyNative = skipNative && parseModLines([line], src, { game: 'poe1' }).length > 0;
        if (!alreadyNative) {
          const val =
            mGlobalDef[2]!.toLowerCase() === 'reduced'
              ? -Number(mGlobalDef[1])
              : Number(mGlobalDef[1]);
          addedMods.push(
            mkMod('Armour', 'INC', val, src),
            mkMod('Evasion', 'INC', val, src),
            mkMod('EnergyShield', 'INC', val, src),
            mkMod('Ward', 'INC', val, src),
          );
        }
        continue;
      }

      // 3e. Mana / Life / Spirit / Generic Reservation Efficiency inside Runegraft / nodeOverrides
      //     (e.g. Runegraft of Treachery `15% increased Mana Reservation Efficiency of Skills`)
      const mResEff = line.match(
        /^(\d+)% (increased|reduced) (Mana |Life |Spirit )?Reservation Efficiency(?: of Skills)?$/i,
      );
      if (mResEff) {
        const alreadyNative = skipNative && parseModLines([line], src, { game: 'poe1' }).length > 0;
        if (!alreadyNative) {
          const val =
            mResEff[2]!.toLowerCase() === 'reduced'
              ? -Number(mResEff[1])
              : Number(mResEff[1]);
          const scope = (mResEff[3] ?? '').trim().toLowerCase();
          const statName =
            scope === 'life'
              ? 'LifeReservationEfficiency'
              : scope === 'spirit'
                ? 'SpiritReservationEfficiency'
                : scope === 'mana'
                  ? 'ManaReservationEfficiency'
                  : 'ReservationEfficiency';
          addedMods.push(mkMod(statName, 'INC', val, src));
        }
        continue;
      }

      // 3f. Other Runegraft-specific lines not parsed by parseModLines (if any)
      if (isRunegraft) {
        // Runegraft of the Warp: "Buffs on you expire 30% slower", "Debuffs on you expire 30% faster"
        const mBuffExpire = line.match(/^Buffs on you expire (\d+)% slower$/i);
        if (mBuffExpire) {
          addedMods.push(mkMod('BuffExpireRate', 'INC', -Number(mBuffExpire[1]), src));
          continue;
        }
        // Runegraft of Stability: "Your Lucky or Unlucky effects are instead Unexciting" (PoB 1 ModParser.lua:4175)
        if (/^Your Lucky or Unlucky effects are instead Unexciting$/i.test(line)) {
          addedMods.push(mkMod('Unexciting', 'FLAG', true, src));
          continue;
        }
        // Runegraft of the Sinistral: "10% more Attack speed with Offhand" (PoB 1 Speed MORE 10, ModFlag.Attack, OffHandAttack)
        const mOffhandSpeed = line.match(/^(\d+)% more Attack speed with Offhand$/i);
        if (mOffhandSpeed) {
          const alreadyNative = skipNative && parseModLines([line], src, { game: 'poe1' }).length > 0;
          if (!alreadyNative) {
            addedMods.push({
              ...mkMod('Speed', 'MORE', Number(mOffhandSpeed[1]), src, ModFlag.Attack),
              tags: [{ type: 'Condition', var: 'OffHandAttack' }],
            });
          }
          continue;
        }
        // Runegraft of Refraction: "Skills Chain +1 times" / "Projectiles Fork"
        const mChain = line.match(/^Skills Chain \+(\d+) times?$/i);
        if (mChain) {
          const alreadyNative = skipNative && parseModLines([line], src, { game: 'poe1' }).length > 0;
          if (!alreadyNative) {
            addedMods.push(mkMod('ChainCountMax', 'BASE', Number(mChain[1]), src));
          }
          continue;
        }
        if (/^Projectiles Fork$/i.test(line)) {
          const alreadyNative = skipNative && parseModLines([line], src, { game: 'poe1' }).length > 0;
          if (!alreadyNative) {
            addedMods.push(mkMod('ForkCountMax', 'BASE', 1, src));
          }
          continue;
        }
      }
    }
  }

  return {
    addedStatLines,
    addedMods,
    nonExceptionalSupportLevelBonus,
    counts: {
      totalTattoos,
      byTribe,
      runegraftCount,
    },
    warriorsTaleAffectedNodeIds,
  };
}
