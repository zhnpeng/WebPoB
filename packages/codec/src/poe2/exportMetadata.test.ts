import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild, hydrateCompactTree, registerTreeData, type CompactTreePayload } from '@webpob/data';
import { buildToPobXml, decodePobCodeToXml, encodeBuildToPobCode, xmlToBuild } from '../pobCode.js';

beforeAll(() => {
  for (const version of ['0_5', '1_0']) {
    const payload = JSON.parse(fs.readFileSync(new URL(`../../../../apps/web/public/data/poe2-tree-${version}.json`, import.meta.url), 'utf8')) as CompactTreePayload;
    registerTreeData(hydrateCompactTree(payload));
  }
});

describe('official 1.0 Spec metadata consumed by the desktop loader', () => {
  it.each([
    ['Duelist', 'Master at Arms', 3, 1, 'Duelist1'],
    ['Duelist', 'Knight', 3, 2, 'Duelist2'],
    ['Shadow', 'Assassin', 4, 1, 'Shadow1'],
    ['Shadow', 'Infiltrator', 4, 2, 'Shadow2'],
  ] as const)('exports %s / %s numeric and stable internal identifiers', (classId, ascendancyId, integerId, ascendClassId, internalId) => {
    const build = createEmptyBuild('poe2');
    build.classId = classId;
    build.ascendancyId = ascendancyId;
    build.tree.treeVersion = '1_0';
    const xml = decodePobCodeToXml(encodeBuildToPobCode(build));
    const spec = xml.match(/<Spec\s[^>]+/)![0];
    expect(spec).toContain(`classId="${integerId}"`);
    expect(spec).toContain(`classInternalId="${integerId}"`);
    expect(spec).toContain(`ascendClassId="${ascendClassId}"`);
    expect(spec).toContain(`ascendancyInternalId="${internalId}"`);
    expect(xmlToBuild(xml)).toMatchObject({ classId, ascendancyId });
  });

  it('resolves each Spec version independently and preserves historical metadata', () => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Ranger';
    build.ascendancyId = 'Pathfinder';
    build.tree.treeVersion = '0_5';
    build.treeSpecs = [build.tree, { ...build.tree, title: '1.0', treeVersion: '1_0' }];
    const specs = [...buildToPobXml(build).matchAll(/<Spec\s[^>]+/g)].map(m => m[0]);
    expect(specs[0]).toContain('classId="1"');
    expect(specs[0]).toContain('classInternalId="2"');
    expect(specs[1]).toContain('classId="2"');
    for (const spec of specs) {
      expect(spec).toContain('ascendClassId="2"');
      expect(spec).toContain('ascendancyInternalId="Ranger3"');
    }
  });
});
