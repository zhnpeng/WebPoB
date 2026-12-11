import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild, hydrateCompactTree, registerTreeData, type CompactTreePayload } from '@webpob/data';
import { buildToPobXml, decodePobCodeToXml, encodeBuildToPobCode, xmlToBuild } from '../pobCode.js';

beforeAll(() => registerTreeData(hydrateCompactTree(JSON.parse(fs.readFileSync(
  new URL('../../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url), 'utf8')) as CompactTreePayload)));

describe('Warband variant transport is an explicit WebPoB extension', () => {
  it.each([19007, 19993, 20051])('preserves official selection %s across compressed XML round trips', effect => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Duelist';
    build.ascendancyId = 'Master at Arms';
    build.tree = { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [50986, 62386, 42459, 635],
      weaponSet1NodeIds: [], weaponSet2NodeIds: [], masteryEffects: { 635: String(effect) } };
    const xml = decodePobCodeToXml(encodeBuildToPobCode(build));
    expect(xml).toContain(`webpobVariantEffects="{635,${effect}}"`);
    expect(xml).not.toContain(' masteryEffects=');
    const spec = xml.match(/<Spec\s[^>]+/)![0];
    expect(spec).toContain('nodes="50986,62386,42459,635"');
    const restored = xmlToBuild(xml);
    expect(restored.tree.masteryEffects).toEqual({ 635: String(effect) });
    expect(restored.tree.allocatedNodeIds).not.toContain(effect);
    expect(buildToPobXml(restored)).toContain(`webpobVariantEffects="{635,${effect}}"`);
  });

  it('does not export unknown selections as official PoB mastery effects', () => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Duelist';
    build.ascendancyId = 'Master at Arms';
    build.tree.treeVersion = '1_0';
    build.tree.masteryEffects = { 635: '99999' };
    const xml = buildToPobXml(build);
    expect(xml).not.toContain('webpobVariantEffects=');
    expect(xml).not.toContain(' masteryEffects=');
  });
});
