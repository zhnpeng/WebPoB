import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { hydrateCompactTree, registerTreeData } from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';
import { exportBuildToPoe2BuildPlanner, importBuildFromPoe2BuildPlanner } from './poe2BuildPlanner.js';

const tree = hydrateCompactTree(JSON.parse(readFileSync(
  new URL('../../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url), 'utf8')));
beforeAll(() => registerTreeData(tree));

const xml = `<PathOfBuilding2><Build level="90" className="Ranger"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" nodes="50459,46213,52660">
    <Overrides><VariantOverride nodeId="52660" effectId="23584"/></Overrides>
  </Spec></Tree>
  <Config><Input name="questAct1Freythorn" boolean="true"/>
    <Input name="questAct3NormalThe Venom Crypts" string="25% increased Mana Regeneration Rate"/>
    <Input name="customMods" string="+12 to maximum Life"/></Config></PathOfBuilding2>`;

describe('PoE 2 campaign migration', () => {
  it('round trips explicit rewards and legacy inputs without synthesizing extra modifiers', () => {
    const build = xmlToBuild(xml);
    const exported = buildToPobXml(build);
    expect(exported).toContain('<VariantOverride nodeId="52660" effectId="23584"');
    expect(exported).toContain('questAct3NormalThe Venom Crypts');
    for (const result of [build, xmlToBuild(exported)]) {
      expect(result.tree.allocatedNodeIds).toEqual(expect.arrayContaining([46213, 52660]));
      expect(result.tree.masteryEffects[52660]).toBe('23584');
      expect(result.config.customMods).toBe('+12 to maximum Life');
    }
  });

  it('keeps legacy-only config choices effective', () => {
    const build = xmlToBuild(xml.replace(',46213,52660', '').replace('boolean="true"', 'boolean="false"')
      .replace(/<Overrides>.*<\/Overrides>/, ''));
    expect(build.config.customMods).toContain('-30 to Spirit');
    expect(build.config.customMods).toContain('25% increased Mana Regeneration Rate');
  });

  it('maps all six unique charm hints to the correct Flask1 offsets', () => {
    const build = xmlToBuild(xml);
    const slots = ['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'] as const;
    for (const slot of slots) {
      build.equipped[slot] = slot;
      build.items[slot] = { id: slot, slotType: slot, rarity: 'UNIQUE', baseName: 'Ruby Charm',
        name: "Ngamahu's Chosen", quality: 0, implicits: [], explicits: [] };
    }
    const exported = exportBuildToPoe2BuildPlanner(build);
    expect(exported.file.inventory_slots?.map(s => s.slot_x)).toEqual([2, 3, 4, 5, 6, 7]);
    const result = importBuildFromPoe2BuildPlanner(exported.json, { targetTreeVersion: '1_0' }).build;
    for (const slot of slots) expect(result.equipped[slot]).toBeTruthy();
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('preserves quest choices through %s .build notes', locale => {
    const build = xmlToBuild(xml);
    const quests = Object.values(tree.nodes).filter(node => node.isQuestReward && node.variantEffects);
    build.tree.allocatedNodeIds = [50459, 46213, ...quests.map(n => n.id)];
    for (const index of [0, 1, 2]) {
      for (const node of quests) {
        const effects = node.variantEffects!;
        build.tree.masteryEffects[node.id] = String(effects[index % effects.length]!.id);
      }
      const exported = exportBuildToPoe2BuildPlanner(build, { locale });
      expect(exported.json).toContain('QuestFlagRewardPassiveSpiritDraught1Used');
      expect(exported.json).toContain('QuestFlagRewardPassiveSnakeLadyPotion_');
      const result = importBuildFromPoe2BuildPlanner(exported.json, { targetTreeVersion: '1_0' }).build;
      expect(result.tree.allocatedNodeIds).toEqual(expect.arrayContaining([46213, 52660]));
      expect(result.tree.masteryEffects).toEqual(build.tree.masteryEffects);
    }
  });
});
