import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createEmptyBuild, hydrateCompactTree, registerTreeData, type CompactTreePayload,
} from '@webpob/data';
import { parseCharacterJsonToBuild } from '../characterImporter.js';
import { buildToPobXml, encodeBuildToPobCode, importBuildFromCode, xmlToBuild } from '../pobCode.js';

const tree = hydrateCompactTree(JSON.parse(readFileSync(
  new URL('../../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url), 'utf8',
)) as CompactTreePayload);
const variants = [
  [12795, 'Sorceress', '魔巫道途', '女術者之道', '魔巫', '女術者'],
  [57253, 'Warrior', '战士道途', '戰士之道', '战士', '戰士'],
] as const;

beforeAll(() => registerTreeData(tree));

function buildFor(effect: string) {
  const build = createEmptyBuild('poe2');
  build.classId = 'Ranger';
  build.ascendancyId = 'Pathfinder';
  build.tree = {
    ...build.tree, treeVersion: '1_0', weaponSet1NodeIds: [], weaponSet2NodeIds: [],
    allocatedNodeIds: [tree.classStartNodeIds.Ranger!,
      ...Object.values(tree.nodes).filter(node => node.ascendancyId === 'Pathfinder').map(node => node.id)],
    masteryEffects: { 16433: effect },
  };
  return build;
}

function desktopXml(overrides: string, legacy = '', game = 'poe2') {
  return `<PathOfBuilding${game === 'poe2' ? '2' : ''}>
    <Build level="90" className="${game === 'poe2' ? 'Ranger' : 'Scion'}" ascendClassName="${game === 'poe2' ? 'Pathfinder' : 'Ascendant'}" />
    <Tree activeSpec="1"><Spec treeVersion="${game === 'poe2' ? '1_0' : '3_28'}" nodes="16433,635" ${legacy}>
      <Overrides>${overrides}</Overrides>
    </Spec></Tree>
  </PathOfBuilding${game === 'poe2' ? '2' : ''}>`;
}

describe('Path Seeker official variant data', () => {
  it.each(variants)('ships localized option %s for %s with four points', (effect, classId, zh, zhTw, classZh, classTw) => {
    expect(tree.nodes[16433]!.variantEffects?.map(option => option.id)).toEqual([12795, 57253]);
    expect(tree.nodes[16433]!.variantEffects?.find(option => option.id === effect)).toMatchObject({
      id: effect,
      name: { en: `Path of the ${classId}`, zh, zhTw },
      stats: [`Can Allocate Passive Skills from the ${classId}'s starting point`, 'Grants 4 Passive Skill Points'],
      statsZh: [`可以从${classZh}的起点配置天赋技能`, '获得 4 点天赋技能点'],
      statsZhTw: [`可以從${classTw}的起點配置天賦`, '賦予 4 點天賦點數'],
    });
    expect(tree.nodes[effect]).toBeUndefined();
  });
});

describe('native PoB2 VariantOverride XML interoperability', () => {
  it.each([12795, 57253])('promotes explicit choice %i before a conflicting override (#2984)', effect => {
    const opposite = effect === 12795 ? 57253 : 12795;
    for (const override of ['', `<VariantOverride nodeId="16433" effectId="${opposite}" />`]) {
      const xml = desktopXml(override).replace('16433,635', `16433,${effect}`);
      for (const input of [xml, xml.replace(`16433,${effect}"`, `16433" weaponSet2Nodes="${effect}"`)]) {
        const build = xmlToBuild(input);
        expect(build.tree.masteryEffects[16433]).toBe(String(effect));
        expect(build.tree.allocatedNodeIds).not.toContain(effect);
        expect(build.tree.weaponSet2NodeIds).not.toContain(effect);
        expect(buildToPobXml(build)).toContain(`<VariantOverride nodeId="16433" effectId="${effect}" />`);
      }
    }
  });

  it.each([12795, 57253])('promotes GGG choice %i and removes option hashes from all sets', effect => {
    for (const passives of [{ hashes: [16433, effect] }, {
      hashes: [16433], specialisations: { set1: [effect], set2: [effect], set3: [effect] },
    }]) {
      const { tree: spec } = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: {
        character: { class: 'Pathfinder', passives, level: 90, equipment: [], skills: [] },
      } });
      expect(spec.masteryEffects[16433]).toBe(String(effect));
      expect(spec.allocatedNodeIds).toContain(16433);
      expect([...spec.allocatedNodeIds, ...spec.weaponSet1NodeIds, ...spec.weaponSet2NodeIds,
        ...(spec.weaponSet3NodeIds ?? [])]).not.toContain(effect);
    }
  });

  it('preserves both Pathfinder choices through XML and compressed build codes', () => {
    const build = buildFor('57253');
    build.tree.masteryEffects[57141] = '58379';
    const xml = buildToPobXml(build);
    expect(xml).toContain('<VariantOverride nodeId="57141" effectId="58379" />');
    for (const restored of [xmlToBuild(xml), importBuildFromCode(encodeBuildToPobCode(build)).build]) {
      expect(restored.tree.masteryEffects).toEqual({ 16433: '57253', 57141: '58379' });
      expect(restored.tree.allocatedNodeIds).toContain(57141);
      expect(restored.tree.allocatedNodeIds).not.toContain(58379);
    }
  });

  it.each([12795, 57253])('imports and round-trips Path Seeker effect %s in XML and compressed codes', effect => {
    const build = xmlToBuild(desktopXml(`<VariantOverride nodeId="16433" effectId="${effect}"/>`));
    expect(build.tree.masteryEffects).toEqual({ 16433: String(effect) });
    const xml = buildToPobXml(build);
    expect(xml).toMatch(new RegExp(`<Overrides>\\s*<VariantOverride nodeId="16433" effectId="${effect}" />\\s*</Overrides>`));
    expect(xml).toContain(`webpobVariantEffects="{16433,${effect}}"`);
    expect(xml).not.toContain(' masteryEffects=');
    for (const restored of [xmlToBuild(xml), importBuildFromCode(encodeBuildToPobCode(build)).build]) {
      expect(restored.tree.masteryEffects).toEqual({ 16433: String(effect) });
      expect(restored.tree.allocatedNodeIds).not.toContain(effect);
    }
  });

  it('reads reversed attributes and gives native overrides precedence over the legacy extension', () => {
    const build = xmlToBuild(desktopXml(
      '<VariantOverride effectId="57253" nodeId="16433"></VariantOverride>',
      'webpobVariantEffects="{16433,12795}"',
    ));
    expect(build.tree.masteryEffects).toEqual({ 16433: '57253' });
  });

  it('keeps Warband native and legacy choices compatible', () => {
    for (const input of [
      desktopXml('<VariantOverride nodeId="635" effectId="19007" />'),
      desktopXml('', 'webpobVariantEffects="{635,19007}"'),
    ]) {
      const build = xmlToBuild(input);
      expect(build.tree.masteryEffects).toEqual({ 635: '19007' });
      expect(buildToPobXml(build)).toContain('<VariantOverride nodeId="635" effectId="19007" />');
      expect(importBuildFromCode(encodeBuildToPobCode(build)).build.tree.masteryEffects).toEqual({ 635: '19007' });
    }
    expect(xmlToBuild(desktopXml('', 'webpobVariantEffects="{16433,12795}"')).tree.masteryEffects)
      .toEqual({ 16433: '12795' });
  });

  it('rejects unknown nodes and mismatched effects against the full official tree', () => {
    const build = xmlToBuild(desktopXml([
      '<VariantOverride nodeId="16433" effectId="19007" />',
      '<VariantOverride nodeId="635" effectId="57253" />',
      '<VariantOverride nodeId="99999" effectId="57253" />',
    ].join(''), 'webpobVariantEffects="{16433,12795}"'));
    expect(build.tree.masteryEffects).toEqual({ 16433: '12795' });
    expect(buildToPobXml(buildFor('99999'))).not.toContain('<VariantOverride');
  });

  it('preserves valid numeric choices during cold imports and rejects malformed pairs', () => {
    registerTreeData({ ...tree, nodes: {}, isOfficialFull: false });
    try {
      const build = xmlToBuild(desktopXml([
        '<VariantOverride effectId="57253" nodeId="16433" />',
        '<VariantOverride nodeId="635" effectId="19007" />',
        '<VariantOverride nodeId="0" effectId="57253" />',
        '<VariantOverride nodeId="-1" effectId="57253" />',
        '<VariantOverride nodeId="1.5" effectId="57253" />',
        '<VariantOverride nodeId="2" effectId="0" />',
        '<VariantOverride nodeId="3" effectId="-1" />',
        '<VariantOverride nodeId="4" effectId="1.5" />',
        '<VariantOverride nodeId="5" effectId="NaN" />',
        '<VariantOverride nodeId="6" effectId="Infinity" />',
        '<VariantOverride nodeId="7" />',
        '<VariantOverride effectId="57253" />',
      ].join('')));
      expect(build.tree.masteryEffects).toEqual({ 16433: '57253', 635: '19007' });
      // Cold export before full tree hydration must preserve native <VariantOverride> rather than masteryEffects.
      const coldXml = buildToPobXml(build);
      expect(coldXml).toContain('<VariantOverride nodeId="16433" effectId="57253" />');
      expect(coldXml).toContain('<VariantOverride nodeId="635" effectId="19007" />');
      expect(coldXml).not.toContain('masteryEffects="{16433,57253}');
      expect(coldXml).not.toContain('masteryEffects="{635,19007}');
      registerTreeData(tree);
      expect(importBuildFromCode(encodeBuildToPobCode(build)).build.tree.masteryEffects)
        .toEqual({ 16433: '57253', 635: '19007' });
    } finally {
      registerTreeData(tree);
    }
  });

  it('does not apply PoE 2 variant overrides to PoE 1', () => {
    expect(xmlToBuild(desktopXml('<VariantOverride nodeId="16433" effectId="57253" />', '', 'poe1'))
      .tree.masteryEffects).toEqual({});
  });
});
