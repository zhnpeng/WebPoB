import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CharacterClassDef, PassiveTreeData, Poe2RunesDataset } from '@webpob/core';
import {
  hydrateCompactTree,
  registerBaseItems,
  registerClassesData,
  registerGemsData,
  registerPassiveMods,
  registerPoe2RunesData,
  registerStatMatcher,
  registerTreeData,
  registerUniques,
  setLatestTreeVersion,
  type CompactBaseItemsPayload,
  type CompactGemsPayload,
  type CompactStatMatcherPayload,
  type CompactTreePayload,
  type CompactUniquesPayload,
  type PassiveStructuredModsPayload,
} from '@webpob/data';
import { parseItemText, parseWeGamePoe2BuildWithDiagnostics, type WeGamePoe2Bundle } from '@webpob/codec';
import { lookupPoe2Affinity, registerOfficialItemTemplates, type OfficialItemTemplateTuple } from '@webpob/i18n';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';

type BundleKey = 'infiltrator_full_1_0' | 'duelist_knight_1_0' | 'monk_chayula_1_0';

interface SanitizedWeGameFixtureFile {
  description: string;
  bundles: Record<BundleKey, WeGamePoe2Bundle>;
}

function loadJson<T>(relativeToFile: string): T {
  return JSON.parse(fs.readFileSync(new URL(relativeToFile, import.meta.url), 'utf8')) as T;
}

function assertNoNaN(value: unknown, path = 'calc'): void {
  if (typeof value === 'number') {
    expect(Number.isNaN(value), `${path} must not be NaN`).toBe(false);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, idx) => assertNoNaN(entry, `${path}[${idx}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assertNoNaN(v, `${path}.${k}`);
    }
  }
}

const fixtureData = loadJson<SanitizedWeGameFixtureFile>(
  '../../../../fixtures/wegame/poe2-1_0-real-bundles.json',
);

let v1Tree: PassiveTreeData;

beforeAll(() => {
  v1Tree = hydrateCompactTree(loadJson<CompactTreePayload>('../../../../apps/web/public/data/poe2-tree-1_0.json'));
  registerTreeData(v1Tree);
  setLatestTreeVersion('poe2', '1_0');
  registerClassesData(
    'poe2',
    loadJson<{ classes: CharacterClassDef[] }>('../../../../apps/web/public/data/poe2-classes.json').classes,
  );
  registerGemsData(
    'poe2',
    loadJson<CompactGemsPayload>('../../../../apps/web/public/data/poe2-gems.json'),
  );
  registerBaseItems(
    loadJson<CompactBaseItemsPayload>('../../../../apps/web/public/data/poe2-bases.json'),
  );
  registerUniques(
    loadJson<CompactUniquesPayload>('../../../../apps/web/public/data/poe2-uniques.json'),
  );
  registerStatMatcher(
    loadJson<CompactStatMatcherPayload>('../../../../apps/web/public/data/poe2-stat-matcher.json'),
  );
  registerPassiveMods(
    loadJson<PassiveStructuredModsPayload>('../../../../apps/web/public/data/poe2-passive-mods.json'),
  );
  registerPoe2RunesData(
    loadJson<Poe2RunesDataset>('../../../../apps/web/public/data/poe2-runes.json'),
  );
  registerOfficialItemTemplates(
    loadJson<OfficialItemTemplateTuple[]>('../../../../apps/web/public/data/i18n-item-templates.json'),
  );
});

interface RealBundleExpectation {
  key: BundleKey;
  classId: string;
  ascendancyId: string;
  level: number;
  minAllocatedNodes: number;
  minItems: number;
  minSkills: number;
  minTotalDps: number;
  expectedMasteryEffects: Record<number, string>;
  expectedJewelSockets: number[];
  expectDualWeaponSets?: boolean;
}

const REAL_BUNDLE_CASES: readonly RealBundleExpectation[] = [
  {
    key: 'infiltrator_full_1_0',
    classId: 'Shadow',
    ascendancyId: 'Infiltrator',
    level: 91,
    minAllocatedNodes: 110,
    minItems: 14,
    minSkills: 10,
    minTotalDps: 500,
    expectedMasteryEffects: {
      15622: '51605',
      42151: '54955',
    },
    expectedJewelSockets: [15438, 22613, 32671, 42747],
  },
  {
    key: 'duelist_knight_1_0',
    classId: 'Duelist',
    ascendancyId: 'Knight',
    level: 87,
    minAllocatedNodes: 110,
    minItems: 14,
    minSkills: 10,
    minTotalDps: 200,
    expectedMasteryEffects: {
      36189: '44073',
    },
    expectedJewelSockets: [],
    expectDualWeaponSets: true,
  },
  {
    key: 'monk_chayula_1_0',
    classId: 'Monk',
    ascendancyId: 'Acolyte of Chayula',
    level: 95,
    minAllocatedNodes: 110,
    minItems: 16,
    minSkills: 10,
    minTotalDps: 500,
    expectedMasteryEffects: {
      52395: '664',
    },
    expectedJewelSockets: [22613, 42747, 47055],
  },
];

describe('PoE 2 1.0 real WeGame sanitized fixtures (offline regression)', () => {
  it.each(REAL_BUNDLE_CASES)(
    'imports, validates 1.0 topology/masteries/jewels, and calculates $key ($classId / $ascendancyId)',
    (spec) => {
      const bundle = fixtureData.bundles[spec.key];
      expect(bundle).toBeDefined();

      const { build, skippedGems } = parseWeGamePoe2BuildWithDiagnostics(bundle);

      // Core build identity & version
      expect(build.game).toBe('poe2');
      expect(build.tree.treeVersion).toBe('1_0');
      expect(build.classId).toBe(spec.classId);
      expect(build.ascendancyId).toBe(spec.ascendancyId);
      expect(build.level).toBe(spec.level);
      expect(skippedGems).toEqual([]);
      expect(Object.keys(build.items).length).toBeGreaterThanOrEqual(spec.minItems);
      expect(build.skills.length).toBeGreaterThanOrEqual(spec.minSkills);

      // Full PoE 2 1.0 passive tree topology invariants
      const allocatedSet = new Set(build.tree.allocatedNodeIds);
      expect(build.tree.allocatedNodeIds.length).toBeGreaterThanOrEqual(spec.minAllocatedNodes);

      const expectedStartNode = v1Tree.classStartNodeIds[spec.classId];
      expect(expectedStartNode).toBeDefined();
      expect(allocatedSet.has(expectedStartNode!)).toBe(true);

      const foreignStartNodes = Object.entries(v1Tree.classStartNodeIds)
        .filter(([cls, nodeId]) => cls !== spec.classId && nodeId !== expectedStartNode && allocatedSet.has(nodeId));
      expect(foreignStartNodes).toEqual([]);

      const foreignAscNodes = build.tree.allocatedNodeIds.filter((nodeId) => {
        const node = v1Tree.nodes[nodeId];
        return Boolean(node?.ascendancyId && node.ascendancyId !== spec.ascendancyId);
      });
      expect(foreignAscNodes).toEqual([]);

      if (spec.expectDualWeaponSets) {
        expect((build.tree.weaponSet1NodeIds ?? []).length).toBeGreaterThanOrEqual(15);
        expect((build.tree.weaponSet2NodeIds ?? []).length).toBeGreaterThanOrEqual(15);
      }

      // Mastery / ascendancy variant resolution with zero redundant nodeOverrides
      const masteryEffects = build.tree.masteryEffects ?? {};
      const nodeOverrides = build.tree.nodeOverrides ?? {};
      for (const [nodeIdStr, expectedEffectId] of Object.entries(spec.expectedMasteryEffects)) {
        const nodeId = Number(nodeIdStr);
        expect(masteryEffects[nodeId], `masteryEffects[${nodeId}]`).toBe(expectedEffectId);
        expect(nodeOverrides[nodeId], `redundant nodeOverrides[${nodeId}]`).toBeUndefined();
      }

      // Exact PoE 2 1.0 socketedJewels binding
      const socketedJewels = build.tree.socketedJewels ?? {};
      const boundSockets = Object.keys(socketedJewels)
        .map(Number)
        .sort((a, b) => a - b);
      expect(boundSockets).toEqual([...spec.expectedJewelSockets].sort((a, b) => a - b));
      for (const socketNodeId of spec.expectedJewelSockets) {
        expect(allocatedSet.has(socketNodeId), `jewel socket #${socketNodeId} must be allocated`).toBe(true);
        const itemId = socketedJewels[socketNodeId];
        expect(itemId, `jewel itemId for socket #${socketNodeId}`).toBeTruthy();
        expect(build.items[itemId!], `build.items[${itemId}] must exist`).toBeDefined();
      }

      // Full calculation engine sanity (finite positive Life, EHP, DPS, zero NaNs)
      const calc = calculateBuild(build);
      assertNoNaN(calc);
      expect(Number.isFinite(calc.defence.life)).toBe(true);
      expect(calc.defence.life).toBeGreaterThan(0);
      expect(Number.isFinite(calc.defence.effectiveHitPool)).toBe(true);
      expect(calc.defence.effectiveHitPool).toBeGreaterThan(0);
      expect(Number.isFinite(calc.offence.totalDps)).toBe(true);
      expect(calc.offence.totalDps).toBeGreaterThan(spec.minTotalDps);
    },
  );

  it("resolves Pale Sovereign's Demand and Heart of the Well on monk_chayula_1_0", () => {
    const { build } = parseWeGamePoe2BuildWithDiagnostics(fixtureData.bundles.monk_chayula_1_0);
    const socketedJewels = build.tree.socketedJewels ?? {};

    const conquerorId = socketedJewels[42747];
    expect(conquerorId).toBeTruthy();
    const conquerorItem = build.items[conquerorId!];
    expect(conquerorItem?.name).toBe("Pale Sovereign's Demand");
    const affinities = [...conquerorItem!.implicits, ...conquerorItem!.explicits]
      .flatMap(line => lookupPoe2Affinity(line)?.en ?? []);
    expect(affinities).toEqual(['Lesser Entropy Affinity', 'Moderate Tumble Affinity', 'Greater Entropy Affinity']);

    const ring = (id: string) => parseItemText(
      `Rarity: RARE\nTest Affinity Ring\nGold Ring\nImplicits: 0\n{tags:chaos}+8% to Chaos Resistance`, id, 'poe2',
    )!;
    for (const slot of ['Ring 1', 'Ring 2'] as const) {
      const taggedRing = ring(slot);
      build.items[taggedRing.id] = taggedRing;
      build.equipped[slot] = taggedRing.id;
    }
    const withAffinity = runCalcSetup(build).db.sum('BASE', 'ChaosResist');
    const withoutAffinity = runCalcSetup({
      ...build,
      tree: { ...build.tree, socketedJewels: { ...socketedJewels, 42747: '' } },
    }).db.sum('BASE', 'ChaosResist');
    expect(withAffinity - withoutAffinity).toBe(28);

    const heartId = socketedJewels[47055];
    expect(heartId).toBeTruthy();
    const heartItem = build.items[heartId!];
    expect(heartItem?.name).toBe('Heart of the Well');
    const heartMods = [...(heartItem?.implicits ?? []), ...(heartItem?.explicits ?? [])];
    expect(heartMods).toContain('Gain 13% of Damage as Extra Chaos Damage');
  });
});
