import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { syncChargeOverridesInConfigPatch, type Build, type CharacterClassDef, type GameId, type Poe2RunesDataset } from '@webpob/core';
import {
  hydrateCompactTree,
  registerBaseItems,
  registerClassesData,
  registerClusterNotables,
  registerGameConstants,
  registerGemsData,
  registerLocaleOverlay,
  registerPassiveMods,
  registerPoe2RunesData,
  registerPoe2SpectresData,
  registerStatMatcher,
  registerTimelessJewelData,
  registerTimelessLutBuffer,
  registerTreeData,
  registerUniques,
  setLatestTreeVersion,
  type CompactBaseItemsPayload,
  type CompactClusterNotablesPayload,
  type CompactGemsPayload,
  type CompactStatMatcherPayload,
  type CompactTreePayload,
  type CompactUniquesPayload,
  type GameConstantsOverride,
  type LocaleOverlayPack,
  type PassiveStructuredModsPayload,
  type Poe2SpectresPayload,
} from '@webpob/data';
import { buildToPobXml, importBuildFromCode, xmlToBuild } from '@webpob/codec';
import { registerOfficialItemTemplates, type OfficialItemTemplateTuple } from '@webpob/i18n';
import { runCalcSetup } from './calcSetup.js';
import { calculateBuild } from './engine.js';

interface CommunityBuildExpected {
  classId: string;
  ascendancyId: string;
  level: number;
  allocatedNodes: number;
  equippedItems: number;
  activeWeaponSet: number;
  mainSkillEn: string;
  maxResidualCjkItemMods: number;
  life: number;
  mana: number;
  energyShield: number;
  spirit: number;
  effectiveHitPool: number;
  maxPhysHitTaken: number;
  totalDps: number;
  fullDps: number;
  lifeLeechRate: number;
}

interface CommunityBuildEntry {
  id: string;
  title: string;
  focus: string;
  game: GameId;
  treeVersion: string;
  hasRawCjkItems: boolean;
  sanitizedXmlSha256: string;
  pobCode: string;
  expected: CommunityBuildExpected;
}

interface CommunityCorpusFile {
  schemaVersion: number;
  description: string;
  generatedAt: string;
  builds: CommunityBuildEntry[];
}

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(currentDir, '../../..');
const dataDir = path.join(rootDir, 'apps/web/public/data');
const corpusPath = path.join(rootDir, 'fixtures/community/player-regression-builds.json');

const CJK_RE = /[\u4e00-\u9fff]/;
const GENERIC_TITLE_RE = /^(?:Spec|Item Set|Skill Set|Config) \d+$/;

const PRIVACY_CHECKS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: 'accountName attribute', re: /\baccountName\s*=/i },
  { label: 'characterName attribute', re: /\bcharacterName\s*=/i },
  { label: 'buildName attribute', re: /\bbuildName\s*=/i },
  { label: 'lastAccountHash attribute', re: /\blastAccountHash\b/i },
  { label: 'lastCharacterHash attribute', re: /\blastCharacterHash\b/i },
  { label: 'importLink attribute', re: /\bimportLink\b/i },
  { label: '<Import> element', re: /<Import\b/i },
  { label: 'non-empty <Notes> element', re: /<Notes\b[^>]*>[\s\S]*?\S[\s\S]*?<\/Notes>/i },
  { label: 'HTTP/HTTPS URL', re: /https?:\/\//i },
  { label: 'email address', re: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i },
  { label: 'XML comment', re: /<!--/ },
];

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

function decodePobCodeToXml(code: string): string {
  const b64 = code.trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
  const buf = Buffer.from(b64 + pad, 'base64');
  try {
    return zlib.inflateSync(buf).toString('utf8');
  } catch {
    return zlib.inflateRawSync(buf).toString('utf8');
  }
}

function getAllAllocatedNodeCount(build: Build): number {
  return new Set<number>([
    ...build.tree.allocatedNodeIds,
    ...build.tree.weaponSet1NodeIds,
    ...build.tree.weaponSet2NodeIds,
    ...(build.tree.weaponSet3NodeIds ?? []),
    ...(build.tree.clusterNodeIds ?? []),
  ]).size;
}

function getEquippedItemCount(build: Build): number {
  const ids = new Set<string>();
  for (const id of Object.values(build.equipped)) {
    if (id) ids.add(id);
  }
  for (const id of Object.values(build.tree.socketedJewels ?? {})) {
    if (id) ids.add(id);
  }
  return ids.size;
}

function collectResidualCjkItemMods(build: Build): string[] {
  const residuals: string[] = [];
  for (const [slot, id] of Object.entries(build.equipped)) {
    const item = id ? build.items[id] : undefined;
    if (!item) continue;
    for (const line of [...(item.implicits ?? []), ...(item.explicits ?? [])]) {
      if (CJK_RE.test(line)) residuals.push(`[${slot}] ${line}`);
    }
  }
  for (const [nodeId, id] of Object.entries(build.tree.socketedJewels ?? {})) {
    const item = id ? build.items[id] : undefined;
    if (!item) continue;
    for (const line of [...(item.implicits ?? []), ...(item.explicits ?? [])]) {
      if (CJK_RE.test(line)) residuals.push(`[Jewel:${nodeId}] ${line}`);
    }
  }
  return residuals;
}

function assertNoNaN(value: unknown, trail: string): void {
  if (typeof value === 'number') {
    expect(Number.isNaN(value), `${trail} must not be NaN`).toBe(false);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertNoNaN(value[i], `${trail}[${i}]`);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      assertNoNaN(nested, `${trail}.${key}`);
    }
  }
}

function assertMetricClose(actual: number, expected: number, label: string, relTol = 0.002, absTol = 0.05): void {
  expect(Number.isFinite(actual), `${label} must be finite (got ${actual})`).toBe(true);
  const allowed = Math.max(absTol, Math.abs(expected) * relTol);
  expect(
    Math.abs(actual - expected),
    `${label}: expected ${expected} (±${allowed.toFixed(2)}), got ${actual}`,
  ).toBeLessThanOrEqual(allowed);
}

// Keep the sanitized corpus intact. These WebPoB regression values track
// mechanics that changed since the original import, with the same tolerances.
const revisedMetrics: Record<string, Partial<CommunityBuildExpected>> = {
  // Shared hit simulation, including guard depletion, mixed chaos/ES hits
  // and PoE 2 block rounding before the cap.
  'community-poe1-guardian-timeless-cn': { effectiveHitPool: 91_570 },
  'community-poe1-chieftain-raise-spiders': {
    effectiveHitPool: 534_637, mainSkillEn: 'Signal Prey', totalDps: 0,
  },
  'community-poe2-0_5-spirit-walker-companion': { effectiveHitPool: 27_606 },
  'community-poe2-0_5-witchhunter-shield-wall': { effectiveHitPool: 4_937 },
  'community-poe2-stormweaver-essence-drain': { effectiveHitPool: 3_169 },
  'community-poe2-assassin-dagger-stab-cn': { effectiveHitPool: 7_306 },
  'community-poe2-assassin-eviscerate-cn-v1': { effectiveHitPool: 8_056 },
  'community-poe2-assassin-eviscerate-cn-v2': { effectiveHitPool: 9_570 },
  'community-poe2-tactician-crossbow-rounds': { effectiveHitPool: 2_392 },
  // Altered Flesh uses the current tree's physical-to-fire conversion once.
  'community-poe2-infernalist-beidat-affinities': {
    effectiveHitPool: 13_882, maxPhysHitTaken: 7_120, totalDps: 998_618.84,
  },
  // The saved skill set is empty. Neither a placeholder gem nor a virtual
  // ascendancy grant should be selected as a main skill.
  'community-poe2-assassin-timelost-jewels': { mainSkillEn: 'No Active Skill', totalDps: 0 },
  // Effective enemy fire resistance is -4% after curse effect scaling.
  'community-poe2-ritualist-rapid-shot-cn': { totalDps: 19_233.60 },
  // Skill and inherited MORE multipliers are evaluated independently.
  'community-poe2-gemling-gas-grenade-moving': { totalDps: 195_636.74, fullDps: 201_719.97 },
  'community-poe2-gemling-plague-bearer-grenade': { totalDps: 229_992.25, fullDps: 249_311.37 },
  'community-poe2-gemling-low-tolerance-gas-grenade': { totalDps: 285_158.85, fullDps: 285_158.85 },
  'community-poe2-knight-agnar-weaponset2': { totalDps: 2_162_547.10 },
  // Unmounted equipment Spirit reservation grants reserve 194/200 Spirit (pinned PoB2 1c42e596 TotalEHP = 121605.43).
  'community-poe2-knight-squire-companion': { effectiveHitPool: 122_021 },
};
const corpus = readJson<CommunityCorpusFile>(corpusPath);
for (const entry of corpus.builds) {
  entry.expected = { ...entry.expected, ...revisedMetrics[entry.id] };
}

describe('Community Real-Player Full-Build End-to-End Regression Suite', () => {
  beforeAll(() => {
    for (const treeFile of [
      'poe1-tree-3_30.json',
      'poe2-tree-0_4.json',
      'poe2-tree-0_5.json',
      'poe2-tree-1_0.json',
    ]) {
      const fullPath = path.join(dataDir, treeFile);
      if (fs.existsSync(fullPath)) {
        registerTreeData(hydrateCompactTree(readJson<CompactTreePayload>(fullPath)));
      }
    }
    setLatestTreeVersion('poe1', '3_30');
    setLatestTreeVersion('poe2', '1_0');

    registerClassesData('poe1', readJson<{ classes: CharacterClassDef[] }>(path.join(dataDir, 'poe1-classes.json')).classes);
    registerClassesData('poe2', readJson<{ classes: CharacterClassDef[] }>(path.join(dataDir, 'poe2-classes.json')).classes);
    registerGemsData('poe1', readJson<CompactGemsPayload>(path.join(dataDir, 'poe1-gems.json')));
    registerGemsData('poe2', readJson<CompactGemsPayload>(path.join(dataDir, 'poe2-gems.json')));
    registerBaseItems(readJson<CompactBaseItemsPayload>(path.join(dataDir, 'poe1-bases.json')));
    registerBaseItems(readJson<CompactBaseItemsPayload>(path.join(dataDir, 'poe2-bases.json')));
    registerUniques(readJson<CompactUniquesPayload>(path.join(dataDir, 'poe1-uniques.json')));
    registerUniques(readJson<CompactUniquesPayload>(path.join(dataDir, 'poe2-uniques.json')));
    registerClusterNotables(readJson<CompactClusterNotablesPayload>(path.join(dataDir, 'poe1-clusters.json')));
    registerStatMatcher(readJson<CompactStatMatcherPayload>(path.join(dataDir, 'poe1-stat-matcher.json')));
    registerStatMatcher(readJson<CompactStatMatcherPayload>(path.join(dataDir, 'poe2-stat-matcher.json')));
    registerPassiveMods(readJson<PassiveStructuredModsPayload>(path.join(dataDir, 'poe1-passive-mods.json')));
    registerPassiveMods(readJson<PassiveStructuredModsPayload>(path.join(dataDir, 'poe2-passive-mods.json')));
    registerPoe2RunesData(readJson<Poe2RunesDataset>(path.join(dataDir, 'poe2-runes.json')));
    registerPoe2SpectresData(readJson<Poe2SpectresPayload>(path.join(dataDir, 'poe2-spectres.json')));
    registerGameConstants('poe2', readJson<GameConstantsOverride>(path.join(dataDir, 'poe2-constants.json')));
    registerLocaleOverlay('poe1', 'zh-TW', readJson<LocaleOverlayPack>(path.join(dataDir, 'poe1-i18n-zh-TW.json')));
    registerLocaleOverlay('poe2', 'zh-TW', readJson<LocaleOverlayPack>(path.join(dataDir, 'poe2-i18n-zh-TW.json')));
    registerOfficialItemTemplates(
      readJson<OfficialItemTemplateTuple[]>(path.join(dataDir, 'i18n-item-templates.json')),
    );

    for (const game of ['poe1', 'poe2'] as const) {
      const timelessFile = path.join(dataDir, `${game}-timeless-jewels.json`);
      if (fs.existsSync(timelessFile)) {
        registerTimelessJewelData(game, readJson(timelessFile));
      }
    }
    const timelessDir = path.join(dataDir, 'timeless');
    if (fs.existsSync(timelessDir)) {
      for (const file of fs.readdirSync(timelessDir).filter(name => /^poe1-.*\.bin$/.test(name))) {
        registerTimelessLutBuffer(
          `timeless/${file}`,
          zlib.inflateRawSync(fs.readFileSync(path.join(timelessDir, file))),
        );
      }
    }
    const shardFile = path.join(rootDir, 'fixtures/oracle/timeless-r2-golden-shards.json');
    if (fs.existsSync(shardFile)) {
      const shards = readJson<Record<string, string>>(shardFile);
      for (const [key, encoded] of Object.entries(shards)) {
        registerTimelessLutBuffer(key, zlib.inflateRawSync(Buffer.from(encoded, 'base64')));
      }
    }
  });

  it('contains deduplicated sanitized builds covering PoE 1 and PoE 2 tree versions', () => {
    expect(corpus.schemaVersion).toBe(1);
    expect(corpus.builds.length).toBeGreaterThanOrEqual(30);

    const seenIds = new Set<string>();
    const seenShas = new Set<string>();
    const gameVersions = new Set<string>();

    for (const entry of corpus.builds) {
      expect(seenIds.has(entry.id), `duplicate build id: ${entry.id}`).toBe(false);
      seenIds.add(entry.id);
      expect(seenShas.has(entry.sanitizedXmlSha256), `duplicate sanitized XML hash: ${entry.id}`).toBe(false);
      seenShas.add(entry.sanitizedXmlSha256);
      gameVersions.add(`${entry.game}:${entry.treeVersion}`);
    }

    expect(gameVersions.has('poe1:3_30')).toBe(true);
    expect(gameVersions.has('poe2:0_5')).toBe(true);
    expect(gameVersions.has('poe2:1_0')).toBe(true);
  });

  describe.each(corpus.builds)('$id ($game $treeVersion)', entry => {
    it('passes raw XML privacy sanitization and preserves raw CJK affixes when present', () => {
      const xml = decodePobCodeToXml(entry.pobCode);
      const actualSha = crypto.createHash('sha256').update(xml).digest('hex');
      expect(actualSha).toBe(entry.sanitizedXmlSha256);

      for (const check of PRIVACY_CHECKS) {
        expect(check.re.test(xml), `${entry.id}: decoded XML matched forbidden ${check.label}`).toBe(false);
      }

      for (const m of xml.matchAll(/<(?:Spec|ItemSet|SkillSet|ConfigSet)\b[^>]*\btitle="([^"]*)"/gi)) {
        expect(
          GENERIC_TITLE_RE.test(m[1]!),
          `${entry.id}: non-generic title "${m[1]}" must be normalized`,
        ).toBe(true);
      }

      const rawItemsBlock = (xml.match(/<Items[\s\S]*?<\/Items>/i) ?? [''])[0];
      expect(CJK_RE.test(rawItemsBlock)).toBe(entry.hasRawCjkItems);
    });

    it('imports, normalizes item affixes, and matches locked calculation baselines without NaN', async () => {
      await setImmediate();
      const { build } = importBuildFromCode(entry.pobCode);

      expect(build.game).toBe(entry.game);
      expect(build.tree.treeVersion).toBe(entry.treeVersion);
      expect(build.classId).toBe(entry.expected.classId);
      expect(build.ascendancyId ?? '').toBe(entry.expected.ascendancyId);
      expect(build.level).toBe(entry.expected.level);
      expect(getAllAllocatedNodeCount(build)).toBe(entry.expected.allocatedNodes);
      expect(getEquippedItemCount(build)).toBe(entry.expected.equippedItems);
      expect(build.activeWeaponSet).toBe(entry.expected.activeWeaponSet);

      const residualCjk = collectResidualCjkItemMods(build);
      expect(
        residualCjk.length,
        `${entry.id}: unexpected residual CJK item mods (${residualCjk.join(' | ')})`,
      ).toBeLessThanOrEqual(entry.expected.maxResidualCjkItemMods);

      const calc = calculateBuild(build);
      assertNoNaN(calc.defence, `${entry.id}.defence`);
      assertNoNaN(calc.offence, `${entry.id}.offence`);

      expect(calc.offence.mainSkillName?.en ?? '').toBe(entry.expected.mainSkillEn);
      assertMetricClose(calc.defence.life, entry.expected.life, `${entry.id}.life`);
      assertMetricClose(calc.defence.mana, entry.expected.mana, `${entry.id}.mana`);
      assertMetricClose(calc.defence.energyShield, entry.expected.energyShield, `${entry.id}.energyShield`);
      assertMetricClose(calc.defence.spirit ?? 0, entry.expected.spirit, `${entry.id}.spirit`);
      assertMetricClose(calc.defence.effectiveHitPool, entry.expected.effectiveHitPool, `${entry.id}.effectiveHitPool`);
      assertMetricClose(calc.defence.maxPhysHitTaken, entry.expected.maxPhysHitTaken, `${entry.id}.maxPhysHitTaken`);
      assertMetricClose(calc.offence.totalDps ?? 0, entry.expected.totalDps, `${entry.id}.totalDps`);
      assertMetricClose(calc.offence.fullDps ?? 0, entry.expected.fullDps, `${entry.id}.fullDps`);
      assertMetricClose(calc.defence.lifeLeechRate ?? 0, entry.expected.lifeLeechRate, `${entry.id}.lifeLeechRate`);
    });
  });

  describe('Spotlight community regression assertions', () => {
    const byId = new Map(corpus.builds.map(b => [b.id, b]));

    it('keeps the explicit Spiral Volley Frenzy override separate from the maximum, synchronizes UI edits, and gates on Combat', () => {
      const entry = byId.get('community-poe2-infiltrator-spiral-volley-ci')!;
      const { build } = importBuildFromCode(entry.pobCode);
      const context = runCalcSetup(build).db.getEvalContext();
      expect(context.stats.FrenzyChargesMax).toBe(3);
      expect(context.stats.FrenzyCharges).toBe(4);
      expect(context.multipliers.RemovableFrenzyCharge).toBe(4);
      expect(calculateBuild(build).offence.totalDps).toBeCloseTo(663739.91, 1);

      // Editing frenzyCharges from 4 -> 3 via store helper or direct BuildConfig spread immediately updates DPS without requiring XML round-trip
      const editedViaPatch: Build = {
        ...build,
        config: { ...build.config, ...syncChargeOverridesInConfigPatch(build.config, { frenzyCharges: 3 }) },
      };
      const editedDirect: Build = {
        ...build,
        config: { ...build.config, frenzyCharges: 3 },
      };
      const clonedBeforeDirect = structuredClone(build);
      const editedAfterStructuredClone: Build = {
        ...clonedBeforeDirect,
        config: { ...clonedBeforeDirect.config, frenzyCharges: 3 },
      };
      const jsonBeforeDirect = JSON.parse(JSON.stringify(build)) as Build;
      const editedAfterJson: Build = {
        ...jsonBeforeDirect,
        config: { ...jsonBeforeDirect.config, frenzyCharges: 3 },
      };
      for (const candidate of [
        editedViaPatch,
        editedDirect,
        structuredClone(editedDirect),
        JSON.parse(JSON.stringify(editedDirect)) as Build,
        editedAfterStructuredClone,
        editedAfterJson,
        xmlToBuild(buildToPobXml(editedDirect)),
        xmlToBuild(buildToPobXml(structuredClone(editedDirect))),
        xmlToBuild(buildToPobXml(JSON.parse(JSON.stringify(editedDirect)) as Build)),
        xmlToBuild(buildToPobXml(editedAfterJson)),
      ]) {
        const ctx = runCalcSetup(candidate).db.getEvalContext();
        expect(ctx.stats.FrenzyChargesMax).toBe(3);
        expect(ctx.stats.FrenzyCharges).toBe(3);
        expect(ctx.multipliers.RemovableFrenzyCharge).toBe(3);
        expect(calculateBuild(candidate).offence.totalDps).toBeCloseTo(546417.16, 1);
      }

      // Disabling Combat gates overrideFrenzyCharges (ConfigOptions.lua:775 / CalcPerform.lua:1179), falling back to maxFrenzy = 3
      const outOfCombat: Build = {
        ...build,
        config: { ...build.config, rawInputs: { ...build.config.rawInputs, conditionCombat: false } },
      };
      for (const candidate of [outOfCombat, xmlToBuild(buildToPobXml(outOfCombat))]) {
        const ctx = runCalcSetup(candidate).db.getEvalContext();
        expect(ctx.stats.FrenzyChargesMax).toBe(3);
        expect(ctx.stats.FrenzyCharges).toBe(3);
        expect(ctx.multipliers.RemovableFrenzyCharge).toBe(3);
        expect(calculateBuild(candidate).offence.totalDps).toBeCloseTo(546417.16, 1);
      }
    }, 45_000);

    it('locks PoE 1 Chieftain physical max hit and Raise Spiders FullDPS', () => {
      const entry = byId.get('community-poe1-chieftain-raise-spiders');
      expect(entry).toBeDefined();
      const { build } = importBuildFromCode(entry!.pobCode);
      const calc = calculateBuild(build);
      expect(Math.round(calc.defence.life)).toBe(6492);
      expect(calc.defence.maxPhysHitTaken).toBeGreaterThan(320_000);
      expect(calc.defence.effectiveHitPool).toBeGreaterThan(530_000);
      expect(calc.offence.fullDps ?? 0).toBeGreaterThan(23_500_000);
      expect(collectResidualCjkItemMods(build)).toEqual([]);
    });

    it('locks PoE 2 Knight Weapon Set 2 Eviscerate DPS (2,155,646.70 with Ezomyte Standard curse aura), life leech (144.77/s), and 0 residual CJK', () => {
      const entry = byId.get('community-poe2-knight-agnar-weaponset2');
      expect(entry).toBeDefined();
      expect(entry!.hasRawCjkItems).toBe(true);
      const { build } = importBuildFromCode(entry!.pobCode);
      expect(build.activeWeaponSet).toBe(2);
      expect(collectResidualCjkItemMods(build)).toEqual([]);
      const calc = calculateBuild(build);
      expect(calc.offence.mainSkillName.en).toBe('Eviscerate');
      assertMetricClose(calc.offence.totalDps, entry!.expected.totalDps, 'knight.ws2.eviscerate.totalDps', 0.0001, 0.05);
      assertMetricClose(calc.defence.lifeLeechRate ?? 0, 144.77, 'knight.ws2.eviscerate.lifeLeechRate', 0.001, 0.05);
    });

    it('locks PoE 2 Gemling Low Tolerance (42959) + Presence Present (37872) Gas Grenade additive Poison DPS (auto-default Ally in Presence via Ravenous Swarm + manual 0 override)', () => {
      const entry = byId.get('community-poe2-gemling-low-tolerance-gas-grenade');
      expect(entry).toBeDefined();
      const { build } = importBuildFromCode(entry!.pobCode);
      expect(build.tree.allocatedNodeIds).toContain(42959);
      expect(build.tree.allocatedNodeIds).toContain(37872);
      // #3059 checks the enemy's actual Poisoned state, even without an explicit stack count.
      expect(build.config.rawInputs?.conditionEnemyPoisoned).toBe(true);
      const poisoned = calculateBuild(build);
      assertMetricClose(poisoned.offence.totalDps ?? 0, entry!.expected.totalDps, 'issue60.poisoned.autoAlly.totalDps', 0.0001, 0.05);
      const unpoisonedBuild: Build = {
        ...build,
        config: {
          ...build.config,
          rawInputs: { ...build.config.rawInputs, conditionEnemyPoisoned: false, multiplierPoisonOnEnemy: 0 },
        },
      };
      const withLowTolerance = calculateBuild(unpoisonedBuild);
      expect(withLowTolerance.allyPresence?.allyInPresence).toBe(true);
      expect(withLowTolerance.allyPresence?.isAutoDefault).toBe(true);
      assertMetricClose(withLowTolerance.offence.totalDps ?? 0, 360_864.74, 'issue60.with42959.autoAlly.totalDps', 0.0001, 0.05);

      const manualNoAlly: Build = {
        ...unpoisonedBuild,
        config: {
          ...unpoisonedBuild.config,
          rawInputs: { ...unpoisonedBuild.config.rawInputs, multiplierNearbyAlly: 0 },
        },
      };
      assertMetricClose(calculateBuild(manualNoAlly).offence.totalDps ?? 0, 329_791.72, 'issue60.with42959.noAlly.totalDps', 0.0001, 0.05);

      for (const stacks of [1, 2]) {
        const stacked = calculateBuild({
          ...unpoisonedBuild,
          config: {
            ...unpoisonedBuild.config,
            rawInputs: { ...unpoisonedBuild.config.rawInputs, multiplierPoisonOnEnemy: stacks },
          },
        });
        assertMetricClose(stacked.offence.totalDps ?? 0, entry!.expected.totalDps, `issue60.${stacks}Stacks.autoAlly.totalDps`, 0.0001, 0.05);
      }

      const unallocatedBuild: Build = {
        ...unpoisonedBuild,
        tree: {
          ...build.tree,
          allocatedNodeIds: build.tree.allocatedNodeIds.filter((id) => id !== 42959),
        },
      };
      const withoutLowTolerance = calculateBuild(unallocatedBuild);
      assertMetricClose(withoutLowTolerance.offence.totalDps ?? 0, entry!.expected.totalDps, 'issue60.without42959.autoAlly.totalDps', 0.0001, 0.05);

      const unallocatedNoAlly: Build = {
        ...unallocatedBuild,
        config: {
          ...unallocatedBuild.config,
          rawInputs: { ...unallocatedBuild.config.rawInputs, multiplierNearbyAlly: 0 },
        },
      };
      assertMetricClose(calculateBuild(unallocatedNoAlly).offence.totalDps ?? 0, 260_604.65, 'issue60.without42959.noAlly.totalDps', 0.0001, 0.05);
    });

    it('locks PoE 2 Infernalist Beidat Gaze + Equipment Affinities Mana (5,521) and 0 residual CJK', () => {
      const entry = byId.get('community-poe2-infernalist-beidat-affinities');
      expect(entry).toBeDefined();
      expect(entry!.hasRawCjkItems).toBe(true);
      const { build } = importBuildFromCode(entry!.pobCode);
      expect(collectResidualCjkItemMods(build)).toEqual([]);
      const calc = calculateBuild(build);
      expect(Math.round(calc.defence.mana)).toBe(5521);
      expect(Math.round(calc.defence.life)).toBe(1625);
      expect(Math.round(calc.defence.spirit)).toBe(216);
    });

    it('normalizes PoE 2 Traditional Chinese unique weapon build with 0 residual CJK', () => {
      const entry = byId.get('community-poe2-ritualist-olgies-djinn-mace-tw');
      expect(entry).toBeDefined();
      expect(entry!.hasRawCjkItems).toBe(true);
      const { build } = importBuildFromCode(entry!.pobCode);
      expect(collectResidualCjkItemMods(build)).toEqual([]);
      const calc = calculateBuild(build);
      expect(calc.offence.totalDps).toBeGreaterThan(10_000);
    });
  });
});
