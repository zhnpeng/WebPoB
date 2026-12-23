import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerBaseItems, registerLocaleOverlay, registerUniques } from '@webpob/data';
import { parseCharacterJsonToBuild } from '../characterImporter.js';
import { parseItemText } from '../itemParser.js';
import { xmlToBuild } from '../pobCode.js';
import { parseWeGamePoe2Build } from './wegameImporter.js';

beforeAll(() => {
  const read = (file: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${file}.json`, import.meta.url), 'utf8',
  ));
  registerBaseItems(read('bases'));
  registerLocaleOverlay('poe2', 'zh-TW', read('i18n-zh-TW'));
  registerUniques(read('uniques'));
});

describe('PoE 2 Chinese unique item imports', () => {
  it.each([
    {
      name: '阿格纳', baseType: '吸血长剑',
      implicitMods: ['获得技能: 等级 18 阿格纳之牙'],
      explicitMods: [
        '使用该武器击中时，每有一级玩家等级，附加 2 - 6 的冰霜伤害',
        '使用该武器击中时穿透被冻结敌人 50% 的冰霜抗性',
        '生命偷取回复量由你的冰霜伤害和物理伤害决定',
      ],
    },
    {
      name: '艾格納', baseType: '吸血長劍',
      implicitMods: ['獲得技能：等級 18 艾格納之牙'],
      explicitMods: [
        '以此武器造成的擊中每有1玩家等級，即擁有2至6附加冰冷傷害',
        '以此武器造成的擊中會穿透冰凍敵人 50% 冰冷抗性',
        '生命偷取的恢復量同時取決於你的冰冷和物理傷害',
      ],
    },
  ])('preserves $name alongside the canonical title, skill and rolled modifiers', raw => {
    const item = { ...raw, inventoryId: 'Weapon', frameType: 3 };
    const header = [raw.name, raw.baseType];
    const clipboard = ['稀有度: 传奇', ...header, '--------', ...raw.implicitMods, '--------', ...raw.explicitMods];
    const pob = ['Rarity: UNIQUE', ...header, 'Implicits: 1', ...raw.implicitMods, ...raw.explicitMods];
    const xml = `<PathOfBuilding2><Build level="90" className="Warrior" />
      <Items><Item id="1">${pob.join('\n')}</Item></Items></PathOfBuilding2>`;
    const character = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { items: [item] } });
    const wegame = parseWeGamePoe2Build({ equipments: { equipments: [item] } });
    const imports = {
      clipboard: parseItemText(clipboard.join('\n'), 'sword', 'poe2'),
      xml: Object.values(xmlToBuild(xml).items)[0],
      character: Object.values(character.items)[0],
      wegame: Object.values(wegame.items)[0],
    };
    for (const [source, parsed] of Object.entries(imports)) {
      expect(parsed, source).toMatchObject({
        name: 'Agnar', nameZh: raw.name, baseName: 'Vampiric Longsword', rarity: 'UNIQUE',
        grantedSkills: [{ name: 'Fangs of Agnar', level: 18 }],
        implicits: ['Grants Skill: Level 18 Fangs of Agnar'],
        explicits: [
          'Hits with this Weapon have 2 to 6 Added Cold Damage per Player Level',
          'Hits with this Weapon Penetrate 50% Cold Resistance against Frozen Enemies',
          'Life Leech recovers based on your Cold damage as well as Physical damage',
        ],
      });
    }
  });

  it('uses the base to distinguish identical unique titles', () => {
    expect(parseItemText('Rarity: UNIQUE\n夜临\nGlacial Fortress', 'shield', 'poe2')?.name).toBe('Nightfall');
    expect(parseItemText('Rarity: UNIQUE\n夜临\nFine Belt', 'belt', 'poe2')?.name).toBe('Darkness Enthroned');
  });
});
