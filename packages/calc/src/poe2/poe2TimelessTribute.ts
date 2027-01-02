/**
 * Calculation-layer PoE 2 Undying Hate Tribute evaluator.
 *
 * Shares the exact same effective reachability (`resolveActiveTreeNodes`),
 * active socket filtering (`resolveActiveSocketedJewels`), Historic limit,
 * small-passive effect scaling (e.g. Titan's Hulking Form and local radius jewels),
 * desecrated conquered passive grants, and ModDB aggregation used by `runCalcSetup`
 * so the passive tree Tribute HUD and virtual Finder preview never diverge from calc.
 */
import { stripItemModTags, type Build, type Item, type PassiveTreeData } from '@webpob/core';
import { getTimelessJewelData } from '@webpob/data';
import { normalizeStatLineToPoe2En } from '@webpob/i18n';
import {
  evaluateRadiusAndDistanceJewels,
  getSocketJewelEffectPct,
  resolveActiveSocketedJewels,
  scaleJewelModLines,
  type ActiveSocketedJewel,
} from '../jewelAndTreeSetup.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import { resolveActiveTreeNodes } from '../setupTreeCollection.js';
import { evaluateTimelessJewels } from '../timelessAndTattooRuntime.js';
import { filterActiveHistoricJewels, resolveEffectivePoe2NodeOverrides } from '../timelessTreeRuntime.js';
import { getPoe2TimelessTreeSolverData } from './poe2TimelessSolver.js';

export interface Poe2BuildTributeSummary {
  /** True whenever at least one active Undying Hate Timeless Jewel governs the tree (even when total is 0). */
  active: boolean;
  /** Final floored Tribute total matching `runCalcSetup(build).db.getEvalContext().stats.Tribute`. */
  total: number;
}

export interface ComputePoe2BuildTributeOptions {
  /**
   * Socket node IDs to keep active during virtual Finder previews even when the previewed socket
   * is not yet connected to the character's allocated passive tree. Reachability pruning still
   * applies to all other passive nodes so unreachable allocations never inflate Tribute.
   */
  forceSocketNodeIds?: readonly number[];
}

function addTributeModLines(db: ModDB, lines: readonly string[], source: string): void {
  const tributeLines = lines
    .flatMap(raw => raw.split(/\r?\n/))
    .map(raw => stripItemModTags(raw).trim())
    .filter(line => Boolean(line) && /(?:tribute|贡品|貢禮)/i.test(line))
    .flatMap(line => (/\btribute\b/i.test(line) ? [line] : normalizeStatLineToPoe2En(line, { target: 'import' }).split(/\r?\n/)))
    .map(line => line.trim())
    .filter(line => Boolean(line) && /\btribute\b/i.test(line));
  if (!tributeLines.length) return;
  for (const mod of parseModLines(tributeLines, source, { game: 'poe2' })) {
    if (mod.name === 'Tribute') db.addMod(mod);
  }
}

export function computePoe2BuildTribute(
  build: Build,
  tree: PassiveTreeData,
  options?: ComputePoe2BuildTributeOptions,
): Poe2BuildTributeSummary {
  if (build.game !== 'poe2') return { active: false, total: 0 };

  const activeTreeNodes = resolveActiveTreeNodes(build, tree);
  const activeNodesForTimeless = new Set(activeTreeNodes);
  const rawSocketedJewels: ActiveSocketedJewel[] = [...resolveActiveSocketedJewels(build, tree, activeTreeNodes)];

  if (options?.forceSocketNodeIds?.length) {
    const present = new Set(rawSocketedJewels.map(entry => entry.nodeId));
    const socketed = build.tree.socketedJewels ?? {};
    for (const socketNodeId of options.forceSocketNodeIds) {
      const itemId = socketed[socketNodeId];
      const jewel = itemId ? build.items[itemId] : undefined;
      if (jewel && tree.nodes[socketNodeId]?.kind === 'jewel') {
        activeNodesForTimeless.add(socketNodeId);
        if (!present.has(socketNodeId)) {
          rawSocketedJewels.push({ nodeId: socketNodeId, jewel, isVoicesOrVirtual: false });
          present.add(socketNodeId);
        }
      }
    }
  }

  if (rawSocketedJewels.length === 0) return { active: false, total: 0 };

  const timelessDataset = getTimelessJewelData('poe2');
  const ignoreJewelLimits = Boolean(build.config?.rawInputs?.ignoreJewelLimits) &&
    Boolean(getPoe2TimelessTreeSolverData(tree.version, timelessDataset));
  const activeSocketedJewels = filterActiveHistoricJewels(rawSocketedJewels, 'poe2', ignoreJewelLimits);
  if (activeSocketedJewels.length === 0) return { active: false, total: 0 };

  const allJewelItems: Item[] = activeSocketedJewels.map(entry => entry.jewel);
  const scaledRadiusJewels = activeSocketedJewels.map(({ nodeId, jewel }) => {
    const sockNode = tree.nodes[nodeId];
    const socketEffectPct = getSocketJewelEffectPct(sockNode);
    const scaled = scaleJewelModLines(jewel, allJewelItems, 'poe2', socketEffectPct);
    if (scaled.scale.globalScale === 1 && scaled.scale.prefixScale === 1 && scaled.scale.suffixScale === 1) {
      return { nodeId, jewel };
    }
    return {
      nodeId,
      jewel: {
        ...jewel,
        implicits: scaled.implicits,
        explicits: scaled.explicits,
      },
    };
  });

  const timelessEval = evaluateTimelessJewels(scaledRadiusJewels, tree, activeNodesForTimeless, {
    game: 'poe2',
    useOfficialSmallNodeRules: Boolean(timelessDataset),
    classId: build.classId,
    ascendancyId: build.ascendancyId,
    ignoreJewelLimits,
  });

  const hasActiveUndyingHate = timelessEval.details.some(detail => detail.jewelType === 'Undying Hate');
  if (!hasActiveUndyingHate) return { active: false, total: 0 };

  const nodeOverrides = resolveEffectivePoe2NodeOverrides(
    build.tree.nodeOverrides,
    activeSocketedJewels,
    tree,
    timelessEval.poe2SolvedNotables,
    timelessEval.poe2ConquestOwners,
  );
  const classStartIdForRadius =
    tree.classStartNodeIds[build.classId] ?? build.tree.allocatedNodeIds[0] ?? 0;
  const radiusJewelEval = evaluateRadiusAndDistanceJewels(
    scaledRadiusJewels,
    tree,
    activeNodesForTimeless,
    classStartIdForRadius,
    undefined,
    nodeOverrides,
    undefined,
    {
      classId: build.classId,
      ascendancyId: build.ascendancyId,
      ignoreJewelLimits,
      poe2ConquestOwners: timelessEval.poe2ConquestOwners,
    },
  );

  const db = new ModDB();
  for (const mod of timelessEval.addedMods) {
    if (mod.name === 'Tribute') db.addMod(mod);
  }
  for (const mod of radiusJewelEval.addedMods) {
    if (mod.name === 'Tribute') db.addMod(mod);
  }
  for (const entry of timelessEval.addedStatLines) {
    addTributeModLines(db, entry.lines, entry.source);
  }
  for (const entry of radiusJewelEval.addedStatLines) {
    addTributeModLines(db, entry.lines, entry.source);
  }

  for (const nodeId of activeTreeNodes) {
    if (radiusJewelEval.suppressedNodeIds.has(nodeId) || timelessEval.suppressedNodeIds.has(nodeId)) {
      continue;
    }
    const override = nodeOverrides[nodeId];
    if (override?.stats?.length) {
      addTributeModLines(db, override.stats, `Tree: ${override.name ?? String(nodeId)}`);
    }
  }

  for (const { nodeId, jewel } of scaledRadiusJewels) {
    const directLines = [...jewel.implicits, ...jewel.explicits].filter(raw => {
      const clean = stripItemModTags(raw).trim();
      return !/^(?:Glorifying|Honouring|Conquered\s+(?:Attribute|Small|Notable)?\s*Passive Skills)/i.test(clean);
    });
    addTributeModLines(db, directLines, `Jewel (${nodeId}): ${jewel.name}`);
  }

  if (build.config?.customMods?.trim()) {
    addTributeModLines(db, build.config.customMods.split(/\r?\n/), 'Custom Modifiers');
  }

  const total = Math.max(0, Math.floor(db.calcStat('Tribute').total));
  return { active: true, total };
}
