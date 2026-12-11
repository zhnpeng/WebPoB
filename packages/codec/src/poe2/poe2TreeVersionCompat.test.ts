import { describe, expect, it } from 'vitest';
import { getTreeForGame } from '@webpob/data';
import { decodePobCodeToXml, encodeBuildToPobCode, xmlToBuild } from '../pobCode.js';

describe('PoE 2 historical and 1.0 tree XML compatibility', () => {
  it.each([
    ['0_5', 'Mercenary', 'Witchhunter'],
    ['1_0', 'Duelist', 'Knight'],
    ['1_0', 'Duelist', 'Master at Arms'],
    ['1_0', 'Shadow', 'Assassin'],
    ['1_0', 'Shadow', 'Infiltrator'],
  ])('preserves %s %s / %s through XML and compressed code', (treeVersion, classId, ascendancyId) => {
    const tree = getTreeForGame('poe2', treeVersion);
    const start = tree.classStartNodeIds[classId];
    const allocatedNodeIds = [...new Set([
      ...(start ? [start] : []),
      ...Object.values(tree.nodes).filter((node) => node.kind === 'small').slice(0, 3).map((node) => node.id),
    ])];
    expect(allocatedNodeIds.length).toBeGreaterThanOrEqual(3);
    const xml = `<PathOfBuilding2>
      <Build level="90" className="${classId}" ascendClassName="${ascendancyId}" />
      <Tree activeSpec="1"><Spec title="Compatibility" treeVersion="${treeVersion}" nodes="${allocatedNodeIds.join(',')}" /></Tree>
    </PathOfBuilding2>`;
    const imported = xmlToBuild(xml);
    const exportedXml = decodePobCodeToXml(encodeBuildToPobCode(imported));
    expect(exportedXml).toContain(`treeVersion="${treeVersion}"`);
    expect(exportedXml).toContain(`className="${classId}"`);
    expect(exportedXml).toContain(`ascendClassName="${ascendancyId}"`);
    for (const build of [imported, xmlToBuild(exportedXml)]) {
      expect(build.game).toBe('poe2');
      expect(build.classId).toBe(classId);
      expect(build.ascendancyId).toBe(ascendancyId);
      expect(build.tree.treeVersion).toBe(treeVersion);
      expect([...build.tree.allocatedNodeIds].sort((a, b) => a - b))
        .toEqual([...allocatedNodeIds].sort((a, b) => a - b));
    }
  });
});
